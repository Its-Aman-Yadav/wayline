export type Point = [number, number]; // longitude, latitude

export type Weather = [number, number, number]; // mph, inches/hour rain, inches/hour snow

export type Place = {
  label: string;
  p: Point;
};

export type Trip = {
  origin: Place;
  destination: Place;
  load: number;
  departure: string;
  spacing: number;
  demo: boolean;
};

export type Stop = {
  p: Point;
  mile: number;
  seconds: number;
  weather: Weather;
  hours: Weather[];
};

export type Road = {
  name: string;
  line: Point[];
  stops: Stop[];
};

export const levels = ['Low', 'Moderate', 'High', 'Severe', 'No Travel'];

export const colors = ['#21a766', '#f6a51b', '#f47521', '#ef4146', '#96164d'];

export const routes = ['#086be8', '#6855c5', '#087e8c'];

function precipitation(value: number, low: number, high: number, severe: number, limit: number) {
  return value > limit ? 4 : value >= severe ? 3 : value >= high ? 2 : value >= low ? 1 : 0;
}

export function classify([wind, rain, snow]: Weather, load: number) {
  if (![wind, rain, snow, load].every(x => Number.isFinite(x) && x >= 0)) throw Error('Missing weather or load.');
  if (wind >= 55 || (wind >= 45 && load > 30000)) return 4;
  let breeze = 0;
  if (wind >= 45 || (wind >= 35 && load > 40000)) breeze = 3;
  else if (wind >= 35) breeze = 2;
  else if (wind >= 25) breeze = 1;
  return Math.max(breeze, precipitation(rain, .10, .25, .50, 1), precipitation(snow, .5, 1, 2, 3));
}

export function evaluate(road: Road, load: number) {
  const stops = road.stops.map(s => ({
    ...s,
    risk: classify(s.weather, load)
  }));
  const miles = [0, 0, 0, 0, 0];
  // Assign each half-segment to its closest checkpoint, including partial legs.
  for (let i = 1; i < stops.length; i++) {
    const half = (stops[i].mile - stops[i - 1].mile) / 2;
    miles[stops[i - 1].risk] += half;
    miles[stops[i].risk] += half;
  }
  const end = stops.at(-1)!;
  const average = miles.reduce((sum, n, i) => sum + n * i, 0) / end.mile;
  return {
    ...road,
    stops,
    miles,
    average,
    total: end.mile,
    seconds: end.seconds,
    peak: Math.max(...stops.map(s => s.risk)),
    blocked: stops.some(s => s.risk === 4)
  };
}

export type Route = ReturnType<typeof evaluate>;

export function rank(roads: Road[], load: number) {
  return roads.map(r => evaluate(r, load)).sort((a, b) => Number(a.blocked) - Number(b.blocked) ||
    a.miles[4] - b.miles[4] ||
    a.miles[3] - b.miles[3] ||
    a.miles[2] - b.miles[2] ||
    a.average - b.average ||
    a.seconds - b.seconds);
}

export function duration(seconds: number) {
  const n = Math.round(seconds / 60);
  return (n >= 60 ? Math.floor(n / 60) + 'h ' : '') + n % 60 + 'm';
}

export function clock(iso: string, seconds = 0, date = false) {
  return new Date(Date.parse(iso) + seconds * 1000).toLocaleString('en-US', {
    ...(date ? {
      month: 'short',
      day: 'numeric'
    } : {}),
    hour: 'numeric',
    minute: '2-digit'
  });
}
