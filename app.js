/* VCM Ride Book: reads the rides from the club's Google Sheet, saves a copy on the phone,
   and falls back to that copy (or the built-in rides.json) when there is no signal. */
const CFG = window.VCM_CONFIG || {};
const PALAIS = "Palais Theatre, Lower Esplanade, St Kilda VIC";
const SHEET_EDIT_URL = `https://docs.google.com/spreadsheets/d/${CFG.sheetId}/edit`;
const VESPA = [
  "Sealed roads only. Routes with unsealed sections were changed, and no route uses a freeway.",
  "Built for 125 cc and larger. Some roads have 80 to 100 km/h limits, so these rides are not suitable for 50 cc scooters.",
  "Fuel is planned no more than about 100 km apart. If your range is under 150 km, top up at every fuel stop.",
  "Most modern Vespas need 95 RON premium unleaded. Not every country servo sells it, so check a fuel app the night before.",
  "Two-stroke classics: if you premix, carry enough two-stroke oil and a measuring bottle for the day.",
  "Google Maps shows every stop in order but may suggest a freeway between stops. Follow the leader and the schedule. Don't turn on Avoid highways, because it can send you onto gravel."
];
const CHECK = ["Full tank before the Palais","95 RON checked on a fuel app","Two-stroke oil (classics)","Tyres and lights checked","Wet-weather gear","Phone charged, route opened"];
const CACHE_KEY = "vcm-rides-cache-v1";
const SCOOTER = `<svg class="scooter" viewBox="0 0 240 150" aria-hidden="true">
  <path class="trim" d="M164 42 l6 -1 l27 78 l-6 2 z"/>
  <path class="paint" d="M22 112 C20 82 46 64 84 64 C108 64 121 74 117 92 L111 112 Z"/>
  <path class="trim" d="M30 100 C40 82 60 74 86 74 L104 74 C100 78 92 80 84 80 C62 80 44 88 34 104 Z" opacity=".55"/>
  <rect class="paint" x="100" y="103" width="60" height="11" rx="4"/>
  <path class="paint" d="M146 114 L157 114 C168 90 172 62 170 38 L160 38 C159 64 154 90 146 108 Z"/>
  <path class="paint" d="M168 112 C168 95 179 87 192 87 C205 87 214 96 214 110 L207 110 C207 100 200 94 192 94 C183 94 175 101 175 112 Z"/>
  <path class="seat" d="M54 64 C54 54 63 49 78 49 L108 49 C117 49 120 57 113 62 Z"/>
  <rect class="paint" x="150" y="28" width="34" height="13" rx="6.5"/>
  <rect class="dark" x="136" y="30" width="18" height="6" rx="3"/>
  <circle class="lamp" cx="185" cy="34" r="7.5"/>
  <circle class="tyre" cx="62" cy="120" r="22"/><circle class="wall" cx="62" cy="120" r="14"/><circle class="trim" cx="62" cy="120" r="7"/>
  <circle class="tyre" cx="192" cy="121" r="20"/><circle class="wall" cx="192" cy="121" r="12.5"/><circle class="trim" cx="192" cy="121" r="6"/>
</svg>`;
const appUrl = () => location.origin + location.pathname.replace(/index\.html$/,"");

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const store = {
  get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch(e){ return null; } },
  set(k,v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} }
};

