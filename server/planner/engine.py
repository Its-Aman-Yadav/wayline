"""Pure route geometry and time calculations. Coordinates are always lon, lat."""
from math import asin, cos, hypot, radians, sin, sqrt, isfinite
from bisect import bisect_left
from itertools import accumulate

MILE = 1609.344


class NoData(Exception):
    """Provider data is absent or unsafe to use."""


def miles(a, b):
    x, y, u, v = map(radians, [*a, *b])
    h = sin((v-y)/2)**2 + cos(y)*cos(v)*sin((u-x)/2)**2
    return 7917.52 * asin(min(1, sqrt(h)))


def interpolate(a, b, fraction):
    return [round(x + fraction * (y-x), 6) for x, y in zip(a, b)]


def sample(raw, spacing):
    """Use actual edge distances and durations. Preserve start, end & partial miles."""
    points = raw["geometry"]["coordinates"]
    annotations = [leg["annotation"] for leg in raw["legs"]]
    lengths = [x/MILE for leg in annotations for x in leg["distance"]]
    times = [x for leg in annotations for x in leg["duration"]]
    if (len(points) != len(lengths)+1 or len(times) != len(lengths)
            or any(not isfinite(x) or x < 0 for x in lengths + times)
            or not all(len(p) == 2 and -180 <= p[0] <= 180 and -85 <= p[1] <= 85 for p in points)
            or not sum(times) or not sum(lengths) or raw["duration"] <= 0):
        raise NoData("The routing service returned incomplete geometry.")
    distance = list(accumulate(lengths, initial=0))
    elapsed = list(accumulate(times, initial=0))
    total = distance[-1]
    if total > 3500 or raw["duration"] > 96*3600:
        raise NoData("This trip exceeds the planning limit. Split it into shorter trips.")
    stops = []
    targets = [i*spacing for i in range(1, int(total/spacing)+1) if total-i*spacing > 0.00001]
    for target in targets:
        i = bisect_left(distance, target)-1
        frac = (target-distance[i])/lengths[i]
        seconds = (elapsed[i] + frac*times[i])*raw["duration"]/elapsed[-1]
        stops.append({"p": interpolate(points[i], points[i+1], frac),
                      "mile": target, "seconds": round(seconds)})
    stops.insert(0, {"p": points[0], "mile": 0, "seconds": 0})
    stops.append({"p": points[-1], "mile": round(total, 4), "seconds": round(raw["duration"])})
    # Decimate only for display, after sampling the full road geometry.
    line = [points[0]]
    for p in points[1:-1]:
        if hypot(p[0]-line[-1][0], p[1]-line[-1][1]) >= min(.003, total/100000):
            line.append(p)
    line.append(points[-1])
    return {"line": line, "stops": stops, "name": next((leg.get("summary", "")
            for leg in raw["legs"] if leg.get("summary")), "")[:48]}


def distinct(route, others):
    # Reject near-clones, even when they have different vertex counts.
    def signature(r):
        return {(round(x, 2), round(y, 2)) for x, y in r["line"]}
    cells = signature(route)
    for other in others:
        old = signature(other)
        if len(cells & old) / len(cells | old) > .90:
            return False
    return True
