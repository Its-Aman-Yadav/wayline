import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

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

type Camera = {
  zoom: number;
  pan: Point;
};

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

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
    field = useRef<HTMLCanvasElement>(null),
    scrubber = useRef<HTMLInputElement>(null);
  const [[w, h, inset], resize] = useState([820, 670, 0]);
  const [camera, setCamera] = useState<Camera>({ zoom: 0, pan: [0, 0] });
  const cameraRef = useRef<Camera>(camera);
  const targetRef = useRef<Camera>(camera);
  const jumpTileZoomRef = useRef<number | null>(null);
  const cameraRaf = useRef<number | null>(null);
  const drag = useRef<{ ox: number; oy: number; lastX: number; lastY: number; lastT: number; vx: number; vy: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const [show, toggle] = useState(true),
    [dots, setDots] = useState(true),
    [layers, menu] = useState(false);
  const [hour, setHour] = useState(0),
    [playing, play] = useState(false),
    [tileError, setTileError] = useState(false);
  const [loadedTiles, setLoadedTiles] = useState<Set<string>>(() => new Set());
  const frameRef = useRef(0);
  const frameTargetRef = useRef(0);
  const frameRaf = useRef<number | null>(null);
  const playingRef = useRef(playing);
  playingRef.current = playing;

  const road = roads[selected],
    stop = detail === null ? null : road.stops[detail];
  const v = useMemo(() => viewport(roads, w, h, camera.zoom, camera.pan, inset), [roads, w, h, camera.zoom, camera.pan, inset]);
  const viewRef = useRef(v);
  viewRef.current = v;
  // Keep the illustrated demo map GPU-transformed during active pan/zoom and re-rasterize crisply when idle.
  const [baseView, setBaseView] = useState(v);
  const baseDrawnKey = useRef('');
  const settleTimer = useRef<number | null>(null);
  const lines = useMemo(() => roads.map(r => r.line.map(p => v.project(p).map(x => x.toFixed(1)).join(',')).join(' ')), [roads, v]);

  useEffect(() => {
    cameraRef.current = camera;
  }, [camera]);

  const stopCameraAnim = useCallback(() => {
    if (cameraRaf.current !== null) {
      cancelAnimationFrame(cameraRaf.current);
      cameraRaf.current = null;
    }
  }, []);

  const baseScale = useMemo(() => viewport(roads, w, h, 0, [0, 0], inset).scale, [roads, w, h, inset]);
  const baseView0 = useMemo(() => viewport(roads, w, h, 0, [0, 0], inset), [roads, w, h, inset]);
  const minZoom = useMemo(() => {
    if (trip.demo) return -1;
    // Keep the full world grid covering the viewport even at maximum zoom-out.
    const minScale = Math.max(1024, w + inset, h);
    return Math.min(-0.5, Math.log2(minScale / (baseScale || 1)));
  }, [trip.demo, baseScale, w, h, inset]);
  const maxZoom = useMemo(() => {
    if (trip.demo) return 2;
    return Math.max(5, Math.min(11, 17 - Math.log2((baseScale || 256) / 256)));
  }, [trip.demo, baseScale]);
  const clampZoom = useCallback((z: number) => Math.max(minZoom, Math.min(maxZoom, z)), [minZoom, maxZoom]);
  const clampCamera = useCallback((cam: Camera): Camera => {
    const z = clampZoom(cam.zoom);
    if (trip.demo) return { zoom: z, pan: cam.pan };
    // Clamp vertical pan to the Web Mercator world bounds while horizontal tiles wrap seamlessly.
    const scale = baseScale * 2 ** z;
    const midY = (h / 2 - 40 - baseView0.oy) / (baseScale || 1);
    const baseOy = h / 2 - 40 - scale * midY;
    const maxPanY = -baseOy;
    const minPanY = h - scale - baseOy;
    const py = scale >= h ? Math.max(minPanY, Math.min(maxPanY, cam.pan[1])) : (minPanY + maxPanY) / 2;
    return { zoom: z, pan: [cam.pan[0], py] };
  }, [trip.demo, clampZoom, baseScale, baseView0.oy, h]);

  const animateCameraTo = useCallback((nextRaw: Camera, immediate = false) => {
    const next = clampCamera(nextRaw);
    targetRef.current = next;
    stopCameraAnim();
    if (immediate || prefersReducedMotion()) {
      jumpTileZoomRef.current = null;
      cameraRef.current = next;
      setCamera(next);
      return;
    }
    const startZoom = cameraRef.current.zoom;
    if (Math.abs(next.zoom - startZoom) > 0.75) {
      const refZ = next.zoom > startZoom ? startZoom : next.zoom;
      jumpTileZoomRef.current = Math.min(18, Math.max(0, Math.round(Math.log2((baseScale * 2 ** refZ) / 256))));
    } else {
      jumpTileZoomRef.current = null;
    }
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(48, Math.max(1, now - last));
      last = now;
      const alpha = 1 - Math.exp(-dt / 85);
      const cur = cameraRef.current;
      const tgt = targetRef.current;
      const dz = tgt.zoom - cur.zoom;
      const dx = tgt.pan[0] - cur.pan[0];
      const dy = tgt.pan[1] - cur.pan[1];
      if (Math.abs(dz) <= 0.75) jumpTileZoomRef.current = null;
      if (Math.abs(dz) < 0.001 && Math.abs(dx) < 0.25 && Math.abs(dy) < 0.25) {
        jumpTileZoomRef.current = null;
        cameraRef.current = tgt;
        setCamera(tgt);
        cameraRaf.current = null;
        return;
      }
      const step = clampCamera({
        zoom: cur.zoom + dz * alpha,
        pan: [cur.pan[0] + dx * alpha, cur.pan[1] + dy * alpha]
      });
      cameraRef.current = step;
      setCamera(step);
      cameraRaf.current = requestAnimationFrame(tick);
    };
    cameraRaf.current = requestAnimationFrame(tick);
  }, [baseScale, clampCamera, stopCameraAnim]);

  useEffect(() => () => {
    stopCameraAnim();
    if (frameRaf.current !== null) cancelAnimationFrame(frameRaf.current);
    if (settleTimer.current !== null) clearTimeout(settleTimer.current);
  }, [stopCameraAnim]);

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
    if (!trip.demo || !base.current) return;
    const sizeKey = `${w}:${h}:${inset}`;
    const ratio = v.scale / (baseView.scale || v.scale);
    const tx = v.ox - ratio * baseView.ox;
    const ty = v.oy - ratio * baseView.oy;
    // Re-rasterize immediately on resize or if GPU scaling would expose an empty canvas margin.
    const leavesGap = tx > 0.5 || ty > 0.5 || tx + baseView.width * ratio < v.width - 0.5 || ty + baseView.height * ratio < v.height - 0.5;
    if (baseDrawnKey.current !== sizeKey || leavesGap) {
      if (settleTimer.current !== null) clearTimeout(settleTimer.current);
      baseDrawnKey.current = sizeKey;
      setBaseView(v);
      illustration(prepare(base.current, v), v);
      return;
    }
    if (settleTimer.current !== null) clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      if (!base.current) return;
      const latest = viewRef.current;
      setBaseView(latest);
      illustration(prepare(base.current, latest), latest);
    }, 120);
  }, [trip.demo, v, w, h, inset, baseView]);

  const paintScrubber = useCallback((frame: number) => {
    const el = scrubber.current;
    if (!el) return;
    el.value = String(frame);
    el.style.background = `linear-gradient(to right,#006de6 ${frame / 48 * 100}%,#d3d9e2 0)`;
  }, []);

  useLayoutEffect(() => {
    if (show && field.current) {
      heat(field.current, v, roads, frameRef.current, trip.load);
      paintScrubber(frameRef.current);
    }
  }, [v, roads, trip.load, show, paintScrubber]);

  const stopPlay = useCallback(() => {
    playingRef.current = false;
    play(false);
    if (frameRaf.current !== null) {
      cancelAnimationFrame(frameRaf.current);
      frameRaf.current = null;
    }
  }, []);

  const startFrameEase = useCallback((target: number, immediate = false) => {
    const clamped = Math.max(0, Math.min(48, target));
    frameTargetRef.current = clamped;
    if (frameRaf.current !== null && !playingRef.current) {
      cancelAnimationFrame(frameRaf.current);
      frameRaf.current = null;
    }
    if (immediate || prefersReducedMotion()) {
      frameRef.current = clamped;
      setHour(Math.round(clamped));
      paintScrubber(clamped);
      if (field.current) heat(field.current, viewRef.current, roads, clamped, trip.load);
      return;
    }
    if (playingRef.current) return;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(48, Math.max(1, now - last));
      last = now;
      const diff = frameTargetRef.current - frameRef.current;
      if (Math.abs(diff) < 0.015) {
        frameRef.current = frameTargetRef.current;
        const r = Math.round(frameRef.current);
        setHour(prev => prev === r ? prev : r);
        paintScrubber(frameRef.current);
        if (field.current) heat(field.current, viewRef.current, roads, frameRef.current, trip.load);
        frameRaf.current = null;
        return;
      }
      frameRef.current += diff * (1 - Math.exp(-dt / 80));
      const r = Math.round(frameRef.current);
      setHour(prev => prev === r ? prev : r);
      paintScrubber(frameRef.current);
      if (field.current) heat(field.current, viewRef.current, roads, frameRef.current, trip.load);
      frameRaf.current = requestAnimationFrame(tick);
    };
    frameRaf.current = requestAnimationFrame(tick);
  }, [roads, trip.load, paintScrubber]);

  // Silky 60fps continuous radar playback without React re-renders between hours.
  useEffect(() => {
    if (!playing || !show) return;
    if (frameRaf.current !== null) {
      cancelAnimationFrame(frameRaf.current);
      frameRaf.current = null;
    }
    const reduced = prefersReducedMotion();
    if (reduced) {
      const id = setInterval(() => {
        const next = (Math.round(frameRef.current) + 1) % 49;
        frameRef.current = next;
        setHour(next);
        paintScrubber(next);
        if (field.current) heat(field.current, viewRef.current, roads, next, trip.load);
      }, 600);
      return () => clearInterval(id);
    }
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(64, Math.max(0, now - last));
      last = now;
      // ~1.65 forecast hours per second matches the 600ms step pace seamlessly.
      const next = (frameRef.current + dt / 600) % 48;
      frameRef.current = next;
      frameTargetRef.current = next;
      const rounded = Math.round(next);
      setHour(prev => prev === rounded ? prev : rounded);
      paintScrubber(next);
      if (field.current) heat(field.current, viewRef.current, roads, next, trip.load);
      frameRaf.current = requestAnimationFrame(tick);
    };
    frameRaf.current = requestAnimationFrame(tick);
    return () => {
      if (frameRaf.current !== null) {
        cancelAnimationFrame(frameRaf.current);
        frameRaf.current = null;
      }
    };
  }, [playing, show, roads, trip.load, paintScrubber]);

  const zoomAt = useCallback((by: number, clientX?: number, clientY?: number, immediate = false) => {
    const baseCam = immediate ? cameraRef.current : targetRef.current;
    const nextZoom = clampZoom(baseCam.zoom + by);
    if (nextZoom === baseCam.zoom) return;
    const mult = 2 ** (nextZoom - baseCam.zoom);
    let anchorX = 0,
      anchorY = 0;
    if (clientX !== undefined && clientY !== undefined && container.current) {
      const rect = container.current.getBoundingClientRect();
      anchorX = clientX - (rect.left + w / 2);
      anchorY = clientY - (rect.top + h / 2 - 40);
    }
    animateCameraTo({
      zoom: nextZoom,
      pan: [
        (baseCam.pan[0] - anchorX) * mult + anchorX,
        (baseCam.pan[1] - anchorY) * mult + anchorY
      ]
    }, immediate);
  }, [animateCameraTo, clampZoom, w, h]);

  // Smooth two-finger scroll / wheel / trackpad pinch zoom anchored at cursor position.
  useEffect(() => {
    const surface = container.current?.querySelector('.surface') as HTMLElement | null;
    if (!surface) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('.popup,.timeline,.maptools,.zoom')) return;
      e.preventDefault();
      if (!e.deltaY) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 240 : 1;
      const raw = -e.deltaY * unit * (e.ctrlKey ? 0.012 : 0.0038);
      const delta = Math.max(-0.85, Math.min(0.85, raw));
      if (Math.abs(delta) < 0.0001) return;
      zoomAt(delta, e.clientX, e.clientY, true);
    };
    surface.addEventListener('wheel', onWheel, { passive: false });
    return () => surface.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // Dismiss map layers popover on outside click.
  useEffect(() => {
    if (!layers) return;
    const close = (e: Event) => {
      if (!(e.target as Element).closest('.layer,.menu')) menu(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [layers]);

  function fit() {
    animateCameraTo({ zoom: 0, pan: [0, 0] });
    inspect(null);
  }

  function finishDrag() {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (!d || prefersReducedMotion()) return;
    const speed = Math.hypot(d.vx, d.vy);
    if (speed > 0.14) {
      const coast = 190;
      const cur = cameraRef.current;
      animateCameraTo({
        zoom: cur.zoom,
        pan: [cur.pan[0] + d.vx * coast, cur.pan[1] + d.vy * coast]
      });
    }
  }

  const baseRatio = v.scale / (baseView.scale || v.scale);
  const baseTx = v.ox - baseRatio * baseView.ox;
  const baseTy = v.oy - baseRatio * baseView.oy;
  const baseTransform = Math.abs(baseRatio - 1) > 1e-4 || Math.abs(baseTx) > 0.1 || Math.abs(baseTy) > 0.1
    ? `translate(${baseTx}px, ${baseTy}px) scale(${baseRatio})`
    : undefined;

  const ordered = roads.map((_, i) => i).filter(i => i !== selected).concat(selected);
  const endpoints = [road.stops[0], road.stops.at(-1)!];
  const visibleTiles = trip.demo ? [] : tiles(v, jumpTileZoomRef.current ?? undefined);

  return <section className="map" ref={container} aria-label="Route map">
    <div className={'surface' + (dragging ? ' dragging' : '')} onPointerDown={e => {
      if ((e.target as Element).closest('button,polyline,circle')) return;
      stopCameraAnim();
      const now = performance.now();
      drag.current = {
        ox: e.clientX - cameraRef.current.pan[0],
        oy: e.clientY - cameraRef.current.pan[1],
        lastX: e.clientX,
        lastY: e.clientY,
        lastT: now,
        vx: 0,
        vy: 0
      };
      setDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
      menu(false);
      inspect(null);
    }} onPointerMove={e => {
      const d = drag.current;
      if (!d) return;
      const now = performance.now();
      const dt = Math.max(1, now - d.lastT);
      d.vx = d.vx * 0.45 + ((e.clientX - d.lastX) / dt) * 0.55;
      d.vy = d.vy * 0.45 + ((e.clientY - d.lastY) / dt) * 0.55;
      d.lastX = e.clientX;
      d.lastY = e.clientY;
      d.lastT = now;
      const next = clampCamera({ zoom: cameraRef.current.zoom, pan: [e.clientX - d.ox, e.clientY - d.oy] });
      cameraRef.current = next;
      targetRef.current = next;
      setCamera(next);
    }} onPointerUp={finishDrag} onPointerCancel={finishDrag} onDoubleClick={e => {
      if ((e.target as Element).closest('button,polyline,circle')) return;
      zoomAt(e.shiftKey ? -0.75 : 0.75, e.clientX, e.clientY);
    }}>
    {trip.demo ? <canvas ref={base} style={{ transformOrigin: '0 0', transform: baseTransform }} /> : visibleTiles.map(t => <img className={'tile' + (loadedTiles.has(t.url) ? ' loaded' : '')} key={t.key} src={t.url} alt="" draggable={false} decoding="async" style={{
        left: t.left,
        top: t.top,
        width: t.size,
        height: t.size
      }} onLoad={() => setLoadedTiles(prev => {
        if (prev.has(t.url)) return prev;
        const next = new Set(prev);
        next.add(t.url);
        return next;
      })} onError={() => setTileError(true)} />)}
    {show && <canvas className="heat" ref={field} />}
    <svg width="100%" height="100%" className="roads">
      {ordered.map(i => <g key={i} className={'road-group' + (i === selected ? ' active' : '')} onClick={() => choose(i)} style={{
          cursor: 'pointer'
        }}>
        <polyline points={lines[i]} fill="none" stroke="#fff" strokeWidth={i === selected ? 10 : 7} />
        <polyline points={lines[i]} fill="none" stroke={routes[i]} strokeWidth={i === selected ? 6.5 : 4.5} />
        <polyline points={lines[i]} fill="none" stroke="transparent" strokeWidth="14" />
        {dots && roads[i].stops.slice(1, -1).map((s, j) => {
            const [x, y] = v.project(s.p);
            const active = i === selected && detail === j + 1;
            return <g key={j} onClick={e => {
              e.stopPropagation();
              choose(i);
              inspect(j + 1);
            }}>
            <circle cx={x} cy={y} r="10" fill="transparent" />
            <circle className={'cp-dot' + (active ? ' active' : '')} cx={x} cy={y} r={active ? 6 : selected === i ? 4.6 : 3.8} fill={colors[s.risk]} stroke="white" strokeWidth="2">
              <title>{s.mile + ' mi • ' + levels[s.risk] + ' • ' + clock(trip.departure, s.seconds)}</title></circle>
          </g>;
          })}
      </g>)}
    {stop && <circle className="stop-ring" cx={v.project(stop.p)[0]} cy={v.project(stop.p)[1]} r="12" fill="none" stroke="#172532" strokeWidth="3" />}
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
        if (show) stopPlay();
      }}>
        <CloudSun size={20} /> Weather heatmap <span className={'switch ' + (show ? 'on' : '')} /></button>
      <button className="floating layer" aria-label="Map layers" aria-expanded={layers} onClick={() => menu(!layers)}><Layers size={18} /></button>
      {layers && <div className="floating menu"><label><input type="checkbox" checked={dots} onChange={() => setDots(!dots)} /> Checkpoints</label>
        <small>Risk at arrival</small>{levels.map((l, i) => <div key={l}><i style={{
            background: colors[i]
          }} />{l}</div>)}</div>}
    </div>
    <div className="zoom"><div className="floating">
      <button aria-label="Zoom in" onClick={() => zoomAt(.5)}><Plus /></button>
      <button aria-label="Zoom out" onClick={() => zoomAt(-.5)}><Minus /></button></div>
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
      <div className="scrub"><button aria-label={playing ? 'Pause forecast' : 'Play forecast'} onClick={() => {
            if (playing) stopPlay();
            else {
              playingRef.current = true;
              play(true);
            }
          }}>{playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</button>
      <div><input ref={scrubber} aria-label="Hours from departure" type="range" min="0" max="48" step="0.05" defaultValue={hour} onChange={e => {
            stopPlay();
            const val = +e.target.value;
            startFrameEase(val, true);
          }} style={{
            background: `linear-gradient(to right,#006de6 ${hour / 48 * 100}%,#d3d9e2 0)`
          }} />
      <div className="ticks">{[0, 6, 12, 18, 24, 30, 36, 42, 48].map(n => <button key={n} aria-pressed={hour === n} onClick={() => {
              stopPlay();
              startFrameEase(n);
            }}>{n ? '+' + n + 'h' : 'Start'}</button>)}</div></div></div>
    </div>}
    <div className="attribution">{trip.demo ? 'Illustrative map · Simulated forecast' : <><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · OSRM · <a href="https://open-meteo.com/">Open-Meteo</a></>}</div>
  </section>;
}
