import { test } from 'node:test';

import assert from 'node:assert/strict';

import { rank, classify, evaluate } from '../src/model.ts';

import { demoRoads, chicago, detroit } from '../src/demo.ts';

import { tiles, viewport, heat } from '../src/cartography.ts';

import { build } from 'esbuild';

import { renderToStaticMarkup } from 'react-dom/server';

import { createElement } from 'react';

import { createRequire } from 'node:module';

for (const [key, values] of [['wind', [[24.99, 0], [25, 1], [34.99, 1], [35, 2], [44.99, 2], [45, 3], [54.99, 3], [55, 4]]], ['rain', [[.099, 0], [.1, 1], [.25, 2], [.5, 3], [1, 3], [1.001, 4]]], ['snow', [[.499, 0], [.5, 1], [1, 2], [2, 3], [3, 3], [3.01, 4]]]]) {
  test(key + ' boundaries', () => {
    for (const [v, r] of values) {
      const w = [0, 0, 0];
      w[['wind', 'rain', 'snow'].indexOf(key)] = v;
      assert.equal(classify(w, 0), r);
    }
  });
}

test('strict load escalation', () => {
  for (const [wind, load, risk] of [[45, 30000, 3], [45, 30001, 4], [35, 40000, 2], [35, 40001, 3], [44.9, 50000, 3], [55, 0, 4], [34.9, 99999, 1]]) assert.equal(classify([wind, 0, 0], load), risk);
});

test('worst condition wins', () => assert.equal(classify([25, 1, 4], 0), 4));

test('missing values fail closed', () => assert.throws(() => classify([1, null, 0], 28000)));

function road(name, winds, seconds = 100, miles = [0, 25, 30]) {
  return {
    name,
    line: [],
    stops: winds.map((w, i) => ({
      mile: miles[i],
      seconds: i * seconds,
      weather: [w, 0, 0]
    }))
  };
}

test('partial segments count by mileage', () => {
  const r = evaluate(road('x', [25, 35, 45]), 0);
  assert.deepEqual(r.miles, [0, 12.5, 15, 2.5, 0]);
  assert.equal(r.average, 50 / 30);
});

test('blocked route never wins even with one blocked endpoint', () => {
  const bad = road('blocked', [0, 0, 55]),
    ok = road('ok', [45, 45, 45]);
  assert.equal(rank([bad, ok], 0)[0].name, 'ok');
  assert.equal(rank([bad, bad], 0)[0].blocked, true);
});

test('ranking uses severe, high, average, then time', () => {
  const list = [road('severe', [0, 0, 45]), road('high', [0, 0, 35]), road('moderate', [25, 25, 25]), road('slow', [0, 0, 0], 500), road('fast', [0, 0, 0])];
  assert.deepEqual(rank(list, 0).map(r => r.name), ['fast', 'slow', 'moderate', 'high', 'severe']);
});

const trip = {
  origin: chicago,
  destination: detroit,
  spacing: 25,
  departure: '2026-12-31T08:00',
  load: 28000
};

const roads = rank(demoRoads(trip), trip.load);

test('sample checkpoints in both directions', () => {
  for (const spacing of [10, 25, 50]) {
    for (const r of demoRoads({
      ...trip,
      spacing,
      origin: detroit,
      destination: chicago
    })) {
      assert.deepEqual(r.stops[0].p, detroit.p);
      assert.equal(r.stops[1].mile, spacing);
      assert.ok(r.stops.every(s => s.hours.length === 49));
    }
  }
});

test('map fits endpoints, bounded tile count on mobile and desktop', () => {
  for (const [w, h] of [[360, 460], [860, 664], [1350, 830]]) {
    const view = viewport(roads, w, h, 0, [0, 0]);
    assert.ok(tiles(view).length < 80);
    for (const r of roads) for (const s of r.stops) {
      const [x, y] = view.project(s.p);
      assert.ok(x > 15 && x < w - 15 && y > 55 && y < h - 120);
    }
  }
});

test('forecast animation changes pixels without mutating ETA risk', () => {
  const view = viewport(roads, 780, 600, 0, [0, 0]);
  const results = [];
  const canvas = {
    getContext: () => ({
      createImageData: (w, h) => ({
        data: new Uint8ClampedArray(w * h * 4)
      }),
      putImageData: img => results.push(img.data)
    })
  };
  const before = JSON.stringify(roads);
  for (let i = 0; i <= 48; i++) heat(canvas, view, roads, i, trip.load);
  assert.notDeepEqual(results[0], results[24]);
  assert.equal(JSON.stringify(roads), before);
});

test('React renders three options, one recommendation, a map and controls', async () => {
  const result = await build({
    entryPoints: ['src/main.tsx'],
    bundle: true,
    write: false,
    platform: 'node',
    packages: 'external',
    format: 'cjs'
  });
  const m = {
    exports: {}
  };
  new Function('module', 'require', result.outputFiles[0].text)(m, createRequire(new URL('../package.json', import.meta.url)));
  const markup = renderToStaticMarkup(createElement(m.exports.App));
  assert.equal(markup.match(/<article/g)?.length, 3);
  assert.equal(markup.match(/Recommended/g)?.length, 1);
  for (const s of ['Route map', 'Hours from departure', 'Chicago', 'Detroit', 'Compare routes']) assert.ok(markup.includes(s));
});

test('walkthrough shows a one-pound change blocking US-12 at mile 150', () => {
  const option = demoRoads(trip).find(r => r.name.startsWith('US-12'))
  const stop = option.stops.find(s => s.mile === 150)
  assert.equal(stop.weather[0], 47)
  assert.equal(evaluate(option, 30000).peak, 3)
  assert.equal(evaluate(option, 30001).peak, 4)
})
