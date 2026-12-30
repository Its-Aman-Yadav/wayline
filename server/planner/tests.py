import json
from datetime import timedelta
from http.client import HTTPException, IncompleteRead
from unittest.mock import MagicMock, call, patch
from urllib.error import HTTPError
from django.core.cache import cache
from django.test import SimpleTestCase
from django.utils.timezone import now
from .engine import MILE, NoData, distinct, sample
from .providers import fetch, forecast_batch, plan, routes


def route(y=42, lengths=(10, 25), durations=(1200, 1300)):
    return {
        "distance": sum(lengths)*MILE, "duration": sum(durations),
        "geometry": {"coordinates": [[-87, 41], [-86.9, y], [-86.6, 41]]},
        "legs": [{"annotation": {"distance": [v*MILE for v in lengths],
                                 "duration": list(durations)}}],
    }


def weather(ts=0):
    return {"hourly_units": {"wind_speed_10m": "mp/h", "rain": "mm",
                              "snowfall": "cm", "showers": "mm"},
            "hourly": {"time": [ts], "wind_speed_10m": [37], "rain": [20.4],
                       "showers": [5], "snowfall": [2.54]}}


class Sampling(SimpleTestCase):
    def test_nonuniform_travel_speed(self):
        s = sample(route(), 25)["stops"]
        self.assertEqual([x["mile"] for x in s], [0, 25, 35])
        self.assertEqual(s[1]["seconds"], 1980)
        self.assertEqual(s[1]["p"], [-86.72, 41.4])

    def test_exact_multiple(self):
        s = sample(route(lengths=(25,25)), 25)["stops"]
        self.assertEqual(len(s), 3)
        self.assertEqual(s[1]["seconds"], 1200)

    def test_short_trips_and_zero_length_edges(self):
        self.assertEqual(len(sample(route(), 50)["stops"]), 2)
        self.assertEqual(len(sample(route(lengths=(0, 30)), 10)["stops"]), 4)

    def test_multi_leg(self):
        r = route()
        r["legs"] = [{"annotation": {"distance": [d*MILE], "duration": [t]}}
                     for d,t in [(10,1200),(25,1300)]]
        self.assertEqual(sample(r,10), sample(route(),10))

    def test_broken_geometry(self):
        with self.assertRaises(NoData):
            sample(route(lengths=(10,)), 25)

    def test_duplicates(self):
        first = sample(route(), 25)
        self.assertFalse(distinct(first, [first]))

    @patch("planner.providers.candidates", side_effect=[[route(),route()], [route(43)], [route(40)]])
    def test_three_with_via_fallback(self, get):
        self.assertEqual(len(routes([-87,41],[-86.6,41],10)),3)
        self.assertEqual(len(get.call_args.args[0]),3)

    @patch("planner.providers.candidates", return_value=[route()])
    def test_no_fake_routes(self, get):
        self.assertEqual(len(routes([-87,41],[-86.6,41],10)),1)


class Forecast(SimpleTestCase):
    def setUp(self):
        cache.clear()

    @patch("planner.providers.fetch", return_value=weather())
    def test_precipitation_units(self, get):
        self.assertEqual(forecast_batch([(0,0)],"a","b")[(0,0)][0], [37,1,1])

    @patch("planner.providers.fetch", return_value=[weather()])
    def test_missing_location(self, get):
        with self.assertRaises(NoData):
            forecast_batch([(0,0),(1,1)],"a","b")

    @patch("planner.providers.fetch")
    def test_missing_weather_not_low(self, get):
        get.return_value=weather()
        get.return_value["hourly"]["rain"]=[None]
        self.assertFalse(forecast_batch([(0,0)],"a","b")[(0,0)])

    @patch("planner.providers.urlopen")
    def test_cache_hit(self, network):
        network.return_value.__enter__.return_value.read.return_value=b'{"results":[]}'
        for _ in range(2):
            self.assertEqual(fetch("https://test.invalid",{},10,"Test"),{"results":[]})
        network.assert_called_once()

    @patch("planner.providers.urlopen", side_effect=HTTPError("url",429,"limit",{},None))
    def test_no_retry_429(self, network):
        with self.assertRaises(NoData):
            fetch("https://test.invalid",{},10,"Test")
        network.assert_called_once()

    @patch("planner.providers.time.sleep")
    @patch("planner.providers.urlopen", side_effect=IncompleteRead(b'{"partial":'))
    def test_incomplete_read_retries_and_raises_no_data(self, network, sleep):
        with self.assertRaises(NoData) as ctx:
            fetch("https://test.invalid", {}, 10, "Forecast")
        self.assertEqual([c for c in sleep.call_args_list if c == call(.25)], [call(.25)])
        self.assertIn("Forecast is unavailable", str(ctx.exception))
        self.assertEqual(network.call_count, 2)

    @patch("planner.providers.time.sleep")
    @patch("planner.providers.urlopen")
    def test_http_exception_retry_succeeds(self, network, sleep):
        ok = MagicMock()
        ok.__enter__.return_value.read.return_value = b'{"results":[]}'
        network.side_effect = [HTTPException("interrupted"), ok]
        self.assertEqual(fetch("https://test.invalid", {}, 10, "City search"), {"results": []})
        self.assertEqual(network.call_count, 2)
        self.assertEqual([c for c in sleep.call_args_list if c == call(.25)], [call(.25)])

    @patch("planner.providers.forecast_batch",return_value={})
    @patch("planner.providers.candidates",return_value=[route(),route(40),route(43)])
    def test_gap_blocks_plan(self, candidate, forecast):
        with self.assertRaises(NoData):
            plan([-87,41],[-86.6,41],now(),25)


