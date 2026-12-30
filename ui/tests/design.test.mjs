import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {viewport} from '../src/cartography.ts'
import {rank, routes} from '../src/model.ts'
import {demoRoads, chicago, detroit} from '../src/demo.ts'

const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
function token(name) {
  return css.match(new RegExp('--' + name + ': (#[a-f0-9]{6});'))[1]
}
function luminance(hex) {
  return hex.slice(1).match(/../g).map(n => parseInt(n,16) / 255)
    .map(x => x <= .04045 ? x/12.92 : ((x + .055)/1.055)**2.4)
    .reduce((a,x,i) => a + x*[.2126,.7152,.0722][i],0)
}
function compare(a,b) {
  const [x,y] = [luminance(a),luminance(b)].sort((x,y) => y-x)
  const ratio = (x+.05)/(y+.05)
  assert.ok(ratio >= 4.5, a+' on '+b+' = '+ratio.toFixed(2))
  return ratio
}

test('a dark embedding surface cannot show through the document base',()=>{
  assert.match(css, /color-scheme: only light;/)
  assert.match(css, /html, body, #root \{[^}]*background: var\(--paper\)/)
  assert.match(css, /header \{[^}]*background: var\(--paper\)/)
  assert.match(css, /aside \{[^}]*background: var\(--paper\)/)
})

test('planner text, action labels and five risk badges have 4.5:1 contrast',()=>{
  for (const foreground of ['ink','blue','secondary']) {
    compare(token(foreground),token('paper'))
    compare(token(foreground),'#ffffff')
  }
  for (const background of [token('action'),...routes]) compare('#ffffff',background)
  const badges = [...css.matchAll(/\.risk\d \{ background: (#[a-f0-9]+); color: (#[a-f0-9]+) /g)]
  assert.equal(badges.length,5)
  for(const [,background,foreground] of badges) compare(foreground,background)
})

test('full-bleed map fits all sample checkpoints clear of the planner and forecast',()=>{
  const trip = {origin:chicago,destination:detroit,spacing:10,departure:'2026-12-31T08:00'}
  const roads = rank(demoRoads(trip),28000)
  for(const [screen,height,inset] of [[320,460,0],[390,490,0],[768,600,370],[1280,800,390],[1440,900,421],[1920,1080,424]]) {
    const view = viewport(roads,screen-inset,height,0,[0,0],inset)
    assert.equal(view.width,screen)
    for(const road of roads) for(const stop of road.stops) {
      const [x,y]=view.project(stop.p)
      assert.ok(x>inset+24 && x<screen-24 && y>108 && y<height-156, [screen,x,y].join(' / '))
    }
  }
})
