"""Small, replaceable adapters. Never substitute sample weather for a failed request."""
import hashlib
import json
import os
import time
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException
from math import cos, radians, isfinite, ceil
from threading import Lock
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from django.core.cache import cache

from .engine import NoData, distinct, miles, sample

OSRM = os.getenv("OSRM_URL", "https://router.project-osrm.org").rstrip("/")
WEATHER = os.getenv("WEATHER_URL", "https://api.open-meteo.com/v1/forecast")
GEOCODE = "https://geocoding-api.open-meteo.com/v1/search"
weather_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="forecast")
locks = [Lock() for _ in range(32)]
router_lock = Lock()
last_route = 0.0


def fetch(url, params, ttl, label):
    address = url + "?" + urlencode(params)
    key = hashlib.sha256(address.encode()).hexdigest()
    # Bounded lock striping coalesces concurrent identical misses per worker.
    with locks[int(key[:2], 16) % len(locks)]:
        hit = cache.get(key)
        if hit is not None:
            return hit
        for attempt in range(2):
            try:
                if url.startswith("https://router.project-osrm.org/"):
                    global last_route
                    with router_lock:
                        time.sleep(max(0, last_route + 1.05 - time.monotonic()))
                        last_route = time.monotonic()
                req = Request(address, headers={"User-Agent": "WaylineRoutePlanner/1.0",
                                                "Accept": "application/json"})
                with urlopen(req, timeout=7) as response:
                    result = json.loads(response.read(16_000_000))
                if isinstance(result, dict) and result.get("error"):
                    break
                cache.set(key, result, ttl)
                return result
            except HTTPError as error:
                if error.code == 429:
                    raise NoData(f"{label} is rate limited. Wait a minute and retry.") from error
                if error.code < 500:
                    break
            except (HTTPException, OSError, ValueError):
                pass
            if not attempt:
                time.sleep(.25)
        raise NoData(f"{label} is unavailable. Check connectivity or try another trip.")


def places(query):
    data = fetch(GEOCODE, {"name": query, "count": 8, "language": "en"}, 86400, "City search")
    return [{"label": ", ".join(dict.fromkeys(filter(None, [p["name"], p.get("admin1"),
                     p.get("country_code")]))), "p": [p["longitude"], p["latitude"]]}
            for p in data.get("results", []) if abs(p["latitude"]) < 85]


def candidates(points):
    path = ";".join(f"{x:.6f},{y:.6f}" for x, y in points)
    data = fetch(f"{OSRM}/route/v1/driving/{path}", {
        "alternatives": "2" if len(points) == 2 else "false",
        "annotations": "distance,duration", "geometries": "geojson",
        "overview": "full", "steps": "false",
        "radiuses": ";".join("15000" for _ in points),
    }, 3600, "Routing")
    if data.get("code") != "Ok":
        raise NoData("No connected roads found for those locations.")
    return data["routes"]


def routes(a, b, spacing):
    result = []
    def add(raw):
        route = sample(raw, spacing)
        if distinct(route, result):
            result.append(route)
    for raw in candidates([a, b])[:3]:
        add(raw)
    if not result:
        raise NoData("No routes found.")
    # Alternative paths are not guaranteed. Ask for real road routes via lateral
    # waypoints and reject excessive detours, near-duplicates and off-road snaps.
    mid = [(x+y)/2 for x, y in zip(a, b)]
    scale = max(.15, cos(radians(mid[1])))
    dx, dy = (b[0]-a[0])*scale, b[1]-a[1]
    for shift in (.12, -.12, .22, -.22):
        if len(result) == 3:
            break
        via = [mid[0]-dy*shift/scale, mid[1]+dx*shift]
        if abs(via[1]) >= 85 or abs(via[0]) > 180:
            continue
        try:
            raw = candidates([a, via, b])[0]
            if raw["distance"]/1609.344 < 1.65*result[0]["stops"][-1]["mile"]:
                add(raw)
        except (NoData, IndexError):
            continue
    return result


def forecast_batch(points, start, end):
    params = {"latitude": ",".join(str(p[1]) for p in points),
              "longitude": ",".join(str(p[0]) for p in points),
              "hourly": "wind_speed_10m,rain,showers,snowfall",
              "wind_speed_unit": "mph", "precipitation_unit": "mm",
              "timeformat": "unixtime", "timezone": "GMT", "start_date": start, "end_date": end}
    data = fetch(WEATHER, params, 900, "Forecast")
    rows = data if isinstance(data, list) else [data]
    if len(rows) != len(points):
        raise NoData("Some forecast locations are missing.")
    result = {}
    for point, row in zip(points, rows):
        hours = row["hourly"]
        units = row["hourly_units"]
        if (units["wind_speed_10m"] not in ("mp/h", "mph") or units["snowfall"] != "cm"
                or units["rain"] != "mm" or units["showers"] != "mm"):
            raise NoData("Unexpected forecast units.")
        table = {}
        for t, wind, rain, showers, snow in zip(*(hours[k] for k in
                ("time", "wind_speed_10m", "rain", "showers", "snowfall")), strict=True):
            if all(isinstance(v, (int, float)) and isfinite(v) and v >= 0
                   for v in [wind, rain, showers, snow]):
                table[t] = [wind, (rain+showers)/25.4, snow/2.54]
        result[point] = table
    return result


def plan(a, b, departure, spacing):
    from datetime import datetime, timezone
    if miles(a,b) < 1 or abs(a[0]-b[0]) > 180:
        raise NoData("Select distinct locations at least one mile apart on the same side of the date line.")
    options = routes(a, b, spacing)
    stops = [stop for route in options for stop in route["stops"]]
    points = list(dict.fromkeys(tuple(stop["p"]) for stop in stops))
    if len(points) > 360:
        raise NoData("Too many checkpoints. Choose a larger sampling interval or a shorter trip.")
    def hour(seconds):
        # Hourly precipitation is the preceding interval ending at the timestamp.
        return ceil((departure.timestamp()+seconds)/3600)*3600
    last = hour(max(48*3600, max(s["seconds"] for s in stops)))
    end = datetime.fromtimestamp(last, timezone.utc).date()
    batches = [points[i:i+40] for i in range(0, len(points), 40)]
    tables = {}
    for block in weather_pool.map(lambda batch: forecast_batch(batch, departure.date(), end), batches):
        tables.update(block)
    for stop in stops:
        try:
            table = tables[tuple(stop["p"])]
            stop["weather"] = table[hour(stop["seconds"])]
            stop["hours"] = [table[hour(i*3600)] for i in range(49)]
        except KeyError as error:
            raise NoData("Incomplete hourly forecast. Try an earlier departure.") from error
    return options
