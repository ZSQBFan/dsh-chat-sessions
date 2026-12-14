// Real Chromium fixture: node tests/browser/fold.mjs, then open the printed URL.
// Serves only synthetic DOM and the current plugin source on loopback.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
  .replace('      dictionaries,\n      inject,', '      foldCluster,\n      cancelClusterMotion,\n      dictionaries,\n      inject,');
const html = `<!doctype html><html data-chat-sessions-flatten><meta charset="utf-8">
<title>Bottom fold browser regression</title>
<style>
body{margin:0;background:#141820;color:#dbe5ef;font:14px system-ui}h1{font-size:16px;margin:16px 20px}button{margin:4px}#viewport{position:absolute;left:20px;top:80px;width:280px;height:400px;overflow:auto;transform:translateZ(0);background:#202833}#list{font:13px system-ui;color:rgb(180,210,230);--dsh-sidebar-row-padding:12px;--dsh-sidebar-label-gap:6px;--dsh-sidebar-paint-inset:3px}.row{height:34px;box-sizing:border-box;display:flex;align-items:center;padding:0 var(--dsh-sidebar-row-padding,0px);gap:var(--dsh-sidebar-label-gap,0px);border-bottom:var(--dsh-sidebar-paint-inset,0px) solid #344354}#filler{order:-1!important;background:linear-gradient(#293442,#1e2734)}#tail{order:110!important}pre{margin:440px 20px 0;white-space:pre-wrap}
</style><h1>Synthetic scroll-clamp fixture · current client.js</h1><button id="run">Run four scroll cases</button><button id="reverse">Run bottom reversals</button><div id="viewport"></div><pre id="result">Ready</pre>
<script>window.__ModuleLoader__={load(entry){window.foldApi=entry.factory(id=>id==='react/jsx-runtime'?{jsx(){},jsxs(){}}:{})}};</script>
<script src="/client.js"></script><script>
const api=window.foldApi; const css=document.createElement('style');css.textContent=api.ungroupedCss();document.head.append(css);
const vp=document.querySelector('#viewport');let list, header, rows;
function setup(name){
 if(list)api.cancelClusterMotion(list);
 vp.innerHTML='<div id="list" data-chat-sessions-container><div id="filler"></div><div class="row" data-chat-sessions-cluster-header data-row-key="chat-sessions:cluster-header">独立对话</div><div data-chat-sessions-group><div class="row" data-row-key="session:1">First conversation</div><div class="row" data-row-key="session:2">Second conversation</div><div class="row" data-row-key="session:3">Third conversation</div></div><div id="tail"></div></div>';
 list=vp.firstElementChild;header=list.querySelector('[data-chat-sessions-cluster-header]');rows=[...list.querySelectorAll('[data-row-key^="session:"]')];
 list.querySelector('#filler').style.height=(name==='top'||name==='middle'?100:600)+'px';
 list.querySelector('#tail').style.height=(name==='top'||name==='middle'?600:0)+'px';
 vp.scrollTop=name==='top'?0:name==='middle'?90:vp.scrollHeight-vp.clientHeight-(name==='partial'?50:0);
 return vp.scrollTop;
}
function pause(time){for(const a of document.getAnimations()){a.pause();a.currentTime=time;}void list.offsetHeight;}
function bounds(el){const r=el.getBoundingClientRect();const css=getComputedStyle(el);return {top:r.top,bottom:r.bottom,opacity:Number(css.opacity),clipPath:css.clipPath};}
function rowStyle(el){const css=getComputedStyle(el);return [css.paddingLeft,css.columnGap,css.borderBottomWidth].join(' ');}
function assert(ok,msg){if(!ok)throw Error(msg);}
function near(a,b){return Math.abs(a-b)<0.2;}
function overlay(){return document.querySelector('[data-chat-sessions-fold-exits]');}
window.runFoldCases=()=>{
 const results=[];
 for(const name of ['top','middle','partial','full','transformed-body']){
  if(name==='transformed-body')document.body.style.transform='translateY(-60px)';
  let scroll=setup(name);
  if(name==='transformed-body'){
   const group=list.querySelector('[data-chat-sessions-group]');
   for(let i=0;i<8;i++){const row=document.createElement('div');row.className='row';row.dataset.rowKey='session:extra'+i;row.textContent='Extra '+i;group.append(row)}
   rows=[...group.querySelectorAll('[data-row-key^="session:"]')];
   vp.scrollTop=vp.scrollHeight-vp.clientHeight;scroll=vp.scrollTop;
  }
  const before=rows.map(bounds);const styles=rows.map(rowStyle);const viewport=vp.getBoundingClientRect();
  if(name==='transformed-body'){
   const title=header.getBoundingClientRect();
   assert(title.top<viewport.top&&title.bottom>viewport.top,'transformed-body: title must start partially clipped at the scroller edge');
  }
  api.foldCluster(list,true,true);pause(0);
  const clamp=scroll-vp.scrollTop;const layer=overlay();
  assert(layer?.children.length===rows.length,name+': exit count');
  const exitStyles=[...layer.children].map(rowStyle);
  assert(exitStyles.every((style,i)=>style===styles[i]),name+': exit styles changed '+JSON.stringify({styles,exitStyles}));
  const rect=layer.getBoundingClientRect();
  assert(near(rect.top,viewport.top)&&near(rect.bottom,viewport.bottom),name+': exit layer does not match the source viewport '+JSON.stringify({top:rect.top,bottom:rect.bottom,expectedTop:viewport.top,expectedBottom:viewport.bottom}));
  const fades=[...layer.children].map(e=>e.getAnimations()[0]);
  assert(fades.every(a=>a.effect.getTiming().duration===100&&a.effect.getTiming().easing==='ease-out'),name+': exit timing');
  pause(50);
  const halfway=[...layer.children].map(bounds);
  assert(halfway.every((r,i)=>near(r.top,before[i].top)&&near(r.bottom,before[i].bottom)&&r.opacity>0&&r.opacity<1&&r.clipPath==='none'),name+': exit moved or clipped '+JSON.stringify({before,halfway}));
  api.cancelClusterMotion(list);
  api.foldCluster(list,false,true);pause(50);
  const entering=rows.map(bounds);
  assert(rows.every(e=>e.getAnimations()[0]?.effect.getTiming().duration===100),name+': entry timing');
  assert(entering.every(r=>r.bottom-r.top===34&&r.opacity>0&&r.opacity<1&&r.clipPath==='none'),name+': entry clipped '+JSON.stringify(entering));
  api.cancelClusterMotion(list);
  if(name==='transformed-body')document.body.style.transform='';
  results.push({name,clamp,fade:Number(halfway[0].opacity.toFixed(3)),enter:Number(entering[0].opacity.toFixed(3))});
 }
 document.querySelector('#result').textContent=JSON.stringify(results,null,2);return results;
};
window.runBottomReversals=()=>{
 const results=[];
 for(const name of ['partial','full']){
  setup(name);api.foldCluster(list,true,true);pause(50);
  const before=bounds(overlay().firstElementChild);
  const oldHeader=header.getBoundingClientRect().top;
  api.foldCluster(list,false,true);pause(0);
  const after=bounds(rows[0]);const newHeader=header.getBoundingClientRect().top;
  assert(near(before.opacity,after.opacity)&&near(before.top,after.top)&&near(before.bottom,after.bottom),name+': entering pose jumped '+JSON.stringify({before,after}));
  assert(near(oldHeader,newHeader),name+': header discontinuity');
  assert(!overlay(),name+': stale exit layer');
  pause(50);
  const entering=bounds(rows[0]);
  api.foldCluster(list,true,true);pause(0);
  const reversed=bounds(overlay().firstElementChild);
  assert(near(entering.opacity,reversed.opacity)&&near(entering.top,reversed.top),name+': re-collapse discontinuity');
  api.cancelClusterMotion(list);
  assert(!overlay()&&document.getAnimations().length===0,name+': cleanup');
  results.push({name,exitOpacity:before.opacity,enterOpacity:after.opacity,reversedOpacity:reversed.opacity});
 }
 document.querySelector('#result').textContent=JSON.stringify(results,null,2);return results;
};
document.querySelector('#run').onclick=window.runFoldCases;document.querySelector('#reverse').onclick=window.runBottomReversals;
</script></html>`;
const server = createServer((req, res) => {
  if (req.url === '/client.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(source); }
  else if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); }
  else { res.writeHead(404); res.end(); }
});
server.listen(0, '127.0.0.1', () => console.log(`Browser fixture: http://127.0.0.1:${server.address().port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