/* ---------- time helpers ---------- */
function toHHMM(v){
  const m = /^\s*(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(am|pm)?\s*$/i.exec(String(v||""));
  if (!m) return "";
  let h = +m[1]; const ap = (m[3]||"").toLowerCase();
  if (ap==="pm" && h<12) h+=12; if (ap==="am" && h===12) h=0;
  return `${String(h).padStart(2,"0")}:${m[2]}`;
}
const toMin = s => { const m = /^(\d{1,2}):(\d{2})/.exec(s||""); return m ? +m[1]*60 + +m[2] : null; };
const fmt = m => { if (m==null) return ""; m=((m%1440)+1440)%1440; const h=Math.floor(m/60), p=h>=12?"pm":"am"; return `${((h+11)%12)+1}:${String(m%60).padStart(2,"0")} ${p}`; };
const fmtT = s => fmt(toMin(s));
const dur = m => !m ? "" : m>=60 ? `${Math.floor(m/60)} hr${m%60?` ${m%60} min`:""}` : `${m} min`;
function toISODate(v){
  v = String(v||"").trim(); if (!v) return "";
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v); if (m) return `${m[1]}-${m[2].padStart(2,"0")}-${m[3].padStart(2,"0")}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(v); if (m) { const y = m[3].length===2 ? "20"+m[3] : m[3]; return `${y}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`; }
  const d = new Date(v); return isNaN(d) ? "" : d.toISOString().slice(0,10);
}
const fmtDate = iso => iso ? new Date(iso+"T12:00:00").toLocaleDateString("en-AU",{weekday:"short",day:"numeric",month:"short",year:"numeric"}) : "";
const meetPlaceOf = r => r.meetPlace || "Palais Theatre forecourt, Lower Esplanade, St Kilda";
const meetMinOf = r => r.meetTime ? toMin(r.meetTime) : (toMin(r.start)!=null ? toMin(r.start)-15 : null);
const when = ts => new Date(ts).toLocaleString("en-AU",{day:"numeric",month:"short",hour:"numeric",minute:"2-digit"});

/* ---------- reading the Google Sheet ---------- */
function parseCSV(text){
  const rows=[]; let row=[], f="", q=false;
  for (let i=0;i<text.length;i++){
    const c=text[i];
    if (q){ if (c==='"'){ if (text[i+1]==='"'){ f+='"'; i++; } else q=false; } else f+=c; }
    else if (c==='"') q=true;
    else if (c===','){ row.push(f); f=""; }
    else if (c==='\n'||c==='\r'){ if (c==='\r'&&text[i+1]==='\n') i++; row.push(f); rows.push(row); row=[]; f=""; }
    else f+=c;
  }
  if (f!==""||row.length){ row.push(f); rows.push(row); }
  return rows;
}
async function fetchTab(tab){
  const url = `https://docs.google.com/spreadsheets/d/${CFG.sheetId}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent(tab)}&_=${Date.now()}`;
  const ctl = new AbortController(); const t = setTimeout(()=>ctl.abort(), 10000);
  try {
    const res = await fetch(url, {cache:"no-store", signal:ctl.signal});
    if (!res.ok) throw new Error("sheet " + res.status);
    const text = await res.text();
    if (/^\s*</.test(text)) throw new Error("sheet not shared"); // a sign-in page, not CSV
    const rows = parseCSV(text).filter(r => r.some(c => c.trim()!==""));
    const head = (rows.shift()||[]).map(h => h.trim().toLowerCase());
    return rows.map(r => { const o={}; head.forEach((h,i)=>o[h]=(r[i]??"").trim()); return o; });
  } finally { clearTimeout(t); }
}
const pick = (o, start) => { for (const k in o) if (k.startsWith(start)) return o[k]; return ""; };
const yes = v => /^(true|yes|y|1|x|✓|✔)$/i.test(String(v).trim());
const num = v => { const n = parseFloat(String(v).replace(/[^\d.\-]/g,"")); return isFinite(n) ? n : 0; };

function buildRides(rideRows, stopRows){
  const stopsBy = {};
  for (const s of stopRows){
    const code = pick(s,"ride code").toUpperCase(), place = pick(s,"place");
    if (!code || !place) continue;
    (stopsBy[code] ||= []).push({
      n: num(pick(s,"stop no")), time: toHHMM(pick(s,"arrive")), place,
      km: Math.round(num(pick(s,"km"))), stopMin: Math.round(num(pick(s,"stop length"))),
      what: pick(s,"what happens"), route: pick(s,"route"),
      fuel: yes(pick(s,"fuel")), lunch: yes(pick(s,"lunch"))
    });
  }
  const rides = [];
  for (const r of rideRows){
    const code = pick(r,"code").toUpperCase(), name = pick(r,"ride name");
    if (!code || !name) continue;
    const show = pick(r,"show in app"); if (show && !yes(show)) continue;
    const t = pick(r,"type"); const kind = /^l/i.test(t) ? "Long" : /^e/i.test(t) ? "Event" : "Short";
    rides.push({
      id: code.toLowerCase().replace(/[^a-z0-9-]/g,""), code, name, kind,
      start: toHHMM(pick(r,"kickstands")) || (kind==="Long" ? "08:30" : "09:00"),
      desc: pick(r,"event description"), lunch: pick(r,"lunch details"),
      roads: pick(r,"road surface"), hwy: pick(r,"faster roads"),
      notes: pick(r,"ride leader notes").split(/\r?\n/).map(s=>s.trim()).filter(Boolean),
      mapsUrl: pick(r,"google maps link"), docUrl: pick(r,"google doc"),
      meetPlace: pick(r,"meeting point"), meetTime: toHHMM(pick(r,"meet time")),
      date: toISODate(pick(r,"date")), eventUrl: pick(r,"event page"),
      stops: (stopsBy[code]||[]).sort((a,b)=> (a.n-b.n) || (a.km-b.km))
    });
  }
  return rides;
}

