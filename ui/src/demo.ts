import type {Point,Place,Trip,Weather,Road,Stop} from './model.ts'
export const chicago:Place={label:'Chicago, IL',p:[-87.63,41.88]}
export const detroit:Place={label:'Detroit, MI',p:[-83.05,42.33]}
const common:Point[]=[chicago.p,[-87.62,41.79],[-87.58,41.76],[-87.53,41.68],[-87.45,41.67],[-87.4,41.61],[-87.31,41.6],[-87.23,41.58]]
const finish:Point[]=[[-83.48,42.24],[-83.38,42.23],[-83.29,42.24],[-83.23,42.29],[-83.15,42.31],detroit.p]
const corridors:{name:string,minutes:number,distance:number,line:Point[]}[]=[
  {name:'I-94 E',minutes:268,distance:283,line:[...common,[-87.12,41.61],[-87.02,41.66],[-86.87,41.69],[-86.76,41.79],[-86.66,41.83],[-86.6,41.94],[-86.49,42.04],[-86.36,42.1],[-86.21,42.14],[-86.16,42.18],[-86.04,42.2],[-85.85,42.2],[-85.71,42.24],[-85.52,42.24],[-85.39,42.28],[-85.22,42.26],[-85.07,42.28],[-84.99,42.27],[-84.92,42.26],[-84.75,42.26],[-84.57,42.29],[-84.38,42.28],[-84.24,42.3],[-84.07,42.3],[-83.92,42.28],[-83.8,42.26],[-83.73,42.24],[-83.63,42.23],...finish]},
  {name:'US-12 E',minutes:300,distance:278,line:[...common,[-87.14,41.58],[-86.98,41.63],[-86.88,41.65],[-86.76,41.74],[-86.62,41.78],[-86.5,41.8],[-86.33,41.8],[-86.24,41.81],[-86.1,41.8],[-85.98,41.79],[-85.86,41.79],[-85.67,41.8],[-85.49,41.8],[-85.4,41.8],[-85.27,41.83],[-85.15,41.85],[-85,41.93],[-84.84,41.98],[-84.67,41.98],[-84.58,42.02],[-84.43,42.04],[-84.29,42.05],[-84.14,42.06],[-84.01,42.07],[-83.89,42.14],[-83.78,42.18],[-83.68,42.21],...finish]},
  {name:'I-80 E · I-75 N',minutes:285,distance:302,line:[...common,[-87.17,41.56],[-87.08,41.57],[-86.92,41.59],[-86.81,41.61],[-86.72,41.63],[-86.64,41.68],[-86.47,41.69],[-86.35,41.73],[-86.08,41.73],[-85.94,41.74],[-85.74,41.74],[-85.56,41.73],[-85.38,41.75],[-85.16,41.74],[-85.06,41.72],[-84.89,41.72],[-84.79,41.68],[-84.61,41.64],[-84.4,41.61],[-84.25,41.6],[-84.14,41.58],[-83.91,41.58],[-83.74,41.56],[-83.64,41.56],[-83.59,41.62],[-83.54,41.66],[-83.51,41.74],[-83.45,41.81],[-83.38,41.88],[-83.34,41.93],[-83.3,42.01],[-83.24,42.07],[-83.22,42.17],[-83.18,42.24],[-83.11,42.3],detroit.p]}
]
export function demoWeather([x,y]:Point,h:number):Weather{
  const blob=(cx:number,cy:number,w:number,t:number)=>Math.exp(-(((x-cx)/w)**2+((y-cy)/t)**2))
  const storm=blob(-85.4+1.05*Math.sin((h-2)/8),41.48+.6*Math.sin(h/5),.72,.39)
  const front=blob(-84.1+.6*Math.sin(h/6),41.57+.33*Math.cos(h/5),.58,.32)
  const north=blob(-86.3+Math.sin(h/6),42.84-.24*Math.cos(h/5),.7,.47)
  return [Math.round(11+35*storm+23*front+22*north+4*Math.cos(x*4+h)),
          Math.round((.64*storm+.26*front)*100)/100,Math.round(130*north)/100]
}
export function demoRoads(trip:Trip):Road[]{
  const reverse=trip.origin.label===detroit.label
  if ((reverse ? trip.destination.label!==chicago.label :
       trip.origin.label!==chicago.label||trip.destination.label!==detroit.label))
    throw Error('The sample trip runs between Chicago and Detroit. Use live mode for other cities.')
  const phase=(new Date(trip.departure).getHours()-8)*.22
  return corridors.map(({name,minutes,distance,line:original})=>{
    const line=reverse?[...original].reverse():original
    const lens=line.slice(1).map(([x,y],i)=>Math.hypot((x-line[i][0])*.745,y-line[i][1]))
    const length=lens.reduce((a,b)=>a+b)
    const stops:Stop[]=[]
    for(let mile=0;;mile=Math.min(distance,mile+trip.spacing)){
      let n=mile/distance*length,i=0
      while(i<lens.length-1&&n>lens[i]) n-=lens[i++]
      const p=line[i].map((v,k)=>v+(line[i+1][k]-v)*n/lens[i]) as Point
      const seconds=Math.round(mile/distance*minutes*60)
      stops.push({mile,seconds,p,weather:demoWeather(p,seconds/3600+phase),
        hours:Array.from({length:49},(_,h)=>demoWeather(p,h+phase))})
      if(mile===distance) break
    }
    return {name:reverse?name.replaceAll(' E',' W').replace(' N',' S'):name,line,stops}
  })
}
