# Wayline

A React + TypeScript and Django REST Framework trip planner for the Spotter assessment. Compare road routes using weather at the truck's estimated arrival time. The weather rules implement the brief. They are not a certified dispatch standard.

## Run on macOS

Unzip the release, open the Wayline folder and double-click **Start.command**, or run `bash Start.command` from that folder. The release includes a built frontend and four Python wheels. It requires Python 3.12 or newer. The local server listens only on [127.0.0.1:8787](http://127.0.0.1:8787/). Leave Terminal open. Press Control+C to stop it. If the port is occupied, use the manual run command below with another local port.

1. The initial **Sample data** trip is simulated, including the geography, timings and weather. Its purpose is to exercise the interface offline. The downloaded HTML alone only runs this scenario.
2. On the Django server choose **Sample data → Live routing**. Keep Chicago and Detroit or search by city name and select a suggestion. Inputs and ETAs are shown in your browser's time zone. Enter a departure within six days and a whole-pound load from 0 to 200,000. Choose a 10, 25 or 50 mile interval.
3. Select **Find live routes**. Check the result label and any warnings. In case of failure, the last successful map stays visible. Its data source is identified on the map.
4. Select a card for the decision explanation, exposure by risk level and checkpoint list. Click a dot or a list row to see wind, rain, snow and the ETA. A route's line colour identifies the option. Dot colours represent risk at arrival.
5. Play or scrub the forecast. The layer represents a single time relative to departure. ETA ratings stay stable until you change the trip. Saved trips are local to the current browser and origin. Opening a past trip resets it to tomorrow at 08:00.

Do not use the app for turn-by-turn navigation or as clearance to drive. The default routing service uses a general driving profile. Load adjusts weather risk only. Legal weight limits, bridges, closures, traffic, rest periods, height and hazardous materials restrictions are outside this model.

## From source

Use Python 3.12–3.14 and Node 22.18+ with npm. The source repo excludes the release wheels and built UI.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
(cd ui && npm ci && npm run build && npm test)
(cd server && python manage.py check && python manage.py test)
python server/manage.py runserver 127.0.0.1:8787
```

Django serves the built React client and API on the same origin. Rebuild with `cd ui && npm run build` after frontend edits. The release also supports `bash Start.command --check`, which runs the Django checks and tests without binding a port.

To verify upstream connectivity against a running instance, use a second terminal.

```sh
python3 server/smoke.py http://127.0.0.1:8787
```

This optional test sends public city coordinates to the configured providers. It checks city search, route count, sample interval and 49 weather frames. Rerun against the published HTTPS URL before recording. A shortfall in distinct alternatives causes a nonzero exit.

## Design and ownership

| Module | Responsibility |
| --- | --- |
| server/planner/urls.py | REST validation, endpoint limits, errors and serving the client |
| server/planner/engine.py | Distance/time interpolation, geometry reduction and similarity filtering |
| server/planner/providers.py | External calls, caching, retries, alternative routes and forecast joins |
| ui/src/model.ts | One shared scoring and ranking implementation for sample and live results |
| ui/src/main.tsx and Map.tsx | Trip lifecycle, comparison, saved trips and accessible checkpoint list |
| ui/src/cartography.ts | Mercator projection, raster tiles and heatmap kernels |
| ui/src/demo.ts and geography.ts | Deterministic sample scenario, never used as a live fallback |

The backend returns normalized observations rather than trusting driver-supplied weather values. The client computes the advisory score. Do not trust a client-generated recommendation for dispatch enforcement. A production dispatch service should score on the server and store the decision inputs with a versioned ruleset.

### API

- GET /health/ returns process health without third-party requests.
- GET /api/places/?q=Chicago returns matching labels and [longitude, latitude] pairs. Pick a result to resolve ambiguous names.
- POST /api/plan/ accepts JSON. Replace the date below with a current future timestamp.

```json
{
  "origin": [-87.63, 41.88],
  "destination": [-83.05, 42.33],
  "departure": "2027-01-01T14:00:00Z",
  "load": 28000,
  "spacing": 25
}
```

The response is an array of up to three roads. Each has a display line, optional provider name and ordered stops. Stops contain p, mile, elapsed seconds, weather at ETA and hours[0..48]. All weather tuples are [mph, rain inches/hour, snow inches/hour]. Validation errors return 400, throttles 429, malformed upstream data 502 and unavailable or incomplete plans 503.

### Decision rules

Wind thresholds are 25, 35, 45 and 55 mph, inclusive. Above 30,000 lb, 45–54.99 mph blocks travel. Above 40,000 lb, 35–44.99 mph is severe. The exact threshold weights do not trigger the override. Rain thresholds are 0.10, 0.25 and 0.50 inches/hour with No Travel above 1.00. Snow thresholds are 0.5, 1 and 2 inches/hour with No Travel above 3. In the brief's overlapping precipitation ranges, a shared endpoint enters the higher class except at 1 inch rain and 3 inches snow, which remain severe.

Each stop takes the highest of the three risks. Risk categories map to 0–4. Each interval contributes half its length to each endpoint, so a final partial interval is counted exactly. A single No Travel stop makes a route ineligible. If all routes are blocked there is no recommendation. Eligible routes sort lexicographically by severe miles, high miles, distance-weighted average risk and travel seconds. A route card shows its worst checkpoint.

OSRM edge durations determine checkpoint arrival times. Distance is computed before display simplification. The forecast hour ending at or immediately after the ETA supplies the hourly values, including preceding-hour precipitation. Open-Meteo rain plus showers are converted from mm and snowfall from cm. The heatmap uses checkpoint observations for a common forecast hour. Spatial falloff between samples is illustrative and is not a measured radar field. A max kernel avoids double-counting overlapping roads.

### Failure modes and scaling

- Request two alternatives in addition to the fastest path. If needed, try up to four lateral waypoints through the road API. Reject snaps beyond 15 km, fallback detours above 1.65× distance and near-duplicate paths by rounded coordinate overlap. This is a heuristic. Check via routes for backtracking before operational use. Fewer distinct routes are shown as such.
- Limits include 3,500 miles or 96 hours per route, 360 distinct checkpoints, six days to departure and no date-line crossing. Use larger spacing for long trips. Missing weather blocks the comparison.
- Geocoding, roads and forecasts cache for 24 hours, one hour and 15 minutes respectively. Requests use bounded retries and timeouts. A four-thread pool processes batches of up to 40 coordinates. Per-process locks collapse identical cache misses. Client cancellation ignores stale responses, but a WSGI request already in flight may finish.
- Each app process has its own cache by default. Set REDIS_URL for shared caching with the Docker build. Configure ALLOWED_HOSTS as comma-separated hostnames and NUM_PROXIES only for the trusted proxy chain. Set a persistent SECRET_KEY at deployment. Avoid logging destination queries. Use gateway limits and dedicated provider capacity before load testing. Public demo providers should never be stress tested.
- Complexity per route is O(V + C log V) for V road vertices and C checkpoints, plus O(49 C) for the timeline. The heatmap paints a low-resolution field with bounded radii. It makes no network calls during playback.
- The public routing endpoint is intended for light evaluation. For higher traffic configure OSRM_URL with a dedicated OSRM-compatible service and WEATHER_URL with a compatible forecast endpoint. Replace the tile source in cartography.ts and geocoding endpoint in providers.py as needed. A real fleet needs truck-aware roads and travel times. Review provider quotas and usage rights before hosting.

## Deployment

The included Dockerfile builds the client, runs tests and starts Gunicorn as an unprivileged user. For a container host such as Render, use the repository root as the Docker context, set ALLOWED_HOSTS to the actual domain, add a randomly generated SECRET_KEY in the host's secret settings, and configure /health/ as the check path. Use the host's PORT variable, TLS termination and a request timeout appropriate for the upstream services. Set WORKERS to match capacity. Review provider limits before using more than one process.

```sh
docker build -t wayline .
docker run --rm -p 127.0.0.1:8000:8000 -e ALLOWED_HOSTS=localhost,127.0.0.1 -e SECRET_KEY="$(python3 -c 'import secrets;print(secrets.token_urlsafe(48))')" wayline
```

CI builds from the lockfile and runs the network-independent suites. See WALKTHROUGH.md for a recording outline and verification checklist.

## Credits

[OSRM routing](https://project-osrm.org/docs/v5.24.0/api/) · [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · [Tile policy](https://operations.osmfoundation.org/policies/tiles/) · [Open-Meteo forecast](https://open-meteo.com/en/docs) · [Open-Meteo geocoding](https://open-meteo.com/en/docs/geocoding-api). Open-Meteo data is attributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Geocoding uses [GeoNames](https://www.geonames.org/). Bundled libraries retain their license notices.