/* ---------- state ---------- */
let RIDES = [], SOURCE = {kind:"loading"}, filter = "all", installEvt = null;
try { filter = localStorage.getItem("vcm-filter") || "all"; } catch(e){}

let PHOTOS = {};
async function loadPhotos(){ try { PHOTOS = await (await fetch("photos/photos.json")).json(); } catch(e) { PHOTOS = {}; } }
const photoOf = r => PHOTOS[String(r.code||"").toUpperCase()] || null;
async function load(){
  const cached = store.get(CACHE_KEY);
  if (cached && cached.rides && cached.rides.length) { RIDES = cached.rides; SOURCE = {kind:"cache", at:cached.at}; route(true); }
  try {
    const [rideRows, stopRows] = await Promise.all([fetchTab(CFG.ridesTab||"Rides"), fetchTab(CFG.stopsTab||"Stops")]);
    const rides = buildRides(rideRows, stopRows);
    if (!rides.length) throw new Error("no rides in sheet");
    RIDES = rides; SOURCE = {kind:"live", at:Date.now()};
    store.set(CACHE_KEY, {at:SOURCE.at, rides});
  } catch(err) {
    console.warn("Ride sheet not reached:", err);
    if (!(cached && cached.rides && cached.rides.length)) {
      try { RIDES = await (await fetch("rides.json")).json(); SOURCE = {kind:"builtin"}; }
      catch(e) { RIDES = []; SOURCE = {kind:"none"}; }
    } else SOURCE = {kind:"cache", at:cached.at, failed:true};
  }
  route(true);
}