class Requests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.start=(now()+timedelta(days=1)).replace(hour=23,minute=40,second=0,microsecond=0)
        self.body={"origin":[-87,41],"destination":[-86.6,41],"load":30001,
                   "spacing":25,"departure":self.start.isoformat()}

    def send(self,**changes):
        return self.client.post("/api/plan/",json.dumps({**self.body,**changes}),
                                content_type="application/json")

    def test_bad_inputs(self):
        for changes in [{"load":-1},{"spacing":15},{"departure":"2020-01-01"},
                        {"departure":(now()+timedelta(days=7)).isoformat()},
                        {"origin":[0,89]}, {"destination":[-181,0]},{"origin":[1]}]:
            with self.subTest(case=changes):
                self.assertEqual(self.send(**changes).status_code,400)

    @patch("planner.providers.fetch")
    def test_full_request_cross_midnight(self, get):
        def fake(url,params,*args):
            if "/route/" in url:
                return {"code":"Ok","routes":[route(),route(41.5),route(40.2)]}
            start=int(self.start.timestamp())-2400
            out=[]
            for _ in params["latitude"].split(","):
                row=weather()
                row["hourly"]={k:v*52 for k,v in row["hourly"].items()}
                row["hourly"]["time"]=[start+i*3600 for i in range(52)]
                row["hourly"]["wind_speed_10m"]=list(range(52))
                out.append(row)
            return out
        get.side_effect=fake
        response=self.send()
        self.assertEqual(response.status_code,200,response.content[:200])
        roads=response.json()
        self.assertEqual(len(roads),3)
        self.assertEqual(get.call_count,2)
        self.assertEqual(len(get.call_args.args[1]["latitude"].split(",")),5)
        self.assertEqual([s["weather"][0] for s in roads[0]["stops"]],[1,2,2])
        self.assertEqual(roads[0]["stops"][0]["hours"][48][0],49)

    @patch("planner.providers.fetch",side_effect=NoData("Routing unavailable"))
    def test_outage(self,get):
        self.assertEqual(self.send().status_code,503)

    @patch("planner.providers.time.sleep")
    @patch("planner.providers.urlopen", side_effect=IncompleteRead(b'{"code":"Ok"'))
    def test_incomplete_read_returns_503_not_500(self, network, sleep):
        response = self.send()
        self.assertEqual(response.status_code, 503)
        self.assertIn("unavailable", response.json()["error"].lower())
        self.assertEqual(network.call_count, 2)
        self.assertEqual([c for c in sleep.call_args_list if c == call(.25)], [call(.25)])

    @patch("planner.providers.time.sleep")
    @patch("planner.providers.urlopen", side_effect=IncompleteRead(b'{"results":['))
    def test_city_search_incomplete_read_returns_503(self, network, sleep):
        response = self.client.get("/api/places/?q=Chicago")
        self.assertEqual(response.status_code, 503)
        self.assertIn("unavailable", response.json()["error"].lower())
        self.assertEqual(network.call_count, 2)
        self.assertEqual([c for c in sleep.call_args_list if c == call(.25)], [call(.25)])

    @patch("planner.providers.plan")
    def test_invalid_origin_destination_returns_400_before_provider(self, plan_fn):
        cases = [
            ({"origin": [-87.63, 41.88], "destination": [-87.63, 41.88]}, "two different"),
            ({"origin": [-87.63, 41.88], "destination": [-87.625, 41.88]}, "one mile"),
            ({"origin": [-170, 20], "destination": [170, 20]}, "date line"),
            ({"origin": [-179.999, 0], "destination": [179.999, 0]}, "date line"),
        ]
        for changes, phrase in cases:
            with self.subTest(case=changes):
                response = self.send(**changes)
                self.assertEqual(response.status_code, 400)
                self.assertIn(phrase, json.dumps(response.json()).lower())
        plan_fn.assert_not_called()

    @patch("planner.providers.fetch",return_value={"results":[{"latitude":41,"longitude":-87,
           "name":"Chicago","admin1":"Illinois","country_code":"US"}]})
    def test_city_response(self,get):
        self.assertEqual(self.client.get("/api/places/?q=Chicago").json(),
                         [{"p":[-87,41],"label":"Chicago, Illinois, US"}])
        self.assertEqual(self.client.get("/api/places/?q=C").status_code,400)

    def test_health_and_ui(self):
        self.assertEqual(self.client.get("/health/").json(),{"status":"ok"})
        page=self.client.get("/")
        self.assertEqual(page.status_code,200)
        self.assertIn(b"Wayline",b"".join(page.streaming_content))
