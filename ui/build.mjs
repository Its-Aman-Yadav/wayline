import {build} from 'esbuild'
import {mkdir, readFile, writeFile} from 'node:fs/promises'
const bundle = await build({entryPoints:['src/main.tsx'],bundle:true,minify:true,
  write:false,target:'es2022',legalComments:'inline',define:{'process.env.NODE_ENV':'"production"'}})
const css = await readFile('src/style.css','utf8')
const notices = await Promise.all(['react','react-dom','lucide-react','scheduler'].map(async name=>
  name+'\n'+await readFile('node_modules/'+name+'/LICENSE','utf8')))
await mkdir('dist',{recursive:true})
await writeFile('dist/index.html', `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="color-scheme" content="light"><meta name="theme-color" content="#f5f6fa"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wayline • Weather-aware routing</title>
<style>${css}</style></head><body><div id="root"></div><script>${bundle.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')}</script><!--
${notices.join('\n').replaceAll('--','- -')}
--></body></html>`)