/* ---------- derived facts ---------- */
function facts(r){
  const stops = (r.stops||[]).slice();
  const last = stops[stops.length-1] || {};
  const km = last.km || 0;
  const fuels = []; let prev = 0;
  for (const s of stops) if (s.fuel && s !== last) { fuels.push({place:s.place, km:s.km, gap:s.km-prev}); prev = s.km; }
  const lunch = stops.find(s=>s.lunch);
  const start = toMin(r.start);
  const gaps = fuels.map(f=>f.gap).concat(stops.length?[km-prev]:[]);
  return { stops, km, finish: last.time ? fmtT(last.time) : "", fuels, tail: km - prev, lunch, gaps,
    longest: gaps.length ? Math.max(...gaps) : 0, meet: fmt(meetMinOf(r)), startTxt: fmtT(r.start) };
}
const ORDER = {Event:0, Short:1, Long:2};
function parseLinks(v){
  return String(v||"").split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(x=>{
    const m = /^(.*?)\s*\|\s*(https?:\/\/\S+)$/.exec(x); return m ? {label:m[1], url:m[2]} : {label:"", url:x};
  }).filter(l=>/^https?:\/\//.test(l.url));
}
function sortRides(list){
  return list.slice().sort((a,b)=> ((ORDER[a.kind]??9)-(ORDER[b.kind]??9)) || String(a.date||"").localeCompare(String(b.date||"")) || String(a.code).localeCompare(String(b.code),undefined,{numeric:true}));
}
function mapsFromStops(stops, kind, origin){
  const places = stops.map(s=>s.place.replace(/\s*\((finish|start)\)\s*$/i,"").trim()).filter(Boolean);
  if (!places.length) return "";
  const vic = p => /\bVIC$/i.test(p) ? p : p + " VIC";
  const lastP = places[places.length-1]; const dest = /palais/i.test(lastP) ? PALAIS : vic(lastP);
  const way = places.slice(0,-1).slice(0,9).map(vic);
  const q = new URLSearchParams({api:"1", origin:origin ? vic(origin) : PALAIS, destination:dest, travelmode:"driving"});
  if (way.length) q.set("waypoints", way.join("|"));
  return "https://www.google.com/maps/dir/?"+q.toString().replace(/\+/g,"%20");
}

/* ---------- pieces ---------- */
function statusLine(){
  if (SOURCE.kind==="live") return `<p class="status"><i></i>Up to date with the club ride sheet (${when(SOURCE.at)}).</p>`;
  if (SOURCE.kind==="cache") return `<p class="status warn"><i></i>${SOURCE.failed?"No connection to the ride sheet. ":"Checking for updates… "}Showing rides saved on this phone ${when(SOURCE.at)}. <button type="button" id="retry">Try again</button></p>`;
  if (SOURCE.kind==="builtin") return `<p class="status warn"><i></i>Couldn't reach the club ride sheet, so this is the built-in ride list. It may be out of date. <button type="button" id="retry">Try again</button></p>`;
  if (SOURCE.kind==="none") return `<p class="status warn"><i></i>Couldn't load the rides. Check your connection. <button type="button" id="retry">Try again</button></p>`;
  return "";
}
function bindStatus(){ const b = $("#retry"); if (b) b.onclick = () => { SOURCE = {...SOURCE, failed:false}; load(); }; }

/* ---------- home ---------- */
function home(){
  document.title = "VCM Ride Book";
  const groups = [["Event","Club events","One-off club rides on a set date"],["Short","Short rides","About 5 hours, finishing out of town"],["Long","Long rides","About 7 hours, back to the Palais"]];
  let h = `<header class="mast"><div class="badge" aria-hidden="true">VCM</div><div class="mast-text"><h1>Ride Book</h1><p><span>Vespa Club of Melbourne</span><span>Rides ${esc(CFG.season||"")}</span></p></div>${SCOOTER}</header>
  <p class="intro">Sealed-road rides from the Palais Theatre, St Kilda, planned around Vespa pace and fuel range. Tap a ride for the schedule, fuel stops and the route in Google Maps.</p>
  ${statusLine()}
  <div class="toolbar"><div class="seg" role="group" aria-label="Filter rides">${["all",...(RIDES.some(r=>r.kind==="Event")?["Event"]:[]),"Short","Long"].map(k=>`<button id="f-${k}" aria-pressed="${filter===k}" data-f="${k}">${k==="all"?"All":k==="Event"?"Events":k}</button>`).join("")}</div>
  <div class="actions-row"><button class="btn primary small install${installEvt?" show":""}" id="install" type="button">Install app</button><a class="btn ghost small" href="#share">Share app</a><a class="btn ghost small" href="#help">Help</a></div></div>`;
  if (SOURCE.kind==="loading") h += `<p class="empty">Loading rides…</p>`;
  else if (!RIDES.length) h += `<div class="empty"><p><b>No rides to show.</b></p><p>Check your connection, or ask a ride coordinator to check the ride sheet.</p></div>`;
  for (const [k,title,sub] of groups){
    if (filter!=="all" && filter!==k) continue;
    const today = new Date().toLocaleDateString("en-CA");
    const list = sortRides(RIDES).filter(r=>r.kind===k && !(r.date && r.date < today));
    if (!list.length) continue;
    h += `<div class="group"><h2>${title}</h2><span class="label">${sub}</span></div><div class="list">`;
    for (const r of list){
      const f = facts(r);
      const fs = f.fuels.length ? f.fuels.map(x=>x.place.split(/[,(]/)[0].trim()).join(", ") : "No stop needed";
      h += `<a class="card ${r.kind==="Long"?"long":r.kind==="Event"?"event":""}" href="#${esc(r.id)}"><div class="code">${esc(r.code)}</div><div><h3>${esc(r.name)}</h3>
      <div class="meta">${r.date?`<span><b>${esc(fmtDate(r.date))}</b></span>`:""}<span class="mono">${f.km} km</span><span>${f.startTxt} – ${f.finish}</span>${f.lunch?`<span>Lunch: ${esc(f.lunch.place.split(/[,(]/)[0].trim())}</span>`:""}<span>Fuel: ${esc(fs)}</span></div></div>${photoOf(r)?`<img class="thumb" src="photos/thumbs/${esc(photoOf(r).file)}" alt="" loading="lazy" width="72" height="72">`:`<div class="chev" aria-hidden="true">›</div>`}</a>`;
    }
    h += `</div>`;
  }
  h += `<p class="foot">Times are estimates for a relaxed group pace. The ride leader confirms the route and lunch bookings the week before each ride.</p>`;
  $("#app").innerHTML = h;
  document.querySelectorAll("[data-f]").forEach(b=>b.onclick=()=>{filter=b.dataset.f;try{localStorage.setItem("vcm-filter",filter)}catch(e){};home();});
  const ib = $("#install"); if (ib) ib.onclick = async () => { if (!installEvt) return; installEvt.prompt(); try { await installEvt.userChoice; } catch(e){} installEvt = null; ib.classList.remove("show"); };
  bindStatus();
}

/* ---------- fuel strip ---------- */
function strip(r, f){
  if (!f.km) return `<p class="empty">This ride has no stop distances yet.</p>`;
  const pct = km => (km/f.km*100).toFixed(2)+"%";
  let prev = 0, segs = "", mks = "";
  f.fuels.forEach((p,i)=>{ segs += `<div class="seg-gap" style="left:${pct(prev)};width:calc(${pct(p.km-prev)} - 4px);opacity:${i%2?0.6:1}"></div>`; prev=p.km; });
  segs += `<div class="seg-gap" style="left:${pct(prev)};width:${pct(f.km-prev)};opacity:${f.fuels.length%2?0.6:1}"></div>`;
  const mark = (km,cls,lab,top) => `<div class="mk ${cls}" style="left:${pct(km)}">${top?`<em>${esc(top)}</em>`:""}<i></i><span>${lab}</span></div>`;
  mks += mark(0,"end","0",r.meetPlace?"Start":"Palais");
  f.fuels.forEach(p=>mks += mark(p.km,"fuel",p.km,p.place.split(/[,(]/)[0].trim()));
  if (f.lunch && f.lunch.km < f.km && !f.fuels.some(p=>Math.abs(p.km-f.lunch.km)<12)) mks += mark(f.lunch.km,"lunch",f.lunch.km,"Lunch");
  mks += mark(f.km,"end",f.km,/palais/i.test((f.stops[f.stops.length-1]||{}).place||"")?"Palais":"Finish");
  let list = f.fuels.map(x=>`<li><span>Fill at <b>${esc(x.place)}</b></span><span class="mono">km ${x.km} · ${x.gap} km since last fill</span></li>`).join("");
  list += `<li><span>${/palais/i.test((f.stops[f.stops.length-1]||{}).place||"")?"Back at the Palais":"Finish"}</span><span class="mono">${f.tail} km since last fill</span></li>`;
  return `<div class="strip"><div class="label">Distance between fills · longest ${f.longest} km${f.longest>100?" · over the 100 km guide":""}</div>
    <div class="track" aria-hidden="true"><div class="bar"></div>${segs}${mks}</div>
    <div class="legend"><span><b style="background:var(--fuel)"></b>Fuel stop</span><span><b style="background:var(--red)"></b>Lunch</span><span><b style="background:var(--acqua)"></b>One tank stint</span></div>
    <ul class="fuel-list">${list}</ul></div>`;
}

/* ---------- ride view ---------- */
function ride(id){
  const list = sortRides(RIDES);
  const i = list.findIndex(r=>r.id===id);
  if (i<0) { if (SOURCE.kind!=="loading") $("#app").innerHTML = `<div class="top"><a class="back" href="#">‹ All rides</a></div><div class="hero"><h1>Ride not found</h1><p>This ride may have been renamed or removed from the ride book.</p></div>`; return; }
  const r = list[i], prev = list[(i+list.length-1)%list.length], next = list[(i+1)%list.length];
  const f = facts(r);
  const LINKS = parseLinks(r.mapsUrl);
  if (!LINKS.length) LINKS.push({label:"", url:mapsFromStops(f.stops, r.kind, r.meetPlace)});
  const url = LINKS[0].url;
  const linkLabel = l => l.label || (/plotaroute\.com/i.test(l.url) ? "Club route map (plotaroute)" : "Open route in Google Maps");
  const hasPlot = LINKS.some(l=>/plotaroute\.com/i.test(l.url));
  document.title = `${r.code} ${r.name} · VCM Ride Book`;
  const tl = [{time:fmt(meetMinOf(r)),place:"Meet: "+meetPlaceOf(r),km:0,what:"Arrive with a full tank. Briefing and sign-on",stopMin:Math.max(0,(toMin(r.start)??0)-(meetMinOf(r)??0)),pre:true},
              {time:f.startTxt,place:"Kickstands up",km:0,what:"Depart",pre:true}]
    .concat(f.stops).map(s=>{
    const time = s.pre ? s.time : fmtT(s.time);
    return `<li class="${s.lunch?"lunch":""} ${s.fuel?"fuel":""}"><time>${esc(time).replace(" ","&nbsp;")}</time><div class="dot"></div><div>
      <h3>${esc(s.place)}</h3>${s.what?`<p class="what">${esc(s.what)}${/[.!?]$/.test(s.what)?"":"."}</p>`:""}${s.route?`<p class="route">Route: ${esc(s.route)}</p>`:""}
      <div class="tags"><span class="tag mono">km ${s.km||0}</span>${s.stopMin?`<span class="tag">${dur(s.stopMin)} stop</span>`:""}${s.fuel?`<span class="tag f">Fuel</span>`:""}${s.lunch?`<span class="tag l">Lunch</span>`:""}</div></div></li>`;
  }).join("");
  const checks = store.get("vcm-check-"+r.id) || {};
  $("#app").innerHTML = `
  <div class="top"><a class="back" href="#">‹ All rides</a><div class="navbtns"><a href="#${esc(prev.id)}" aria-label="Previous ride">‹ ${esc(prev.code)}</a><a href="#${esc(next.id)}" aria-label="Next ride">${esc(next.code)} ›</a></div></div>
  ${photoOf(r)?`<figure class="photo${photoOf(r).small?" small":""}"><img src="photos/${esc(photoOf(r).file)}" alt="${esc(photoOf(r).alt||"")}" width="1200" height="600"><figcaption>${esc(photoOf(r).alt||"")}${photoOf(r).alt?". ":""}Photo: <a href="${esc(photoOf(r).page)}" target="_blank" rel="noopener">${esc(photoOf(r).artist||"Wikimedia Commons")}</a>, ${esc(photoOf(r).license)}, cropped</figcaption></figure>`:""}
  <div class="hero"><div class="kind"><span class="pill">${r.kind==="Event"?"Club event":esc(r.kind)+" ride"}</span>${r.date?`<span class="label">${esc(fmtDate(r.date))}</span>`:""}<span class="label">${esc(r.code)}</span></div>
    <h1>${esc(r.name)}</h1><p>${esc(r.desc)}</p></div>
  ${f.longest>100?`<p class="warnbox">One stretch of this ride is ${f.longest} km without a planned fuel stop. Small-tank and classic Vespas should top up wherever they can.</p>`:""}
  <div class="stats">
    <div><span class="label">Meet</span><b>${f.meet}</b></div>
    <div><span class="label">Kickstands up</span><b>${f.startTxt}</b></div>
    <div><span class="label">Finish</span><b>${f.finish}</b></div>
    <div><span class="label">Distance</span><b>${f.km} km</b></div>
  </div>
  <div class="actions"><a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener">${esc(linkLabel(LINKS[0]))}</a>
    <button class="btn ghost" id="qr-toggle" type="button" aria-expanded="false">QR</button></div>
  ${LINKS.length>1?`<div class="more-links">${LINKS.slice(1).map(l=>`<a class="btn ghost" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(linkLabel(l))}</a>`).join("")}</div>`:""}
  <p class="hint">Meet at ${esc(meetPlaceOf(r))}.</p>${hasPlot?`<p class="hint">This is the club's official route map on plotaroute.com. On the map page you can follow the route with the Visorando app, or download it as a GPX file for a sat nav.</p>`:""}${r.eventUrl?`<p class="hint"><a class="linkbtn" href="${esc(r.eventUrl)}" target="_blank" rel="noopener">Event page on the club website</a> (sign up and latest changes)</p>`:""}
  <div class="qr" id="qr" hidden><div class="code-box" id="qr-code"></div><p>Hold this up at the briefing so riders can scan the route with their phone camera.${LINKS.length>1?` This code opens: ${esc(linkLabel(LINKS[0]))}.`:""}</p></div>
  <section><h2>Schedule</h2><ol class="tl">${tl}</ol></section>
  <section><h2>Fuel plan</h2>${strip(r,f)}</section>
  ${r.lunch?`<section><h2>Lunch</h2><div class="panel"><p>${esc(r.lunch)}</p></div></section>`:""}
  <section><h2>Roads</h2><div class="panel"><dl class="info"><dt>Surface</dt><dd>${esc(r.roads||"Sealed roads, no freeways.")}</dd>${r.hwy?`<dt>Faster roads</dt><dd>${esc(r.hwy)}</dd>`:""}</dl></div></section>
  <section><h2>Before you ride</h2><div class="panel"><ul class="check">${CHECK.map((c,j)=>`<li><label><input type="checkbox" id="ck-${esc(r.id)}-${j}" data-j="${j}" ${checks[j]?"checked":""}><span>${c}</span></label></li>`).join("")}</ul></div></section>
  <section><h2>Vespa notes</h2><div class="panel"><ul class="notes">${VESPA.map(v=>`<li>${esc(v)}</li>`).join("")}</ul></div></section>
  <section><h2>Ride leader notes</h2><div class="panel"><ul class="notes">${(r.notes||[]).map(v=>`<li>${esc(v)}</li>`).join("")}<li>Preview the route in Google Maps the week before, check for roadworks and confirm lunch numbers.</li></ul></div></section>
  ${r.docUrl?`<section><h2>Ride sheet</h2><div class="panel copy-row"><a class="btn ghost" href="${esc(r.docUrl)}" target="_blank" rel="noopener">Open the printable ride sheet</a></div></section>`:""}
  <p class="foot">Times are estimates for a relaxed group pace: about 35 to 40 km/h in the suburbs and 50 to 60 km/h in the country.</p>`;
  const tog = $("#qr-toggle"), box = $("#qr");
  tog.onclick = () => {
    box.hidden = !box.hidden; tog.setAttribute("aria-expanded", String(!box.hidden));
    const el = $("#qr-code");
    if (!box.hidden && !el.hasChildNodes()) {
      try { const qr = qrcode(0,"L"); qr.addData(url); qr.make(); el.innerHTML = qr.createSvgTag({cellSize:4, margin:2, scalable:true}); if (url.length > 250) box.classList.add("big"); }
      catch(e){ el.classList.add("err"); el.textContent = "QR code unavailable. Use the Google Maps button instead."; }
    }
  };
  document.querySelectorAll(".check input").forEach(cb=>cb.onchange=()=>{ checks[cb.dataset.j]=cb.checked; store.set("vcm-check-"+r.id, checks); });
}

/* ---------- share ---------- */
function share(){
  document.title = "Share · VCM Ride Book";
  const url = appUrl();
  let svg = "";
  try { const qr = qrcode(0,"M"); qr.addData(url); qr.make(); svg = qr.createSvgTag({cellSize:6, margin:0, scalable:true}); } catch(e) {}
  $("#app").innerHTML = `
  <div class="top"><a class="back" href="#">‹ All rides</a></div>
  <div class="hero"><h1>Share the Ride Book</h1><p>Let another member scan this code with their phone camera, or send them the link.</p></div>
  <div class="share-card">
    ${svg ? `<div class="share-qr" role="img" aria-label="QR code for the Ride Book link">${svg}</div>` : `<p class="share-note">The QR code needs a connection the first time. Send the link instead.</p>`}
    <div class="share-url" id="share-url">${esc(url)}</div>
    <div class="share-btns">
      ${navigator.share ? `<button class="btn primary" id="share-native" type="button">Share link</button>` : ""}
      <button class="btn ghost" id="share-copy" type="button">Copy link</button>
    </div>
    <p class="copied" id="copied" role="status"></p>
    <p class="share-note">Once it's open, tap <b>Help</b> in the app to see how to add it to the home screen.</p>
  </div>
  <p class="foot"><a class="linkbtn" href="#">Back to all rides</a></p>`;
  const msg = $("#copied");
  const sn = $("#share-native");
  if (sn) sn.onclick = async () => { try { await navigator.share({title:"VCM Ride Book", text:"Vespa Club of Melbourne rides: schedules, fuel stops and routes.", url}); } catch(e) {} };
  $("#share-copy").onclick = async () => {
    try { await navigator.clipboard.writeText(url); msg.textContent = "Link copied."; }
    catch(e) { const r = document.createRange(); r.selectNodeContents($("#share-url")); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); msg.textContent = "Link selected. Copy it from the menu."; }
  };
}

/* ---------- help ---------- */
function help(){
  document.title = "Help · VCM Ride Book";
  $("#app").innerHTML = `
  <div class="top"><a class="back" href="#">‹ All rides</a></div>
  <div class="hero help"><h1>Using the Ride Book</h1><p>Every member can use the Ride Book from its link. No account, no app store.</p></div>
  <div class="help">
    <h2>Put it on your home screen</h2>
    <ul>
      <li><b>iPhone:</b> open the link in Safari, tap the Share button, then <b>Add to Home Screen</b>.</li>
      <li><b>Android:</b> open the link in Chrome and tap <b>Install app</b> on the home page, or tap the ⋮ menu, then <b>Install app</b> or <b>Add to Home screen</b>.</li>
      <li>Once it's on your home screen it opens full screen like any other app, and still works with no signal using the rides last saved on your phone.</li>
    </ul>
    <h2>Share it with other members</h2>
    <p>Tap <b>Share app</b> on the home page. Other members can scan the QR code with their phone camera, or you can send them the link.</p>
    <p><a class="btn ghost small" href="#share" style="display:inline-flex">Share app</a></p>
    <h2>On ride day</h2>
    <ul>
      <li>Open your ride and tap <b>Open route in Google Maps</b> (or <b>Open route map</b> for rides with a plotaroute map), or scan the QR code the ride leader shows at the briefing.</li>
      <li>Google Maps may suggest a freeway between stops. Follow the leader and the roads in the schedule.</li>
      <li>Tick off the <b>Before you ride</b> checklist. Your ticks are saved on your own phone only.</li>
    </ul>
    <p>Spotted something wrong, such as a closed café or roadworks? Tell a ride coordinator so they can update the ride.</p>

    <h2>For ride coordinators</h2>
    <p>The rides live in the club's Google Sheet. Edit the sheet and the app shows the change the next time a member opens it. You need edit access to the sheet; ask the app owner if you don't have it.</p>
    <p><a class="btn ghost small" href="${esc(SHEET_EDIT_URL)}" target="_blank" rel="noopener" style="display:inline-flex">Open the ride sheet</a></p>
    <ol>
      <li><b>Rides tab:</b> one row per ride: code, name, Short or Long, kickstands-up time, description, lunch, roads and notes. Set <b>Show in app</b> to No to hide a ride.</li>
      <li><b>Stops tab:</b> one row per stop, with the ride's code, the stop number, arrival time, place, km from the Palais (running total), stop length, and Fuel or Lunch ticked.</li>
      <li>Don't add the Palais meet or kickstands-up rows; the app adds them. The last stop is the finish.</li>
      <li>Leave the Google Maps link blank and the app builds the route from the stops.</li>
      <li>Open the app and check the ride. A warning shows if any stretch goes over 100 km without fuel.</li>
    </ol>
    <h2>Vespa planning rules</h2>
    <ul>
      <li><b>Sealed roads only.</b> Check unfamiliar back roads on Google Street View.</li>
      <li><b>No freeways.</b> Main roads and highways are fine where needed.</li>
      <li><b>Fuel every 100 km or less</b>, in towns with a servo that sells 95 RON.</li>
      <li><b>Pace:</b> 35 to 40 km/h in the suburbs, 50 to 60 km/h in the country.</li>
      <li><b>Length:</b> short rides about 5 hours with stops; long rides about 7 hours, back to the Palais.</li>
    </ul>
  </div>
  <p class="foot"><a class="linkbtn" href="#">Back to all rides</a></p>`;
}

/* ---------- router ---------- */
let lastView = null;
function route(force){
  const h = decodeURIComponent(location.hash.slice(1));
  const view = h || "home"; const changed = view !== lastView; lastView = view;
  if (!changed && !force) return;
  if (h==="help") help(); else if (h==="share") share(); else if (h) ride(h); else home();
  if (changed) window.scrollTo(0,0);
}
window.addEventListener("hashchange", ()=>route(false));
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; const b = $("#install"); if (b) b.classList.add("show"); });
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(()=>{});
loadPhotos().then(()=>route(true));
load();
