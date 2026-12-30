import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { CloudSun, Minus, Plus, Maximize, Play, Pause, Layers, Navigation, Flag, Wind, CloudRain, Snowflake, X, ChevronLeft, ChevronRight } from 'lucide-react';

import { classify, clock, colors, duration, levels, routes, type Point, type Route, type Trip } from './model.ts';

import { heat, illustration, prepare, tiles, viewport } from './cartography.ts';

type Props = {
  roads: Route[];
  trip: Trip;
  selected: number;
  choose: (n: number) => void;
  detail: number | null;
  inspect: (n: number | null) => void;
};

export default function MapView({
  roads,
  trip,
  selected,
  choose,
  detail,
  inspect
}: Props) {
  const container = useRef<HTMLDivElement>(null),
    base = useRef<HTMLCanvasElement>(null),
    field = useRef<HTMLCanvasElement>(null);
  const [[w, h, inset], resize] = useState([820, 670, 0]),
    [zoom, setZoom] = useState(0),
    [pan, move] = useState<Point>([0, 0]);
  const drag = useRef<Point | null>(null);
  const [show, toggle] = useState(true),
    [dots, setDots] = useState(true),
    [layers, menu] = useState(false);
  const [hour, slide] = useState(0),
    [playing, play] = useState(false),
    [tileError, setTileError] = useState(false);
  const road = roads[selected],
    stop = detail === null ? null : road.stops[detail];
  const v = useMemo(() => viewport(roads, w, h, zoom, pan, inset), [roads, w, h, zoom, pan, inset]);
  const lines = useMemo(() => roads.map(r => r.line.map(p => v.project(p).map(x => x.toFixed(1)).join(',')).join(' ')), [roads, v]);
  useLayoutEffect(() => {
    const map = container.current!;
    const surface = map.querySelector('.surface')!;
    const obs = new ResizeObserver(() => {
      const { width, height } = map.getBoundingClientRect();
      resize([width, height, Math.max(0, surface.getBoundingClientRect().width - width)]);
    });
    obs.observe(map);
    obs.observe(surface);
    return () => obs.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (trip.demo) illustration(prepare(base.current!, v), v);
  }, [trip.demo, v]);
  useLayoutEffect(() => {
    if (show) heat(field.current!, v, roads, hour, trip.load);
  }, [v, roads, trip.load, hour, show]);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => slide(i => (i + 1) % 49), 600);
    return () => clearInterval(id);
  }, [playing]);
  function fit() {
    setZoom(0);
    move([0, 0]);
    inspect(null);
  }
  function changeZoom(by: number) {
    const next = Math.max(-.5, Math.min(trip.demo ? 2 : 5, zoom + by));
    const mult = 2 ** (next - zoom);
    move(([x, y]) => [x * mult, y * mult]);
    setZoom(next);
  }
  const ordered = roads.map((_, i) => i).filter(i => i !== selected).concat(selected);
  const endpoints = [road.stops[0], road.stops.at(-1)!];
  return <section className="map" ref={container} aria-label="Route map">
    <div className="surface" onPointerDown={e => {
      if ((e.target as Element).closest('button,polyline,circle')) return;
      drag.current = [e.clientX - pan[0], e.clientY - pan[1]];
      e.currentTarget.setPointerCapture(e.pointerId);
      menu(false);
      inspect(null);
    }} onPointerMove={e => {
      if (drag.current) move([e.clientX - drag.current[0], e.clientY - drag.current[1]]);
    }} onPointerUp={() => drag.current = null} onPointerCancel={() => drag.current = null}>
    {trip.demo ? <canvas ref={base} /> : tiles(v).map(t => <img className="tile" key={t.url} src={t.url} alt="" draggable={false} style={{
        left: t.left,
        top: t.top,
        width: t.size,
        height: t.size
      }} onError={() => setTileError(true)} />)}
    {show && <canvas className="heat" ref={field} />}
    <svg width="100%" height="100%" className="roads">
      {ordered.map(i => <g key={i} onClick={() => choose(i)} style={{
          cursor: 'pointer'
        }}>
        <polyline points={lines[i]} fill="none" stroke="#fff" strokeWidth={i === selected ? 10 : 7} />
        <polyline points={lines[i]} fill="none" stroke={routes[i]} strokeWidth={i === selected ? 6.5 : 4.5} />
        <polyline points={lines[i]} fill="none" stroke="transparent" strokeWidth="14" />
        {dots && roads[i].stops.slice(1, -1).map((s, j) => {
            const [x, y] = v.project(s.p);
            return <g key={j} onClick={e => {
              e.stopPropagation();
              choose(i);
              inspect(j + 1);
            }}>
            <circle cx={x} cy={y} r="10" fill="transparent" />
            <circle cx={x} cy={y} r={selected === i ? 4.6 : 3.8} fill={colors[s.risk]} stroke="white" strokeWidth="2">
              <title>{s.mile + ' mi • ' + levels[s.risk] + ' • ' + clock(trip.departure, s.seconds)}</title></circle>
          </g>;
          })}
      </g>)}
    {stop && <circle cx={v.project(stop.p)[0]} cy={v.project(stop.p)[1]} r="12" fill="none" stroke="#172532" strokeWidth="3" />}
    </svg>
    {roads.map((r, i) => {
        const s = r.stops[Math.floor((r.stops.length - 1) * (trip.demo ? r.name.startsWith('I-94') ? .42 : r.name.startsWith('I-80') ? .49 : .33 : [.30, .52, .72][i]))];
        const [x, y] = v.project(s.p);
        const sampleOffset = trip.demo ? r.name.startsWith('I-94') ? -41 : r.name.startsWith('I-80') ? 39 : -35 : [0, -42, 42][i];
        return <button key={i} title={r.name + ' · ' + Math.round(r.total) + ' mi · ETA ' + clock(trip.departure, r.seconds, true) + ' · ' + levels[r.peak]} className={'duration ' + (i === selected ? 'active' : '')} onClick={() => choose(i)} style={{
          left: x,
          top: y + sampleOffset,
          color: i === selected ? 'white' : '#1c1c1e',
          background: i === selected ? routes[i] : 'white'
        }}>
        <span style={{
            background: i === selected ? 'white' : routes[i]
          }} />{duration(r.seconds)}</button>;
      })}
    {endpoints.map((s, i) => {
        const [x, y] = v.project(s.p);
        return <button key={i} className={'endpoint ep' + i} style={{
          left: x,
          top: y
        }} onClick={() => inspect(i ? road.stops.length - 1 : 0)}>
        <span>{i ? <Flag size={16} fill="currentColor"/> : <Navigation size={16} fill="currentColor"/>}</span><strong>{(i ? trip.destination : trip.origin).label.split(',')[0]}</strong></button>;
      })}
    </div>
    <div className="maptools">
      <button className="floating overlay" aria-pressed={show} onClick={() => {
        toggle(!show);
        if (show) play(false);
      }}>
        <CloudSun size={20} /> Weather heatmap <span className={'switch ' + (show ? 'on' : '')} /></button>
      <button className="floating layer" aria-label="Map layers" aria-expanded={layers} onClick={() => menu(!layers)}><Layers size={18} /></button>
      {layers && <div className="floating menu"><label><input type="checkbox" checked={dots} onChange={() => setDots(!dots)} /> Checkpoints</label>
        <small>Risk at arrival</small>{levels.map((l, i) => <div key={l}><i style={{
            background: colors[i]
          }} />{l}</div>)}</div>}
    </div>
    <div className="zoom"><div className="floating">
      <button aria-label="Zoom in" onClick={() => changeZoom(.5)}><Plus /></button>
      <button aria-label="Zoom out" onClick={() => changeZoom(-.5)}><Minus /></button></div>
      <button className="floating" aria-label="Fit routes" onClick={fit}><Maximize /></button></div>
    {tileError && <div className="maperror">Some map tiles are unavailable.</div>}
    {stop && detail !== null && <section className="floating popup" style={w > 680 ? {
      left: v.project(stop.p)[0] - inset > w / 2 ? '27%' : '73%'
    } : {}} role="dialog" aria-label="Checkpoint details">
      <div className="row"><b>Checkpoint {detail + 1} of {road.stops.length}</b><button aria-label="Close checkpoint" onClick={() => inspect(null)}><X size={17} /></button></div>
      <small>{road.name} · Mile {+stop.mile.toFixed(1)}</small>
      <p><i style={{
          background: colors[stop.risk]
        }} />{levels[stop.risk]} at arrival · {clock(trip.departure, stop.seconds, true)}</p>
      <div className="metrics">{[Wind, CloudRain, Snowflake].map((Icon, i) => <div key={i}><Icon size={18} />{['Wind', 'Rain', 'Snow'][i]}<b>{+stop.weather[i].toFixed(2)} {i ? 'in/h' : 'mph'}</b></div>)}</div>
      <div className="row"><button aria-label="Previous checkpoint" disabled={!detail} onClick={() => inspect(detail - 1)}><ChevronLeft /></button>
        <small>At +{hour}h · {levels[classify(stop.hours[hour], trip.load)]}</small>
        <button aria-label="Next checkpoint" disabled={detail === road.stops.length - 1} onClick={() => inspect(detail + 1)}><ChevronRight /></button></div>
    </section>}
    {show && <div className="floating timeline">
      <div className="row"><div className="forecast"><b>Forecast</b><span>{clock(trip.departure, hour * 3600, true)}{hour > 0 ? ' · +' + hour + 'h' : ''}</span></div>
      <div className="legend">Low <span /> No Travel</div></div>
      <div className="scrub"><button aria-label={playing ? 'Pause forecast' : 'Play forecast'} onClick={() => play(!playing)}>{playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</button>
      <div><input aria-label="Hours from departure" type="range" min="0" max="48" value={hour} onChange={e => {
            play(false);
            slide(+e.target.value);
          }} style={{
            background: `linear-gradient(to right,#006de6 ${hour / 48 * 100}%,#d3d9e2 0)`
          }} />
      <div className="ticks">{[0, 6, 12, 18, 24, 30, 36, 42, 48].map(n => <button key={n} aria-pressed={hour === n} onClick={() => {
              slide(n);
              play(false);
            }}>{n ? '+' + n + 'h' : 'Start'}</button>)}</div></div></div>
    </div>}
    <div className="attribution">{trip.demo ? 'Illustrative map · Simulated forecast' : <><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · OSRM · <a href="https://open-meteo.com/">Open-Meteo</a></>}</div>
  </section>;
}
