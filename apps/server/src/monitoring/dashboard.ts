// The dashboard shell is public. The snapshot requires a bearer token on every request.
export const dashboard = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Production health · Tic Tac Toe</title>
<style>
*{box-sizing:border-box}body{font:16px/1.5 system-ui;color:#183e35;background:#f8f8f2;margin:0 auto;padding:clamp(16px,4vw,52px);max-width:1100px}
h1{margin:0;font-size:clamp(26px,5vw,42px);letter-spacing:-.04em}h2{font-size:18px;margin:0 0 10px}
p{color:#4c645b}form,.actions{display:flex;align-items:center;flex-wrap:wrap;gap:10px}
button,input{font:inherit;padding:10px;border:1px solid #b8c8bf;border-radius:8px;max-width:100%}button{cursor:pointer;background:#225646;color:white;padding-inline:18px}
section{background:white;border:1px solid #d8dfd7;border-radius:16px;padding:20px;overflow:auto}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:15px;margin:20px 0}
table{width:100%;text-align:left;border-collapse:collapse;font-variant-numeric:tabular-nums;font-size:14px}
td,th{padding:8px 2px;border-bottom:1px solid #edf1e9}td:last-child,th:last-child{text-align:right}
[hidden]{display:none}#status{font-weight:650}
details{padding:16px 20px;border:1px solid #d8dfd7;background:white;border-radius:16px;margin-top:15px}summary{font-weight:650;cursor:pointer}td:only-child{text-align:left;color:#4c645b}
@media(min-width:760px){.actions{float:right;margin-top:-42px}#release{padding-right:185px}}
#lock{background:white;color:#225646}#recovery{border-left:4px solid #628c78;padding:12px 16px;background:#e5f0e8}#recovery.warn{background:#ffeddc;border-color:#ae421c;color:#813516}
</style></head><body>
Tic Tac Toe<h1>Production health</h1>
<p>Current server process · Refresh manually while investigating a problem.</p>
<form id="auth"><label for="key">Monitoring token</label><input id="key" type="password" required autocomplete="off"><button>Open dashboard</button></form>
<p role="status" id="status"></p>
<div id="report" hidden><div class="actions"><button id="refresh">Refresh</button><button id="lock">Lock</button></div>
<p id="release"></p>
<p id="recovery" role="alert"></p>
<div class="grid"><section><h2>Service</h2><table id="service"></table></section>
<section><h2>Gameplay reliability</h2><table id="game"></table></section>
<section><h2>Browser latency · p95</h2><table id="latency"></table><p>Up to 512 recent timings per action.</p></section></div>
<section><h2>Latest incidents</h2><table id="incidents"></table></section>
<details><summary>All diagnostic counts</summary><table id="counts"></table></details></div>
<script>
const el=id=>document.getElementById(id)
let key=''
function rows(id,values){
 const table=el(id)
 table.replaceChildren()
 for(const fields of values){
 const row=table.insertRow()
 for(const field of fields) row.insertCell().textContent=String(field)
 }
}
function lock(){key='';el('key').value='';el('report').hidden=true;el('auth').hidden=false;el('status').textContent='';document.querySelectorAll('table').forEach(t=>t.replaceChildren());el('release').textContent=''}
el('lock').onclick=lock
window.addEventListener('pagehide',lock)
async function load(){
 const current=key
 try{
 const response=await fetch('/metrics',{headers:{Authorization:'Bearer '+current},cache:'no-store'})
 if(!response.ok)throw Error()
 const data=await response.json()
 if(!key||key!==current)return
 el('auth').hidden=true
 el('report').hidden=false
 el('status').textContent='Updated '+new Date().toLocaleTimeString()
 el('release').textContent='v'+data.version.version+' · '+data.version.commit.slice(0,7)+' · Started '+new Date(data.startedAt).toLocaleString()
 const c=data.counts
 const {attempts,failed,alert}=data.recovery
 el('recovery').className=alert?'warn':''
 el('recovery').textContent=(alert?'Elevated failure rate · ':'')+'Seat recovery · Last 15 minutes · '+(attempts? (attempts-failed)+' of '+attempts+' attempts succeeded':'No eligible reports')
 rows('service',[['Open rooms',data.active.rooms],['Waiting rooms',data.active.waiting],['Paused rooms',data.active.paused],['Process memory (MiB)',data.active.residentMiB],['Capacity rejections',c.capacity_rejected||0],['Limited actions',c.rate_limited||0],['Product events dropped',data.active.product.dropped],['Product export failures',data.active.product.failed],['Connections',data.active.sockets],['PostHog',data.exporting?'Enabled':'Off'],['Export failures',data.exportFailures]])
 rows('game',[['Moves accepted',c.move_ok||0],['Rematches accepted',c.rematch_ok||0],['Acknowledgement timeouts',c.action_timeout||0],['Suspected stalls',c.suspected_game_stall||0],['Restored seats',c.resume_ok||0],['Failed syncs',c.sync_failed||0],['Recovered syncs',c.sync_recovered||0]])
 const labels={initial_connect:'Initial connection',create_ack:'Create room',join_ack:'Join room',move_ack:'Move',rematch_ack:'Rematch',restore_ok:'Restore seat',reconnect:'Reconnect',seat_busy:'Seat in use'}
 const latency=Object.entries(data.p95).map(([k,v])=>[labels[k]||k.replaceAll('_',' '),v+' ms'])
 rows('latency',latency.length?latency:[['No timings yet']])
 rows('counts',Object.keys(c).length?Object.entries(c).sort():[['No reports yet']])
 rows('incidents',data.recent.length?data.recent.map(e=>[new Date(e.at).toLocaleTimeString(),e.kind,e.action||'—',e.round||'—',e.device||'—',e.browser||'—']):[['No incidents reported']])
 if(data.recent.length){
 const header=el('incidents').createTHead().insertRow()
 for(const text of ['Time','Incident','Action','Round','Device','Browser']){
 const th=document.createElement('th');th.textContent=text;header.append(th)
 }
 }
 }catch{if(current===key){lock();el('status').textContent='Could not load metrics. Check access and service availability.'}}
}
el('refresh').onclick=load
el('auth').onsubmit=e=>{e.preventDefault();key=el('key').value;el('key').value='';load()}
</script></body></html>`
