import { useEffect, useRef, useState } from 'react';

import { createRoot } from 'react-dom/client';

import { ArrowDownUp, Bookmark, BookmarkCheck, CalendarDays, ChevronDown, ChevronRight, CircleHelp, Loader2, MapPin, Route as RouteIcon, CircleCheck, Trash2, Truck, Weight, X } from 'lucide-react';

import { chicago, detroit, demoRoads } from './demo.ts';

import { search, plan } from './api.ts';

import { clock, duration, levels, rank, routes, type Trip, type Place, type Route } from './model.ts';

import MapView from './Map.tsx';

const standalone = typeof location === 'undefined' || location.protocol === 'file:';

function fresh(): Trip {
  const next = new Date();
  next.setDate(next.getDate() + 1);
  next.setHours(8, 0, 0, 0);
  return {
    demo: true,
    origin: chicago,
    destination: detroit,
    departure: next.toISOString(),
    spacing: 25,
    load: 28000
  };
}

function local(iso: string) {
  const date = new Date(iso);
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function readSaved(): Trip[] {
  try {
    return JSON.parse(localStorage.getItem('wayline.v1') || '[]');
  } catch {
    return [];
  }
}

const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function Location({
  place,
  set,
  demo,
  name
}: {
  place: Place;
  set: (p: Place) => void;
  demo: boolean;
  name: string;
}) {
  const [options, show] = useState<Place[]>([]),
    [status, report] = useState(''),
    [focus, open] = useState(false);
  const [index, highlight] = useState(0);
  useEffect(() => {
    show([]);
    report('');
    highlight(0);
    if (!focus) return;
    if (demo) {
      show([chicago, detroit]);
      return;
    }
    const q = place.label.trim().split(',')[0];
    if (q.length < 2) {
      report('Type at least two letters');
      return;
    }
    const ctrl = new AbortController();
    report('Searching…');
    const id = setTimeout(() => search(q, ctrl.signal).then(list => {
      if (!ctrl.signal.aborted) {
        show(list);
        report(list.length ? '' : 'No cities found');
      }
    }).catch(() => {
      if (!ctrl.signal.aborted) report('City search unavailable. Retry in a moment.');
    }), 350);
    return () => {
      clearTimeout(id);
      ctrl.abort();
    };
  }, [focus, demo, place.label]);
  function select(p: Place) {
    set(p);
    open(false);
  }
  return <div className="place"><label><span>{name}</span>
    <input aria-label={name} autoComplete="off" placeholder="Search for a city" required value={place.label} readOnly={demo} onChange={e => set({
        label: e.target.value,
        p: [NaN, NaN]
      })} onFocus={e => {
        open(true);
        e.target.select();
      }} onClick={() => open(true)} onBlur={() => open(false)} onKeyDown={e => {
        if (e.key === 'Escape') open(false);
        if (e.key === 'Enter' && focus && options[index]) {
          e.preventDefault();
          select(options[index]);
        }
        if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
          e.preventDefault();
          highlight(Math.max(0, Math.min(options.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1))));
        }
      }} /></label>
      {focus && <div className="choices floating">{status && <small>{status}</small>}{options.map((p, i) => <button type="button" key={i} className={i === index ? 'hover' : ''} onMouseDown={e => e.preventDefault()} onClick={() => select(p)}>{p.label}</button>)}</div>}</div>;
}

function Risk({
  n
}: {
  n: number;
}) {
  return <span className={'risk risk' + n}><i />{levels[n]}{n < 4 ? ' risk' : ''}</span>;
}

function Breakdown({
  r,
  t,
  see
}: {
  r: Route;
  t: Trip;
  see: (n: number) => void;
}) {
  return <div className="breakdown">
    <div className="row"><b>ETA {clock(t.departure, r.seconds, true)}</b><small>Avg. risk {r.average.toFixed(2)}/4</small></div>
    <div className="risklist">{levels.map((l, i) => <span key={l}>{l} <b>{+r.miles[i].toFixed(1)} mi</b></span>)}</div>
    <b>Checkpoints · {r.stops.length}</b>
    <div className="stoplist">{r.stops.map((s, n) => <button key={n} onClick={() => see(n)}><span>{+s.mile.toFixed(1)} mi</span>{clock(t.departure, s.seconds)} <Risk n={s.risk} /><ChevronRight size={13} /></button>)}</div>
  </div>;
}

const initial = fresh();

export function App() {
  const [form, edit] = useState(initial),
    [trip, commit] = useState(initial);
  const [roads, setRoads] = useState(() => rank(demoRoads(initial), initial.load));
  const [selected, pick] = useState(0),
    [detail, inspect] = useState<number | null>(null),
    [expanded, expand] = useState(-1);
  const [switching, setSwitching] = useState(false);
  const [modal, open] = useState(''),
    [busy, loading] = useState(false),
    [error, report] = useState('');
  const [saved, update] = useState<Trip[]>(readSaved),
    ctrl = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const rail = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [swapSpin, setSwapSpin] = useState(0);
  const [revision, bump] = useState(0);
  useEffect(() => {
    if (modal) dialog.current?.showModal();else dialog.current?.close();
  }, [modal]);
  function change(p: Partial<Trip>) {
    edit({
      ...form,
      ...p
    });
    report('');
  }
  function choose(n: number) {
    pick(n);
    inspect(null);
    expand(-1);
  }
  function store(list: Trip[]) {
    try {
      localStorage.setItem('wayline.v1', JSON.stringify(list));
      update(list);
    } catch {
      report('Browser storage unavailable. Allow local storage to save trips.');
    }
  }
  const isSaved = (x: Trip) => JSON.stringify(x) === JSON.stringify(trip);
  const marked = saved.some(isSaved);
  async function submit(input: Trip) {
    ctrl.current?.abort();
    const abort = new AbortController();
    ctrl.current = abort;
    report('');
    loading(true);
    try {
      if (!input.departure) throw Error('Enter the departure date and time.');
      if (!Number.isFinite(input.load) || input.load < 0 || input.load > 200000) throw Error('Enter a valid load in pounds.');
      if (![...input.origin.p, ...input.destination.p].every(Number.isFinite)) throw Error('Choose each city from the search results.');
      if (input.origin.p.toString() === input.destination.p.toString()) throw Error('Choose two different cities.');
      if (!input.demo && Date.parse(input.departure) < Date.now() - 60000) throw Error('Select a future departure.');
      const options = await plan(input, abort.signal);
      if (abort.signal.aborted) return;
      if (!options.length) throw Error('No routes found. Try another trip.');
      setRoads(rank(options, input.load));
      commit(input);
      choose(0);
      bump(n => n + 1);
      if (innerWidth < 760) requestAnimationFrame(() => document.querySelector('.map')?.scrollIntoView({
        behavior: 'smooth'
      }));
    } catch (e) {
      if (!abort.signal.aborted) report(e instanceof Error ? e.message : 'Planning failed. Retry.');
    } finally {
      if (!abort.signal.aborted) loading(false);
    }
  }
  useEffect(() => {
    if (!switching) return;
    const close = (event: Event) => {
      if (!(event.target as Element).closest('.switcher')) setSwitching(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [switching]);
  function mode() {
    if (standalone) {
      open('live');
      return;
    }
    if (!form.demo) {
      const demo = fresh();
      edit(demo);
      submit(demo);
    } else change({
      demo: false
    });
  }
  const runner = roads[1];
  const winner = roads[0];
  const why = !runner ? 'Only available route.' : runner.blocked ? 'Avoids a No Travel checkpoint.' : winner.miles[3] < runner.miles[3] ? 'Fewer severe miles than the next option.' : winner.miles[2] < runner.miles[2] ? 'Fewer high-risk miles than the next option.' : winner.average < runner.average ? 'Lower average risk than the next option.' : winner.seconds < runner.seconds ? 'Fastest among equally rated routes.' : 'Tied on exposure and travel time.';
  const dirty = JSON.stringify(form) !== JSON.stringify(trip);
  return <>
    <main><aside ref={rail} aria-label="Route planner" onScroll={e => setScrolled(e.currentTarget.scrollTop > 4)}>
    <header className={scrolled ? 'scrolled' : ''}>
      <div className="logo">
        <svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true">
          <defs><linearGradient id="sky" x1="0" y1="0" x2=".35" y2="1">
            <stop stopColor="#38b5ff"/><stop offset="1" stopColor="#0763ef"/>
          </linearGradient></defs>
          <rect width="36" height="36" rx="10" fill="url(#sky)"/>
          <path d="M6.8 18.5 28 7.3a.7.7 0 0 1 .95.95L17.7 29.4a.75.75 0 0 1-1.4-.2l-1.6-8-7.8-1.35a.72.72 0 0 1-.1-1.35" fill="white"/>
          <path d="M14.7 21.2 28.1 8 17 27.8Z" fill="#d1ebff"/>
        </svg>Wayline
      </div>
      <div className="right"><div className="switcher"><button className={'mode ' + (form.demo ? 'sample' : '')} disabled={busy} aria-expanded={switching} onClick={() => setSwitching(!switching)}><i />{form.demo ? 'Sample data' : 'Live search'}<ChevronDown size={14} /></button>
        {switching && <div className="floating modeoptions">
          {[true, false].map(d => <button key={String(d)} onClick={() => {
              setSwitching(false);
              if (d !== form.demo) mode();
            }}>
            <b>{d ? 'Sample trip' : 'Live routing'}</b><small>{d ? 'Chicago ↔ Detroit' : standalone ? 'Requires the Django app' : 'Search cities and forecasts'}</small>
          </button>)}
        </div>}</div>
        <button className="round" aria-label="Saved trips" title="Saved trips" onClick={() => open('saved')}><Bookmark size={18}/></button>
        <button className="round" aria-label="Help" onClick={() => open('help')}><CircleHelp size={21} /></button></div>
    </header>
      <form onSubmit={e => {
          e.preventDefault();
          submit(form);
        }}>
        <div className="row title"><h1>Plan a trip</h1><button type="button" className="reset" disabled={busy} onClick={() => {
              const d = fresh();
              edit(d);
              submit(d);
            }}>Reset</button></div>
        <fieldset disabled={busy}>
          <div className="locations"><div className="markers"><div /><span /><MapPin size={19} fill="currentColor" strokeWidth={1.6} /></div>
            <div className="locationsInner">
              <Location name="Origin" demo={form.demo} place={form.origin} set={origin => change({
                  origin
                })} />
              <Location name="Destination" demo={form.demo} place={form.destination} set={destination => change({
                  destination
                })} />
            </div>
            <button type="button" className="swap" aria-label="Swap cities" onClick={() => {
                setSwapSpin(s => s + 1);
                change({
                  origin: form.destination,
                  destination: form.origin
                });
              }}><ArrowDownUp size={17} style={{
                transform: `rotate(${swapSpin * 180}deg)`
              }} /></button>
          </div>
          <div className="inputs">
            <label className="date"><span><CalendarDays size={14} /> Departure</span>
              <b>{form.departure ? clock(form.departure, 0, true) : 'Pick time'}</b>
              <input type="datetime-local" aria-label="Departure" required value={form.departure ? local(form.departure) : ''} onClick={e => {
                  try {
                    e.currentTarget.showPicker();
                  } catch {}
                }} onChange={e => change({
                  departure: e.target.value && Number.isFinite(Date.parse(e.target.value)) ? new Date(e.target.value).toISOString() : ''
                })} /></label>
            <label><span><Weight size={14} /> Load weight</span><div><input type="number" min="0" max="200000" step="1" required aria-label="Load weight in pounds" value={Number.isNaN(form.load) ? '' : form.load} onChange={e => change({
                    load: e.target.valueAsNumber
                  })} /> lb</div></label>
          </div>
          <div className="spacing"><span>Checkpoint interval</span><div className="seg" style={{
              '--seg-idx': [10, 25, 50].indexOf(form.spacing)
            } as React.CSSProperties}><span className="seg-thumb" aria-hidden="true" />{[10, 25, 50].map(n => <button type="button" key={n} aria-pressed={form.spacing === n} onClick={() => change({
                  spacing: n
                })}>{n} mi</button>)}</div></div>
          <button className="submit" disabled={busy}>{busy ? <Loader2 size={18} className="spin" /> : <RouteIcon size={18} />}{busy ? 'Checking routes…' : form.demo ? 'Compare routes' : 'Find live routes'}</button>
        </fieldset>
        {busy && <button className="cancel" type="button" onClick={() => {
            ctrl.current?.abort();
            loading(false);
          }}>Cancel request</button>}
        {error && <p className="warning" role="alert">{error}</p>}
      </form>
      <div className="results">
        <div className="row"><h2>Route options</h2>
          <button className="save" onClick={() => store(marked ? saved.filter(x => !isSaved(x)) : [trip, ...saved])}>{marked ? <BookmarkCheck /> : <Bookmark />}{marked ? 'Saved' : 'Save trip'}</button></div>
        {dirty && <p className="notice">Showing {trip.demo ? 'sample' : 'previous'} results until you update the routes.</p>}
        {roads.length < 3 && <p className="notice">Only {roads.length} distinct road route(s) available.</p>}
        {roads[0].blocked && <p role="alert" className="warning">No Travel on every route. Try a later departure.</p>}
        {roads.map((r, i) => <article key={revision + '-' + i} className={selected === i ? 'selected' : ''} style={{
            '--route': routes[i],
            '--i': i
          } as React.CSSProperties}>
          <button className="card" aria-pressed={selected === i} onClick={() => {
              choose(i);
              expand(expanded === i ? -1 : i);
            }} aria-expanded={expanded === i}>
            <span className="route-symbol" aria-hidden="true">
              <svg width="25" height="25" viewBox="0 0 26 26" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                <path d="M5 18v-1.1a4 4 0 0 1 4-4h8a4 4 0 0 0 4-4V8"/>
                <circle cx="5" cy="20.5" r="2.5"/><circle cx="21" cy="5.5" r="2.5"/>
              </svg>
            </span>
            <span className="summary">
              <strong>{duration(r.seconds)}</strong>
              <span className="rname" title={r.name}>{r.name || 'Route ' + (i+1)} · {Math.round(r.total)} mi</span>
            </span>
            <span className="assessment">
              {!i && !r.blocked && <span className="recommended"><CircleCheck size={13}/>Recommended</span>}
              <Risk n={r.peak}/>
            </span>
            <ChevronRight className={expanded === i ? 'rotate' : ''} size={15}/>
          </button>
          <div className={'collapse' + (expanded === i ? ' open' : '')} aria-hidden={expanded !== i}>
            <div>
              {i === 0 && !r.blocked && <p className="why">{why}</p>}
              <Breakdown r={r} t={trip} see={n => {
                  inspect(n);
                  if (innerWidth < 760) document.querySelector('.map')?.scrollIntoView({ behavior: 'smooth' });
                }} />
            </div>
          </div>
        </article>)}
        <div className="foot"><Truck size={16} /><span>{trip.demo ? 'Simulated trip for demonstration.' : 'Road routes exclude truck-specific restrictions.'} Times in {timezone.replaceAll('_', ' ')}. Planning only.</span></div>
      </div>
    </aside>
    <MapView key={revision} roads={roads} selected={selected} choose={choose} trip={trip} detail={detail} inspect={inspect} />
    </main>
    <dialog ref={dialog} onCancel={() => open('')} onClick={e => {
        if (e.target === dialog.current) open('');
      }}><div className="row"><h2>{modal === 'saved' ? 'Saved trips' : modal === 'live' ? 'Live planning' : 'How it works'}</h2><button aria-label="Close" onClick={() => open('')}><X size={20} /></button></div>
      {modal === 'saved' ? <>
        {!saved.length && <p>Save a trip from Route options to reuse its cities, time, load and interval on this device.</p>}
        {saved.map((s, i) => <div className="saved" key={i}><button disabled={busy} onClick={() => {
            const updated = Date.parse(s.departure) < Date.now() ? {
              ...s,
              departure: fresh().departure
            } : s;
            edit(updated);
            open('');
            submit(updated);
          }}><b>{s.origin.label} → {s.destination.label}</b><small>{s.demo ? 'Sample' : 'Live'} · {clock(s.departure, 0, true)} · {s.load.toLocaleString()} lb</small></button>
          <button aria-label="Remove trip" onClick={() => store(saved.filter((_, n) => n !== i))}><Trash2 size={17} /></button></div>)}
        {!!saved.length && <small>Past departures move to tomorrow at 8 AM when reopened.</small>}</> : modal === 'live' ? <p>This offline preview uses simulated Chicago–Detroit trips. Launch the included Django project to search cities and request live routes and forecasts.</p> : <>
        <p>Use the data switch to choose a sample or live trip. Click a route card for its checkpoint list and risk breakdown. Select a dot to see the weather at arrival.</p>
        <h3>How the recommendation works</h3><p>Any No Travel checkpoint excludes that route. The remaining routes are compared by severe miles, high miles, distance-weighted average risk and finally travel time. A card shows its worst checkpoint.</p>
        <h3>Forecast vs. arrival</h3><p>The heatmap previews conditions at a single hour after departure. The coloured dots and route rankings always use each checkpoint’s own ETA. Change departure and compare again to recalculate.</p>
        <p>Times use {timezone}. Load affects wind risk. The app does not check legal truck clearances, rest breaks or road closures. Verify conditions before travelling.</p></>}
    </dialog>
  </>;
}

if (typeof document !== 'undefined') createRoot(document.getElementById('root')!).render(<App />);
