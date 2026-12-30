"use strict";
/* MDG Site: service visits, call-outs and any other job sent from the office app (26 Dec). Opened from a
   .mdgsite file whose format is "mdg-site-visit". The engineer works down one page: arrive, each system's checks
   and devices, defects found (with a photo), readings, the customer's signature, Finished. Everything stays on the
   phone until it is sent back as one .mdgresults file. It records what the engineer says was done; it certifies
   nothing. Uses site.js's storage, sheets, photos and messages. */
const VISIT="mdg-site-visit", VISIT_RESULTS="mdg-site-visit-results";
const NOT_DUE="Not due this visit";
const NOT_TESTED=[NOT_DUE,"No access","Couldn't find it","Customer asked us not to","Other"];
/* review, 26 Dec: readings as fields, so they compare from one visit to the next (each is optional) */
const READINGS=[["battery_v","Battery (standby)","V"],["charger_v","Charger","V"],["quiescent_ma","Quiescent current","mA"],
  ["alarm_ma","Alarm current","mA"],["earth","Earth fault","none, or the reading","text"],["sound_dba","Lowest sound level measured","dB(A)"]];
/* 28 Dec (walkthrough): readings belong to a system (two panels are two sets) and only the ones its kind has */
const READ_KEYS={fire:["battery_v","charger_v","quiescent_ma","alarm_ma","earth","sound_dba"],intruder:["battery_v","charger_v"],access:["battery_v","charger_v"]};
const EL_CHIPS=[["el_test","Test done",[["function","Function test"],["full_duration","Full-duration test"]]],["el_rated","Rated duration",[["1h","1 hour"],["3h","3 hours"]]]];
const hasReadings=y=>!!READ_KEYS[y.kind]||y.kind==="emergency_lighting";
/* a service counts its devices; a call-out, remedial or survey only uses the list to pick the faulty one */
const isService=j=>!j.kind||j.kind==="ppm";
const PRIORITY_WORDS={urgent:"Urgent (24 hours)",emergency:"Emergency (4 hours)"};
function sysRead(r,y){r.measured_sys=r.measured_sys||{};return r.measured_sys[y.id]=r.measured_sys[y.id]||{}}
const isVisit=j=>j&&j.format===VISIT;
let vsys=-1;   /* the system open on screen, or -1 for the visit page */
let vplan=null;   /* the floor plan open on screen (a system's plan from the MDG design), or null */

function visitBlank(){return {format:VISIT_RESULTS,items:{},checks:{},assets:{},defects:[],declined:[],parts:[],extra:[],readings:"",summary:"",arrived:"",left:"",signature:null,finished:false}}
function vCounts(r,s){const a=s.assets.filter(x=>r.assets[x.id]).length,c=s.checks.filter(x=>r.checks[x.id]).length;return{a,c,all:a===s.assets.length&&c===s.checks.length}}
function vTotals(j,r){let n=0,d=0;const dev=isService(j);for(const s of j.systems){const c=vCounts(r,s);n+=s.checks.length+(dev?s.assets.length:0);d+=c.c+(dev?c.a:0)}return{n,d}}
async function vSave(){if(!isVisit(job))return;results.updated=new Date().toISOString();await put("results",job.job,results);sendSoon();showStatus()}
/* 29 Dec: anything recorded yet? "Couldn't get in" is only offered while there's nothing */
const vWork=r=>!!(Object.keys(r.assets||{}).length||Object.keys(r.checks||{}).length||(r.defects||[]).length||(r.parts||[]).length||(r.extra||[]).length||(r.declined||[]).length||r.signature);
const WHY_SHUT=["Nobody there","No keys or code","Area locked or in use","Customer sent us away","Other"];
function when(iso){return iso?new Date(iso).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}):""}

function visitCard(j,r){r=r||visitBlank();const t=vTotals(j,r);
  return `<div class="card"><div class="row"><div class="grow"><div class="big">${esc(j.number)} · ${esc(j.site.name)}</div>
    <div class="muted">${[j.kind_name,j.customer,j.starts_at?new Date(j.starts_at).toLocaleString([], {weekday:"short",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"",
      r.finished?(j.cloud?(unsent(r)?"finished, not sent yet":"finished and sent"):r.sent?"finished, shared (check the office has it)":"finished, not shared yet"):t.n?`${t.d} of ${t.n} done`:""].filter(Boolean).map(esc).join(" · ")}</div></div>
    <button class="plain" data-open="${esc(j.job)}">Open</button></div>${t.n?bar(t.n,t.d,0):""}
    ${removeLink(j)}</div>`}

async function loadVisit(p){if(p.version>1)throw new Error(NEWER);
  /* 28 Dec (walkthrough): the same office job sent again (a new time, a lost file) made a second, blank card;
     the work already recorded is carried across to the new details instead */
  const same=(await all("jobs")).filter(x=>isVisit(x)&&x.office_job&&x.office_job===p.office_job&&x.job!==p.job);
  for(const old of same){const r=await get("results",old.job);
    const has=r&&(Object.keys(r.assets||{}).length||Object.keys(r.checks||{}).length||(r.defects||[]).length||r.signature||r.summary);
    if(has&&!confirm(`${p.number} is already on this phone with work recorded. Keep that work and use the new job details?`))continue;
    if(has&&!await get("results",p.job))await put("results",p.job,r);
    await del("jobs",old.job);await del("results",old.job)}
  await put("jobs",p.job,p);if(!await get("results",p.job))await put("results",p.job,visitBlank());
  say(`${p.number}: ${p.site.name}`);openJob(p.job)}

/* 30 Dec: what happened at this site before, folded away until it's wanted */
function pastCard(p){const vs=(p&&p.visits)||[],rs=(p&&p.readings)||[];if(!vs.length&&!rs.length)return "";
  const day=x=>x?esc(new Date(x+"T12:00:00").toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"})):"";
  return `<details class="card" id="vPast" style="overflow-wrap:anywhere"><summary class="big" style="min-height:44px;display:flex;align-items:center">This site before</summary>
    ${vs.map(v=>`<div style="border-top:1px solid var(--line);padding:8px 0"><b>${day(v.date)}</b>${v.who?", "+esc(v.who):""}<div>${esc(v.title)}</div>${v.text?`<div class="muted">${esc(v.text)}</div>`:""}${(v.defects||[]).length?`<div class="muted">Found: ${v.defects.map(esc).join("; ")}</div>`:""}</div>`).join("")}
    ${rs.length?`<div style="border-top:1px solid var(--line);padding:8px 0"><b>Readings</b>${rs.map(x=>`<div>${esc(x.label)}: ${esc(x.now)} <span class="muted">on ${day(x.on)}${x.was?`, ${esc(x.was)} on ${day(x.was_on)}`:""}</span></div>`).join("")}</div>`:""}</details>`}

function visitPage(){if(!isVisit(job))return;showStatus();vsys=-1;floorIdx=-1;showPlan(false);$("#back").classList.remove("hide");$("#mark").classList.add("hide");
  /* 28 Dec (walkthrough): one way out of a visit, the green Finished button, which checks it first */
  $("#send").classList.add("hide");remember({job:job.job});
  $("#title").textContent=job.number+" · "+job.site.name;const r=results,s=job.site;
  const addr=[s.address,s.postcode].filter(Boolean).join(", ");
  let h=`<div class="card"><div class="big">${esc(job.kind_name)}${job.priority!=="normal"?` · <span style="color:var(--stop)">${esc(job.priority_name||PRIORITY_WORDS[job.priority]||job.priority)}</span>`:""}</div>
    <div>${esc(job.title)}</div>${job.description?`<p>${esc(job.description).replace(/\n/g,"<br>")}</p>`:""}
    <div class="muted" style="margin-top:6px">${esc(job.customer)}</div>
    ${(job.crew||[]).length?`<div class="muted">With: ${job.crew.map(esc).join(", ")}</div>`:""}
    ${addr?`<div style="margin-top:6px"><a href="https://maps.google.com/?q=${encodeURIComponent(addr)}" target="_blank" rel="noopener">${esc(addr)}</a></div>`:""}
    ${s.contact||s.phone?`<div>${esc(s.contact)} ${s.phone?`<a href="tel:${esc(s.phone.replace(/\s+/g,""))}">${esc(s.phone)}</a>`:""}</div>`:""}
    ${s.access?`<p class="notice" style="margin-top:8px">Access: ${esc(s.access)}</p>`:""}
    <p><button class="${r.arrived?"plain":"primary"}" id="vArrive" style="width:100%">${r.arrived?"On site since "+when(r.arrived):"Arrived on site"}</button></p>
    ${r.no_access?`<p class="notice" id="vShut">Couldn't get in: ${esc(r.no_access.why)}${r.no_access.note?". "+esc(r.no_access.note):""}. The office books it again.</p><p><button class="plain" id="vGotIn" style="width:100%">We got in after all</button></p>`:!r.finished&&!vWork(r)?`<p><button class="plain" id="vNoAccess" style="width:100%">Couldn't get in</button></p>`:""}</div><div class="list">`;
  job.systems.forEach((y,i)=>{const c=vCounts(r,y);const parts=[];if(y.checks.length)parts.push(`${c.c} of ${y.checks.length} checks`);if(y.assets.length&&isService(job))parts.push(`${c.a} of ${y.assets.length} devices`);
    h+=`<button class="floor" data-sys="${i}"><div class="row"><div class="grow"><div class="big">${esc(y.name)}${y.building?" · "+esc(y.building):""}</div>
      <div class="muted">${esc(parts.join(" · ")||(y.assets.length?`${y.assets.length} devices on the register`:"")||y.detail||"Nothing to tick: note anything below")}</div></div><span aria-hidden="true">${c.all&&parts.length?"✓":"›"}</span></div>${parts.length?bar(y.checks.length+(isService(job)?y.assets.length:0),c.c+(isService(job)?c.a:0),0):""}</button>`});
  h+=`</div>`;
  const mine=r.defects;
  /* 28 Dec (walkthrough): "Customer declined" sits on its own line under the text (it squeezed the text to
     nothing on a phone), and works for a defect found today as well as a known one */
  h+=`<div class="card"><div class="big">Defects found today</div>${mine.length?mine.map((d,i)=>`<div style="border-top:1px solid var(--line);padding:8px 0"><div>${esc(d.text)}<div class="muted">${esc((job.severities.find(x=>x[0]===d.severity)||["",""])[1].split(":")[0])}${d.photo?" · photo":""}${d.declined_by?" · Customer declined: "+esc(d.declined_by):""}</div></div>
      <div class="row" style="margin-top:6px">${d.declined_by?`<button class="plain" data-undeclt="${i}">Undo declined</button>`:`<button class="plain" data-declt="${i}">Customer declined</button>`}<span class="grow"></span><button class="plain" data-deld="${i}">Remove</button></div></div>`).join(""):`<div class="muted">None recorded.</div>`}
    <p><button class="plain stop" id="vDefect">Add a defect</button></p>
    ${job.defects.length?`<div class="muted" style="margin-top:8px">Already known on this site:</div>${job.defects.map(d=>{const no=(r.declined||[]).find(x=>x.id===d.id);
      return `<div style="border-top:1px solid var(--line);padding:8px 0"><div>${esc(d.text)}${no?`<div class="muted">Customer declined: ${esc(no.who)}</div>`:""}</div>
      ${no?`<p style="margin:6px 0 0"><button class="plain" data-undecl="${esc(d.id)}" style="width:100%">Undo declined</button></p>`:d.status==="booked"?"":`<p style="margin:6px 0 0"><button class="plain" data-decl="${esc(d.id)}" style="width:100%">Customer declined</button></p>`}</div>`}).join("")}`:""}</div>
    ${pastCard(job.past)}
    ${(job.on_order||[]).length?`<div class="card"><div class="big">Parts on order for this job</div>${job.on_order.map(o=>`<div style="border-top:1px solid var(--line);padding:8px 0"><b>${esc(o.number)}</b> from ${esc(o.supplier)}${o.expected?" · due "+esc(new Date(o.expected).toLocaleDateString([], {day:"numeric",month:"short"})):""}<div class="muted">${o.lines.map(esc).join("; ")}</div></div>`).join("")}</div>`:""}
    ${(job.parts||[]).length?`<div class="card"><div class="big">Parts used</div>${(r.parts||[]).length?(r.parts||[]).map((x,i)=>`<div class="row" style="border-top:1px solid var(--line);padding:8px 0"><div class="grow">${esc(x.qty)} × ${esc(x.name)}</div><button class="plain" data-delp="${i}">Remove</button></div>`).join(""):`<div class="muted">None yet. They come off your van's stock.</div>`}
    <p><button class="plain" id="vPart" style="width:100%">Add a part used</button></p></div>`:""}
    <div class="card"><div class="big">Extra work</div><div class="muted">Something the customer asked for that isn't part of this job. The office gets it as a new job to price or book.</div>
    ${(r.extra||[]).map((x,i)=>`<div class="row" style="border-top:1px solid var(--line);padding:8px 0"><div class="grow"><b>${esc(x.title)}</b> ${x.done?"(done)":"(to book)"}<div class="muted">${esc(x.text)}</div></div><button class="plain" data-dele="${i}">Remove</button></div>`).join("")}
    <p><button class="plain" id="vExtra" style="width:100%">Add extra work</button></p></div>
    <div class="card"><div class="big">${isService(job)?"Notes":"What you found and what you did"}</div><div class="muted">${isService(job)?"What you did and anything the office should know. Readings are on each system's page.":"Needed before you send: what was reported, what you found, what you did, and whether the system was left working."}</div>
    ${(r.readings||"").trim()?`<textarea id="vRead" placeholder="Other readings">${esc(r.readings)}</textarea>`:""}<textarea id="vSum" placeholder="${isService(job)?"Note for the office":"What you found and what you did"}" style="margin-top:8px">${esc(r.summary)}</textarea></div>
    <button class="jobnotes" id="vSign"><div class="row"><div class="grow"><div class="big">Customer's signature</div><div class="muted">${r.signature?`Signed by ${esc(r.signature.client)} at ${when(r.signature.at)}`:r.nosign?`Not signed: ${esc(r.nosign.why)}`:"The customer signs to confirm the visit and what was found"}</div></div><span aria-hidden="true">›</span></div></button>
    <p><button class="primary go" id="vFinish">${r.finished&&(r.sent||r.cloudSent)?"Send to the office again":"Finished: send to the office"}</button></p>
    ${job.cloud&&((job.cloud.refused&&unsent(r))||(!cget("account")&&r.finished))?`<p><button class="plain" id="vFile" style="width:100%">Send as a file instead</button></p>`:""}
    <p class="muted">${job.cloud?(!unsent(r)&&job.cloud.finished?"Finished by the office.":job.cloud.refused?(r.shared?"Shared as a file. Check the office has it.":REFUSED):unsent(r)&&!cget("account")?"Not sent: you're signed out. Go Back and sign in"+(r.finished?", or use Send as a file instead.":"."):unsent(r)?"Not sent yet: it goes by itself when there's signal.":r.sent?"All sent to the office.":"Goes to the office by itself as you work, whenever there's signal."):r.sent?"Last shared "+esc(dt(r.sent))+". Keep the job on this phone until the office says they have it.":"Nothing sent yet. Everything stays on this phone until you send it."}</p>`;
  $("#main").innerHTML=h;
  $("#vArrive").onclick=async()=>{if(!r.arrived){r.arrived=new Date().toISOString();await vSave();visitPage()}};
  if($("#vNoAccess"))$("#vNoAccess").onclick=noAccessSheet;
  if($("#vGotIn"))$("#vGotIn").onclick=async()=>{delete r.no_access;r.finished=false;r.left="";await vSave();visitPage()};
  $("#main").querySelectorAll("[data-sys]").forEach(b=>b.onclick=()=>systemPage(+b.dataset.sys));
  $("#main").querySelectorAll("[data-deld]").forEach(b=>b.onclick=async()=>{if(!confirm("Remove this defect?"))return;const d=r.defects.splice(+b.dataset.deld,1)[0];
    /* audit, 27 Dec: its device or check isn't left on fault with no defect behind it */
    if(d&&d.asset&&r.assets[d.asset]&&r.assets[d.asset].outcome==="fault"&&!faultDefects("asset",d.asset).length)delete r.assets[d.asset];
    if(d&&d.check&&r.checks[d.check]&&r.checks[d.check].outcome==="fault"&&!faultDefects("check",d.check).length)delete r.checks[d.check];
    await vSave();visitPage()});
  $("#vDefect").onclick=()=>defectSheet();
  $("#main").querySelectorAll("[data-decl]").forEach(b=>b.onclick=()=>declineSheet(b.dataset.decl));
  $("#main").querySelectorAll("[data-undecl]").forEach(b=>b.onclick=async()=>{r.declined=(r.declined||[]).filter(x=>x.id!==b.dataset.undecl);await vSave();visitPage()});
  $("#main").querySelectorAll("[data-declt]").forEach(b=>b.onclick=()=>declineSheet(null,r.defects[+b.dataset.declt]));
  $("#main").querySelectorAll("[data-undeclt]").forEach(b=>b.onclick=async()=>{delete r.defects[+b.dataset.undeclt].declined_by;await vSave();visitPage()});
  if($("#vPart"))$("#vPart").onclick=partSheet;
  $("#vExtra").onclick=extraSheet;
  $("#main").querySelectorAll("[data-dele]").forEach(b=>b.onclick=async()=>{if(!confirm("Remove this extra work?"))return;r.extra.splice(+b.dataset.dele,1);await vSave();visitPage()});
  $("#main").querySelectorAll("[data-delp]").forEach(b=>b.onclick=async()=>{if(!confirm("Remove this part?"))return;r.parts.splice(+b.dataset.delp,1);await vSave();visitPage()});
  if($("#vRead"))$("#vRead").onchange=async e=>{r.readings=e.target.value.trim();await vSave()};
  $("#vSum").onchange=async e=>{r.summary=e.target.value.trim();await vSave()};
  $("#vSign").onclick=signSheet;
  $("#vFinish").onclick=()=>finishVisit();
  const vf=$("#vFile");if(vf)vf.onclick=()=>sendVisit(true)}

function systemPage(i){if(!isVisit(job)||!job.systems[i])return visitPage();const same=vsys===i,keepY=window.scrollY;vsys=i;remember({job:job.job,sys:i});const y=job.systems[i],r=results;$("#title").textContent=y.name+(y.building?" · "+y.building:"");
  let h=y.detail?`<div class="muted" style="margin-bottom:10px">${esc(y.detail)}</div>`:"";
  if(y.checks.length){h+=`<div class="card"><div class="big">Checks</div>`;
    for(const c of y.checks){const v=r.checks[c.id];h+=`<div style="border-top:1px solid var(--line);padding:10px 0"><div>${esc(c.text)}</div>
      <div class="chips">${[["done","Done"],["fault","Fault"],["na","Not applicable"]].map(([k,w])=>`<button class="chip${v&&v.outcome===k?" on"+(k==="done"?" ok":k==="fault"?" bad":""):""}" data-chk="${esc(c.id)}" data-o="${k}">${w}</button>`).join("")}</div>${v&&v.note?`<div class="muted">${esc(v.note)}</div>`:""}</div>`}
    h+=`</div>`}
  if(hasReadings(y)){const m=sysRead(r,y);h+=`<div class="card"><div class="big">Readings</div>`;
    if(READ_KEYS[y.kind])h+=`<div class="readings">${READINGS.filter(x=>READ_KEYS[y.kind].includes(x[0])).map(([k,w,u,kb])=>`<label class="muted">${esc(w)}<input type="text" inputmode="${kb||"decimal"}" data-rd="${k}" data-kb="${kb||"num"}" value="${esc(m[k]||"")}" placeholder="${esc(u)}"></label>`).join("")}</div>`;
    if(y.kind==="emergency_lighting")h+=EL_CHIPS.map(([k,w,opts])=>`<div class="muted" style="margin-top:8px">${esc(w)}</div><div class="chips">${opts.map(([v,t])=>`<button class="chip${m[k]===v?" on":""}" data-el="${k}" data-v="${v}">${esc(t)}</button>`).join("")}</div>`).join("");
    h+=`</div>`}
  if(y.assets.length){h+=`<div class="card"><div class="big">Devices</div><div class="muted">${isService(job)?"Mark each device as you test it.":"Mark the device with the fault, or any you test."}</div>
    ${(y.plans||[]).length?`<div class="chips" style="margin-top:8px">${y.plans.map((p,k)=>`<button class="chip" data-plan="${k}">Plan: ${esc(p.name)}</button>`).join("")}</div>`:""}
    <div class="row" style="margin-top:8px"><input id="vFind" type="text" placeholder="Find a device: its reference or room" class="grow">${"BarcodeDetector" in window?`<button class="plain" id="vScan">Scan</button>`:""}</div>
    <div class="chips"><button class="chip${vTodoOnly?" on":""}" id="vTodo">Show only those left (${y.assets.filter(a=>!r.assets[a.id]).length})</button></div><div class="muted hide" id="vNone">No device matches. Check the reference, or tell the office it's missing from the register.</div>`;let fl=null;
    for(const a of y.assets){if(a.floor!==fl){fl=a.floor;h+=`<div class="muted" style="margin-top:12px;font-weight:600" data-fl="${esc(fl||"")}">${esc(fl||"Floor not given")}</div>`}
      const v=r.assets[a.id],st=v?v.outcome:"";
      /* audit, 27 Dec: the full name on its own line, worded buttons, and when it was last tested */
      const last=a.last?`Last tested ${new Date(a.last).toLocaleDateString([],{day:"numeric",month:"short",year:"numeric"})}`:"Not tested before";
      h+=`<div class="dev" data-row="${esc(a.id)}" data-done="${st?1:0}" data-text="${esc([a.ref,a.device,a.room,a.zone].join(" ").toLowerCase())}"><div><b>${esc(a.ref||"—")}</b> ${esc(a.device)}</div><div class="muted">${esc([a.room,a.zone&&"zone "+a.zone,last].filter(Boolean).join(" · "))}${v&&v.note?" · "+esc(v.note):""}</div>
        <div class="acts"><button class="chip${st==="ok"?" on ok":""}" data-a="${esc(a.id)}" data-o="ok">✓ OK</button><button class="chip${st==="fault"?" on bad":""}" data-a="${esc(a.id)}" data-o="fault">✕ Fault</button><button class="chip${st==="not_tested"?" on":""}" data-a="${esc(a.id)}" data-o="not_tested">– Not tested</button></div></div>`}
    h+=`</div>`}
  if(!y.checks.length&&!y.assets.length&&!hasReadings(y))h+=`<p class="muted">No checks or devices for this system. Record defects and notes on the visit page.</p>`;
  h+=`<p><button class="plain" id="vBack" style="width:100%">Back to the visit</button></p>`;
  $("#main").innerHTML=h;window.scrollTo(0,same?keepY:0);   /* audit, 27 Dec: a tick kept the list where it was */
  const stamp=()=>({engineer:engineer(),at:new Date().toISOString()});
  $("#main").querySelectorAll("[data-rd]").forEach(inp=>inp.onchange=async()=>{const m=sysRead(r,y),v=inp.value.trim().replace(",",".");
    if(v&&inp.dataset.kb==="num"&&!/^-?\d+(\.\d+)?$/.test(v)){say("Type a number");return}
    if(v)m[inp.dataset.rd]=v;else delete m[inp.dataset.rd];await vSave()});
  $("#main").querySelectorAll("[data-el]").forEach(b=>b.onclick=async()=>{const m=sysRead(r,y);m[b.dataset.el]=m[b.dataset.el]===b.dataset.v?"":b.dataset.v;if(!m[b.dataset.el])delete m[b.dataset.el];await vSave();systemPage(i)});
  $("#main").querySelectorAll("[data-chk]").forEach(b=>b.onclick=async()=>{const c=y.checks.find(x=>x.id===b.dataset.chk),o=b.dataset.o;
    if(r.checks[c.id]&&r.checks[c.id].outcome===o){if(!confirm("Clear this check's result?"))return;if(o==="fault"&&!await undoFault("check",c.id))return;delete r.checks[c.id];await vSave();return systemPage(i)}
    if(r.checks[c.id]&&r.checks[c.id].outcome==="fault"&&!await undoFault("check",c.id))return;
    if(o==="fault")return defectSheet({system:y,check:c});      /* review, 26 Dec: one form, not a pop-up and a defect */
    r.checks[c.id]={id:c.id,text:c.text,outcome:o,note:"",...stamp()};await vSave();systemPage(i)});
  $("#main").querySelectorAll("[data-a]").forEach(b=>b.onclick=async()=>{const a=y.assets.find(x=>x.id===b.dataset.a),o=b.dataset.o;
    if(r.assets[a.id]&&r.assets[a.id].outcome===o){if(!confirm(`Clear ${a.ref||a.device}'s result?`))return;if(o==="fault"&&!await undoFault("asset",a.id))return;delete r.assets[a.id];await vSave();return systemPage(i)}
    if(r.assets[a.id]&&r.assets[a.id].outcome==="fault"&&o!=="fault"&&!await undoFault("asset",a.id))return;
    if(o==="ok"){r.assets[a.id]={id:a.id,ref:a.ref,outcome:o,note:"",...stamp()};await vSave();return systemPage(i)}
    if(o==="fault")return defectSheet({system:y,asset:a});
    notTestedSheet(a,()=>systemPage(i))});
  $("#main").querySelectorAll("[data-plan]").forEach(b=>b.onclick=()=>openPlan(y,+b.dataset.plan));
  if($("#vFind")){$("#vFind").value=vFindText;$("#vFind").oninput=e=>{vFindText=e.target.value;vFilter()};vFilter()}
  if($("#vTodo"))$("#vTodo").onclick=()=>{vTodoOnly=!vTodoOnly;systemPage(i)};
  if($("#vScan"))$("#vScan").onclick=()=>scanLabel(code=>{const a=y.assets.find(x=>x.ref&&x.ref.toLowerCase()===code.toLowerCase())||y.assets.find(x=>x.ref&&code.toLowerCase().includes(x.ref.toLowerCase()));
    if(!a){say(`${code}: not on this system's list`,5000);return}vFindText=a.ref;$("#vFind").value=a.ref;vFilter();say(`${a.ref} · ${a.device}`)});
  $("#vBack").onclick=()=>{vFindText="";vTodoOnly=false;visitPage()}}
let vFindText="",vTodoOnly=false;
/* audit, 27 Dec: a device or check whose fault is undone takes its defect with it (asked first), and a defect
   removed puts its device or check back to not done, so the record never contradicts itself */
/* why a device wasn't tested: one sheet for the list and the plan (28 Dec, walkthrough: the plan used the
   browser's prompt, so one tap said "No access" whatever the reason) */
function notTestedSheet(a,then){let pick="";
  openSheet(`<div class="big">${esc(a.ref||a.device)}: why not tested?</div><div class="chips">${NOT_TESTED.map(t=>`<button class="chip" data-r="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    <textarea id="why" placeholder="More detail (needed for Other)"></textarea>
    <div class="row" style="margin-top:10px"><span class="grow"></span><button class="plain" id="ntCancel">Cancel</button><button class="plain" id="ok">Save</button></div>`);
  $("#sheet").querySelectorAll("[data-r]").forEach(c=>c.onclick=()=>{pick=c.dataset.r;$("#sheet").querySelectorAll(".chip").forEach(x=>x.classList.toggle("on",x===c))});
  $("#ntCancel").onclick=closeSheet;
  $("#ok").onclick=async()=>{const more=$("#why").value.trim();if(!pick||(pick==="Other"&&!more)){say("Choose a reason"+(pick==="Other"?" and say what":""));return}
    const was=results.assets[a.id];if(was&&was.outcome==="fault"&&!await undoFault("asset",a.id))return;
    results.assets[a.id]={id:a.id,ref:a.ref,outcome:"not_tested",note:pick==="Other"?more:pick+(more?": "+more:""),engineer:engineer(),at:new Date().toISOString()};
    await vSave();closeSheet();then()}}
function faultDefects(kind,id){return results.defects.filter(d=>kind==="asset"?d.asset===id:d.check===id)}
async function undoFault(kind,id){const ds=faultDefects(kind,id);if(!ds.length)return true;
  if(!confirm(ds.length===1?"This had a defect recorded: take the defect off too?":`This had ${ds.length} defects recorded: take them off too?`))return false;
  results.defects=results.defects.filter(d=>!ds.includes(d));return true}
/* only the devices that match what's typed (or scanned): a reference, a room, a zone */
function vFilter(){const q=vFindText.trim().toLowerCase();
  document.querySelectorAll("[data-row]").forEach(el=>el.classList.toggle("hide",(!!q&&!el.dataset.text.includes(q))||(vTodoOnly&&el.dataset.done==="1")));
  document.querySelectorAll("[data-fl]").forEach(el=>{let n=el.nextElementSibling,any=false;while(n&&n.dataset&&n.dataset.row){if(!n.classList.contains("hide"))any=true;n=n.nextElementSibling}el.classList.toggle("hide",!any)});
  const none=$("#vNone");if(none)none.classList.toggle("hide",!q||[...document.querySelectorAll("[data-row]")].some(el=>!el.classList.contains("hide")))}
/* a device's label read with the camera (Android's Chrome reads barcodes and QR codes itself) */
async function scanLabel(found){let stream=null,stop=false;
  openSheet(`<div class="big">Scan the device's label</div><video id="scanV" playsinline muted style="width:100%;border-radius:10px;background:#000;margin-top:8px"></video>
    <div class="row" style="margin-top:10px"><span class="grow muted">Hold the label in the middle.</span><button class="plain" id="scanX">Cancel</button></div>`);
  const end=()=>{stop=true;if(stream)stream.getTracks().forEach(t=>t.stop());closeSheet()};$("#scanX").onclick=end;
  try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"}});const v=$("#scanV");v.srcObject=stream;await v.play();
    const det=new BarcodeDetector({formats:["code_128","qr_code","code_39","ean_13","data_matrix"]});
    while(!stop){const got=await det.detect(v).catch(()=>[]);if(got.length){const code=String(got[0].rawValue||"").trim();end();found(code);return}
      await new Promise(r=>setTimeout(r,250))}}
  catch(e){end();say("The camera couldn't be used here: type the reference instead",5000)}}

/* a defect found: what's wrong, how serious, which system, a photo if it helps */
/* 28 Dec (walkthrough): the device and room are shown, not typed into the box (a critical defect was saved as
   just "Heat detector, Corridor 7:"); how serious is a choice, not a default; the system isn't asked when the
   fault came from its own page; the photo is shown and a tap retakes it */
function defectSheet(pre){pre=pre||{};let sev="",sysId=pre.system?pre.system.id:(job.systems.length===1?job.systems[0].id:""),photo="";
  const where=pre.asset?[pre.asset.device,pre.asset.room].filter(Boolean).join(", "):"";
  openSheet(`<div class="big">${pre.asset?esc(pre.asset.ref||pre.asset.device)+": fault":pre.check?"Check: fault":"Add a defect"}</div>
    ${pre.check?`<div class="muted">${esc(pre.check.text)}</div>`:""}${where?`<div class="muted">${esc(where)}</div>`:""}
    <textarea id="dText" placeholder="${pre.asset||pre.check?"What's wrong":"What's wrong, and where"}"></textarea>
    <div class="muted" style="margin-top:8px">How serious?</div><div class="chips" id="dSev">${job.severities.map(([k,w])=>`<button class="chip" data-s="${k}">${esc(w.split(":")[0])}</button>`).join("")}</div>
    <div class="muted">Critical: the system may not give warning as it should.</div>
    ${job.systems.length>1&&!pre.system?`<div class="muted">Which system?</div><div class="chips" id="dSys">${job.systems.map(y=>`<button class="chip${y.id===sysId?" on":""}" data-y="${esc(y.id)}">${esc(y.name)}${y.building?" · "+esc(y.building):""}</button>`).join("")}</div>`:""}
    <div class="row" style="margin-top:10px"><button class="plain" id="dPhoto">Add a photo</button><span class="grow"></span><button class="plain" id="dCancel">Cancel</button><button class="plain" id="dOk">Save</button></div>`);
  $("#dSev").querySelectorAll("[data-s]").forEach(b=>b.onclick=()=>{sev=b.dataset.s;$("#dSev").querySelectorAll(".chip").forEach(c=>c.classList.toggle("on",c===b))});
  if($("#dSys"))$("#dSys").querySelectorAll("[data-y]").forEach(b=>b.onclick=()=>{sysId=b.dataset.y;$("#dSys").querySelectorAll(".chip").forEach(c=>c.classList.toggle("on",c===b))});
  $("#dPhoto").onclick=()=>takePhoto(ph=>{photo=ph;$("#dPhoto").textContent="Retake the photo";
    let im=$("#dImg");if(!im){im=document.createElement("img");im.id="dImg";im.className="photo";im.alt="The defect's photo";$("#dText").after(im)}im.src=ph});
  $("#dCancel").onclick=closeSheet;
  $("#dOk").onclick=async()=>{const said=$("#dText").value.trim();if(said.length<3){say("Say what's wrong");return}
    if(!sev){say("Say how serious it is");return}
    const text=where?`${where}: ${said}`:said;
    const at=new Date().toISOString(),id="d"+Date.now();
    results.defects.push({id,text,severity:sev,system_id:sysId,photo,engineer:engineer(),at,asset:pre.asset?pre.asset.id:"",check:pre.check?pre.check.id:""});
    if(pre.asset)results.assets[pre.asset.id]={id:pre.asset.id,ref:pre.asset.ref,outcome:"fault",note:text,engineer:engineer(),at};
    if(pre.check)results.checks[pre.check.id]={id:pre.check.id,text:pre.check.text,outcome:"fault",note:text,engineer:engineer(),at};
    await vSave();closeSheet();say("Defect kept: it goes to the office with your results");if(pre.back)return pre.back();vsys>=0?systemPage(vsys):visitPage()}}

/* a system's floor plan: every device where it is, coloured as ticked; a tap ticks it */
function openPlan(y,k){const p=y.plans[k];vplan={sys:y,plan:p};$("#title").textContent=p.name;showPlan(true);
  $("#tools").classList.add("hide");$("#legend").innerHTML='● to test <b style="color:var(--go)">✓ OK</b> <b style="color:var(--stop)">✕ fault</b> <b style="color:var(--todo)">– not tested</b><div class="muted">'+MARKS+"</div>";
  const img=$("#img");img.onload=()=>{const W=img.naturalWidth,H=img.naturalHeight,pl=$("#plan");
    $("#pins").setAttribute("width",W);$("#pins").setAttribute("height",H);
    const s=Math.min(pl.clientWidth/W,pl.clientHeight/H);view={s,x:(pl.clientWidth-W*s)/2,y:(pl.clientHeight-H*s)/2};apply()};
  img.src=p.image}
function closePlan(){const y=vplan.sys;vplan=null;showPlan(false);$("#legend").innerHTML='● to do <b style="color:var(--go)">✓ fitted</b> <b style="color:var(--stop)">✕ not fitted</b> <b style="color:var(--move)">◆ moved</b><div class="muted">'+MARKS+"</div>";systemPage(job.systems.indexOf(y))}
function visitDraw(){if(!vplan||!isVisit(job))return;const r=Math.max(7,13/view.s),sw=Math.max(1,2/view.s),fs=Math.max(8,12/view.s);let s="";
  for(const d of vplan.plan.devices){const a=vplan.sys.assets.find(x=>x.id===d.asset);if(!a)continue;const v=results.assets[a.id],o=v?v.outcome:"";
    const c={ok:"#1B7F3B",fault:"#B42318",not_tested:"#475467"}[o]||"#475467";
    s+=`<g data-asset="${esc(a.id)}"><circle cx="${d.x}" cy="${d.y}" r="${r}" fill="${o?c:"#fff"}" stroke="${c}" stroke-width="${sw*1.6}"/>
      <text x="${d.x}" y="${d.y+fs*.36}" font-size="${fs}" text-anchor="middle" fill="${o?"#fff":c}" font-weight="700">${o==="ok"?"✓":o==="fault"?"✕":o?"–":mark(a.device)}</text>
      ${view.s>0.45?`<text x="${d.x+r+2}" y="${d.y-r}" font-size="${fs}" fill="#1F2A37" stroke="#fff" stroke-width="${sw*2}" paint-order="stroke">${esc(a.ref)}</text>`:""}</g>`}
  $("#pins").innerHTML=s}
function visitTap(p){const tol=Math.max(22/view.s,10);let best=null,bd=1e9;
  for(const d of vplan.plan.devices){const dd=Math.hypot(d.x-p.x,d.y-p.y);if(dd<bd){bd=dd;best=d}}
  if(!best||bd>tol)return;const a=vplan.sys.assets.find(x=>x.id===best.asset);if(!a)return;
  const v=results.assets[a.id],st=v?{ok:"Tested OK",fault:"Fault",not_tested:"Not tested"}[v.outcome]:"";
  openSheet(`<div class="row"><div class="grow"><div class="big">${esc(a.ref)} · ${esc(a.device)}</div><div class="muted">${esc([a.floor,a.room,a.zone&&"zone "+a.zone].filter(Boolean).join(" · "))}</div></div>${st?`<span class="state s-${v.outcome==="ok"?"fitted":v.outcome==="fault"?"not_fitted":"todo"}">${st}</span>`:""}</div>
    ${v&&v.note?`<p class="muted">${esc(v.note)}</p>`:""}
    <p><button class="primary go" id="pOkT">✓ OK</button></p><p><button class="plain stop" id="pFault">Fault…</button></p>
    <p><button class="plain" id="pNot" style="width:100%">Not tested…</button></p>
    <div class="row"><span class="grow"></span><button class="plain" id="pCancel">Cancel</button></div>`);
  const wasFault=()=>results.assets[a.id]&&results.assets[a.id].outcome==="fault";
  $("#pCancel").onclick=closeSheet;
  $("#pOkT").onclick=async()=>{if(wasFault()&&!await undoFault("asset",a.id))return;results.assets[a.id]={id:a.id,ref:a.ref,outcome:"ok",note:"",engineer:engineer(),at:new Date().toISOString()};await vSave();closeSheet();visitDraw()};
  $("#pFault").onclick=()=>{const y=vplan.sys;closeSheet();defectSheet({system:y,asset:a,back:visitDraw})};
  $("#pNot").onclick=()=>notTestedSheet(a,visitDraw)}

function extraSheet(){let done=null,photo="";
  openSheet(`<div class="big">Extra work</div>
    <input id="xTitle" type="text" placeholder="What, in a few words (e.g. Extra smoke detector in the store)" style="margin-top:8px">
    <textarea id="xText" placeholder="Details: where, who asked, what you did or what's needed" style="margin-top:8px"></textarea>
    <div class="chips"><button class="chip" data-x="1">Done today</button><button class="chip" data-x="0">For the office to book</button></div>
    <div class="row" style="margin-top:10px"><button class="plain" id="xPhoto">Add a photo</button><span class="grow"></span><button class="plain" id="xCancel">Cancel</button><button class="plain" id="xOk">Add</button></div>`);
  $("#sheet").querySelectorAll("[data-x]").forEach(b=>b.onclick=()=>{done=b.dataset.x==="1";$("#sheet").querySelectorAll("[data-x]").forEach(c=>c.classList.toggle("on",c===b))});
  $("#xPhoto").onclick=()=>takePhoto(ph=>{photo=ph;$("#xPhoto").textContent="Photo added ✓"});
  $("#xCancel").onclick=closeSheet;
  $("#xOk").onclick=async()=>{const title=$("#xTitle").value.trim();if(title.length<3){say("Say what the work is");return}
    if(done===null){say("Say whether it's done or to book");return}       /* 28 Dec (walkthrough): no default */
    results.extra=results.extra||[];results.extra.push({id:"x"+Date.now(),title,text:$("#xText").value.trim(),done,photo,engineer:engineer(),at:new Date().toISOString()});
    await vSave();closeSheet();visitPage()}}

/* 27 Dec: a known defect the customer says, on site, they won't have put right: who said so is kept, and the
   office records it as declined (the record a firm most needs after a fire) */
function declineSheet(id,today){const d=today||job.defects.find(x=>x.id===id);if(!d)return;
  openSheet(`<div class="big">Customer declined this work</div><div class="muted">${esc(d.text)}</div>
    <input id="nWho" type="text" placeholder="Who said so (name and role)" style="margin-top:8px">
    <div class="row" style="margin-top:10px"><span class="grow"></span><button class="plain" id="nCancel">Cancel</button><button class="plain" id="nOk">Save</button></div>`);
  $("#nCancel").onclick=closeSheet;
  $("#nOk").onclick=async()=>{const who=$("#nWho").value.trim();if(who.length<2){say("Say who said so");return}
    if(today){today.declined_by=who;await vSave();closeSheet();say("Kept: it goes to the office with your results");return visitPage()}
    results.declined=(results.declined||[]).filter(x=>x.id!==id);results.declined.push({id,who,engineer:engineer(),at:new Date().toISOString()});
    await vSave();closeSheet();say("Kept: it goes to the office with your results");visitPage()}}

function partSheet(){let pick=null;
  openSheet(`<div class="big">A part used</div><input id="pSearch" type="text" placeholder="Search parts (name or code)" style="margin-top:8px">
    <div id="pList" class="chips" style="max-height:40vh;overflow:auto"></div>
    <div class="row" style="margin-top:8px"><span class="muted">How many</span><input id="pQty" type="text" inputmode="decimal" value="1" style="width:90px"></div>
    <div class="row" style="margin-top:10px"><span class="grow"></span><button class="plain" id="pCancel">Cancel</button><button class="plain" id="pOk">Add</button></div>`);
  const list=()=>{if(!isVisit(job)||!$("#pSearch"))return;const q=$("#pSearch").value.trim().toLowerCase();
    const hits=job.parts.filter(x=>!q||x.name.toLowerCase().includes(q)||(x.code||"").toLowerCase().includes(q)).slice(0,40);
    const van=job.van||{};
    hits.sort((a,b)=>(van[b.id]?1:0)-(van[a.id]?1:0));       /* 27 Dec: what's on the van first, with how many */
    $("#pList").innerHTML=hits.map(x=>`<button class="chip${pick&&pick.id===x.id?" on":""}" data-p="${esc(x.id)}">${esc(x.name)}${x.code?" · "+esc(x.code):""}${van[x.id]?` · ${esc(van[x.id])} on your van`:""}</button>`).join("")||`<span class="muted">No part matches.</span>`;
    $("#pList").querySelectorAll("[data-p]").forEach(b=>b.onclick=()=>{pick=job.parts.find(x=>x.id===b.dataset.p);list()})};
  list();$("#pSearch").oninput=list;$("#pCancel").onclick=closeSheet;
  $("#pOk").onclick=async()=>{const qty=parseFloat($("#pQty").value.replace(",","."));
    if(!pick){say("Choose the part");return}if(!(qty>0&&qty<=10000)){say("Say how many");return}
    results.parts=results.parts||[];results.parts.push({id:"p"+Date.now(),part_id:pick.id,name:pick.name,qty,engineer:engineer(),at:new Date().toISOString()});
    await vSave();closeSheet();visitPage()}}

/* what the customer reads before signing (review, 26 Dec: they shouldn't sign a blank box; 28 Dec, walkthrough:
   declined work and failed checks are on it too, and devices not due aren't counted as missed) */
function visitSummary(){const r=results,t=vTotals(job,r),all=Object.values(r.assets),
    notDue=all.filter(x=>x.outcome==="not_tested"&&(x.note||"").startsWith(NOT_DUE)),
    not=all.filter(x=>x.outcome==="not_tested"&&!(x.note||"").startsWith(NOT_DUE)),
    fault=all.filter(x=>x.outcome==="fault").length,failed=Object.values(r.checks).filter(x=>x.outcome==="fault").length,
    crit=(r.defects||[]).filter(d=>d.severity==="critical");
  const rows=[];if(t.n)rows.push(`${t.d} of ${t.n} checks and devices done`);
  if(notDue.length)rows.push(`${notDue.length} device${notDue.length===1?"":"s"} not due on this visit`);
  if(failed)rows.push(`${failed} check${failed===1?"":"s"} failed`);
  if(fault)rows.push(`${fault} device${fault===1?"":"s"} with a fault`);
  if(not.length)rows.push(`${not.length} device${not.length===1?"":"s"} not tested: ${[...new Set(not.map(x=>x.note||"no reason"))].join(", ")}`);
  for(const d of r.defects||[])rows.push(`Defect: ${d.text}`+(d.declined_by?` (customer declined: ${d.declined_by})`:""));
  for(const x of r.declined||[]){const d=job.defects.find(k=>k.id===x.id);if(d)rows.push(`Not being put right at the customer's request: ${d.text} (${x.who})`)}
  if(!rows.length)rows.push("Nothing recorded yet");
  if(r.impaired)rows.push(`<b>System left not fully working</b>: ${esc(r.impaired.what||"see the defects above")}`);
  else if(crit.length)rows.push(`<b>${crit.length} critical defect${crit.length===1?"":"s"}</b>: the system may not work as it should`);
  return `<div class="notice" style="margin-top:8px"><b>Found on this visit</b><ul style="margin:6px 0 0 18px;padding:0">${rows.map(x=>`<li>${x.startsWith("<b>")?x:esc(x)}</li>`).join("")}</ul></div>`}

function signSheet(){const sg=results.signature||{};
  openSheet(`<div class="big">Customer's signature</div><div class="muted">The customer signs to confirm the visit took place and they've been told what was found. It isn't approval of the work.</div>
    <div class="sgSum">${visitSummary()}</div>
    <input id="sgName" type="text" placeholder="Customer's full name" value="${esc(sg.client||"")}" style="margin-top:8px">
    <input id="sgRole" type="text" placeholder="Their role (optional)" value="${esc(sg.role||"")}" style="margin-top:8px">
    <div class="muted" style="margin-top:8px">Sign in the box with a finger:</div>
    <canvas id="sgPad" width="600" height="220" style="width:100%;height:150px;border:1px solid var(--line);border-radius:10px;background:#fff;touch-action:none"></canvas>
    <div class="row" style="margin-top:10px"><button class="plain" id="sgClear">Clear</button><span class="grow"></span><button class="plain" id="sgCancel">Cancel</button><button class="plain" id="sgSave">Save</button></div>
    <p><button class="plain" id="sgNobody" style="width:100%">Nobody available to sign</button></p>`);
  const pad=$("#sgPad");let g=pad.getContext("2d"),drawing=false,inked=false;
  /* audit, 27 Dec: in landscape the pad was squashed and the ink landed off the finger; the pad now takes the
     size it is shown at (and again when the phone turns, while nothing is drawn) */
  const fit=()=>{if(inked)return;const b=pad.getBoundingClientRect(),d=window.devicePixelRatio||1;if(!b.width)return;
    pad.width=Math.round(b.width*d);pad.height=Math.round(b.height*d);g=pad.getContext("2d");g.lineWidth=3*d;g.lineCap="round";g.strokeStyle="#111"};
  fit();g.lineWidth=g.lineWidth||3;g.lineCap="round";g.strokeStyle="#111";
  const turned=()=>setTimeout(fit,250);window.addEventListener("resize",turned);
  const gone=new MutationObserver(()=>{if(!document.body.contains(pad)){window.removeEventListener("resize",turned);gone.disconnect()}});gone.observe(document.body,{childList:true,subtree:true});
  const at=e=>{const r=pad.getBoundingClientRect();return[(e.clientX-r.left)*pad.width/r.width,(e.clientY-r.top)*pad.height/r.height]};
  pad.onpointerdown=e=>{drawing=true;const[x,y]=at(e);g.beginPath();g.moveTo(x,y)};
  pad.onpointermove=e=>{if(!drawing)return;const[x,y]=at(e);g.lineTo(x,y);g.stroke();inked=true};
  pad.onpointerup=pad.onpointercancel=()=>{drawing=false};
  $("#sgClear").onclick=()=>{g.clearRect(0,0,pad.width,pad.height);inked=false};$("#sgCancel").onclick=closeSheet;
  /* 28 Dec (walkthrough): often nobody is on site to sign; that is recorded, with why, instead of a red cross */
  $("#sgNobody").onclick=()=>{openSheet(`<div class="big">Nobody available to sign</div>
      <input id="nsWhy" type="text" placeholder="Why (e.g. Nobody on site; site manager left at 4pm)" style="margin-top:8px">
      <div class="row" style="margin-top:10px"><span class="grow"></span><button class="plain" id="nsCancel">Cancel</button><button class="plain" id="nsOk">Save</button></div>`);
    $("#nsCancel").onclick=closeSheet;
    $("#nsOk").onclick=async()=>{const why=$("#nsWhy").value.trim();if(why.length<3){say("Say why nobody signed");return}
      results.nosign={why,engineer:engineer(),at:new Date().toISOString()};results.signature=null;await vSave();closeSheet();visitPage()}};
  $("#sgSave").onclick=async()=>{const client=$("#sgName").value.trim();if(client.length<2){say("Type the customer's full name");return}
    if(!inked){say("The customer signs in the box first");return}
    results.signature={client,role:$("#sgRole").value.trim(),at:new Date().toISOString(),image:pad.toDataURL("image/png")};delete results.nosign;await vSave();closeSheet();visitPage()}}

/* audit, 27 Dec: one page to look over before it goes, instead of a pop-up question. 28 Dec (walkthrough): only
   what matters is shown in red; devices left on a service can be put down as not due this visit in one tap; a
   call-out must say what was found and done */
function checkSheet(){const r=results,service=isService(job);
  const devLeft=service?job.systems.flatMap(y=>y.assets.filter(a=>!r.assets[a.id])):[],chkLeft=job.systems.flatMap(y=>y.checks.filter(c=>!r.checks[c.id])).length;
  const readable=job.systems.filter(hasReadings),hasRead=readable.some(y=>Object.keys((r.measured_sys||{})[y.id]||{}).length)||Object.keys(r.measured||{}).length>0||!!(r.readings||"").trim();
  const said=!!(r.summary||"").trim();
  const items=[];
  if(chkLeft)items.push([false,`${chkLeft} check${chkLeft===1?"":"s"} not done yet`]);
  if(devLeft.length)items.push([false,`${devLeft.length} device${devLeft.length===1?"":"s"} not tested yet`]);
  if(!chkLeft&&!devLeft.length&&(service||job.systems.some(y=>y.checks.length)))items.push([true,"Every check and device recorded"]);
  items.push([!!(r.signature||r.nosign),r.signature?`Signed by ${r.signature.client}`:r.nosign?`No signature: ${r.nosign.why}`:"Not signed by the customer"]);
  if(readable.length)items.push([hasRead,hasRead?"Readings recorded":"No readings recorded"]);
  if(!service)items.push([said,said?"What you found and did is written":"Say what you found and what you did"]);
  openSheet(`<div class="big">Check before you send</div><ul class="check" style="padding-left:18px">${items.map(([ok,w])=>`<li class="${ok?"":"no"}">${ok?"✓":"✕"} ${esc(w)}</li>`).join("")}</ul>
    ${devLeft.length?`<p><button class="plain" id="ckNotDue" style="width:100%">Mark the other ${devLeft.length} device${devLeft.length===1?"":"s"} "not due this visit"</button></p>`:""}
    ${visitSummary()}${chkLeft||devLeft.length?`<div class="muted" style="margin-top:8px">For anything not tested, go back and give the reason, or send it as it is.</div>`:""}
    <p><button class="primary go" id="ckSend">${chkLeft||devLeft.length?"Send it as it is":"Send to the office"}</button></p><p><button class="plain" id="ckBack" style="width:100%">Go back</button></p>`);
  $("#ckBack").onclick=closeSheet;
  if($("#ckNotDue"))$("#ckNotDue").onclick=async()=>{const at=new Date().toISOString();
    for(const a of devLeft)r.assets[a.id]={id:a.id,ref:a.ref,outcome:"not_tested",note:NOT_DUE,engineer:engineer(),at};await vSave();checkSheet()};
  $("#ckSend").onclick=()=>{if(!service&&!said){say("Say what you found and what you did, under the visit's notes",5000);return}closeSheet();finishVisit(true)}}
async function finishVisit(checked){const r=results,t=vTotals(job,r);
  if(!r.finished&&!checked)return checkSheet();
  if(!r.finished){
    /* review, 26 Dec: a critical defect means the system may be left not fully working: who on site was told, and when */
    if((r.defects||[]).some(d=>d.severity==="critical")&&!r.impaired)return impairedSheet();
    r.finished=true;r.left=new Date().toISOString();if(!r.arrived)r.arrived=r.left;await vSave()}
  await sendVisit()}

/* 29 Dec: went and couldn't get in: why, then straight to the office, which books it again */
function noAccessSheet(){let why="";
  openSheet(`<div class="big">Couldn't get in</div><div class="muted">The office is told now and books it again.</div>
    <div class="chips">${WHY_SHUT.map(t=>`<button class="chip" data-w="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    <textarea id="naNote" placeholder="Who you rang, what you tried, anything for next time (needed for Other)" style="margin-top:8px"></textarea>
    <div class="row" style="margin-top:10px"><span class="grow"></span><button class="plain" id="naCancel">Cancel</button><button class="plain" id="naSend">Tell the office</button></div>`);
  $("#sheet").querySelectorAll("[data-w]").forEach(c=>c.onclick=()=>{why=c.dataset.w;$("#sheet").querySelectorAll(".chip").forEach(x=>x.classList.toggle("on",x===c))});
  $("#naCancel").onclick=closeSheet;
  $("#naSend").onclick=async()=>{const note=$("#naNote").value.trim();
    if(!why||(why==="Other"&&!note)){say("Choose why"+(why==="Other"?" and say what":""));return}
    const now=new Date().toISOString(),r=results;r.no_access={why,note,at:now,engineer:engineer()};
    if(!r.arrived)r.arrived=now;r.left=now;r.finished=true;await vSave();closeSheet();visitPage();await sendVisit()}}

function impairedSheet(){
  openSheet(`<div class="big">System left not fully working</div><div class="muted">There's a critical defect, so the system may not work as it should. Record who on site you told, before you leave.</div>
    <input id="imWho" type="text" placeholder="Who you told (name and role)" style="margin-top:8px">
    <textarea id="imWhat" placeholder="What isn't working, and anything disabled or left on test (e.g. Zone 3 disabled; ARC told)" style="margin-top:8px"></textarea>
    <label class="row" style="margin-top:8px"><input type="checkbox" id="imOk"> <span>I told them the system may not protect the building fully until it's put right</span></label>
    <div class="row" style="margin-top:10px"><span class="grow"></span><button class="plain" id="imCancel">Cancel</button><button class="plain" id="imSave">Save and finish</button></div>`);
  $("#imCancel").onclick=closeSheet;
  $("#imSave").onclick=async()=>{const who=$("#imWho").value.trim();if(who.length<2){say("Say who you told");return}
    if(!$("#imOk").checked){say("Tick to say you told them");return}
    results.impaired={told:who,what:$("#imWhat").value.trim(),at:new Date().toISOString(),engineer:engineer()};
    await vSave();closeSheet();finishVisit(true)}}

/* the phone sends its whole visit each time it changes: a photo or signature the office already has goes once */
const sentOnce=(list,r)=>(list||[]).map(x=>x.photo&&(r.photosSent||[]).includes(x.id)?{...x,photo:""}:x);
function visitBody(r,id,j){return {format:VISIT_RESULTS,version:1,id,job:(j||job).job,engineer:engineer(),
    sent_at:new Date().toISOString(),checks:Object.values(r.checks),assets:Object.values(r.assets),defects:sentOnce(r.defects,r),declined:r.declined||[],parts:r.parts||[],extra:sentOnce(r.extra,r),readings:r.readings,measured:r.measured||{},measured_sys:r.measured_sys||{},nosign:r.nosign||null,
    /* an office app from before 29 Dec reads it as a note and leaves the job as it is, never as finished */
    ...(r.no_access?{no_access:r.no_access}:{}),summary:r.no_access?`Couldn't get in: ${r.no_access.why}${r.no_access.note?". "+r.no_access.note:""}`:r.summary,impaired:r.impaired||null,
    arrived:r.arrived,left:r.left,finished:!!r.finished&&!r.no_access,...(r.signature&&r.signatureSent!==r.signature.at?{signature:r.signature}:{})}}
/* once a set has reached the office: its photos and signature needn't go again */
function visitSent(r,body){r.photosSent=[...new Set([...(r.photosSent||[]),...[...(body.defects||[]),...(body.extra||[])].filter(x=>x.photo).map(x=>x.id)])];
  if(body.signature)r.signatureSent=body.signature.at}
async function sendVisit(asFile){const r=results;
  /* QA, 29 Dec: a cloud job can also go as a file (a contractor past their last day can't sign in again) */
  if(job.cloud&&!asFile){if(job.cloud.refused){say(REFUSED,9000);visitPage();return}
    if(!cget("account")){say("Sign in first (Back, then Sign in), or use Send as a file instead: everything is kept on this phone",7000);visitPage();return}
    try{const n=await sendCloud(job,r);say(n?"Sent to the office":"Everything is sent already");visitPage()}
    catch(e){if(/No such job/.test(e.message)){await closed(job,true);say(REFUSED,9000);visitPage();return}
      const out=!cget("account");say(out?"Not sent: "+e.message+". Kept on this phone: sign in again, or Send as a file instead.":"Not sent yet: "+e.message+". Kept on this phone; it goes when there's signal.",7000);if(out)visitPage()}return}
  const out=visitBody(r,crypto.randomUUID?crypto.randomUUID():"r"+Date.now());out.number=job.number;
  const name=`${job.number} ${job.site.name.replace(/[^\w\- ]+/g,"").slice(0,30)} - ${engineer().replace(/[^\w\- ]+/g,"")||"site"} - ${out.sent_at.slice(0,16).replace(/[:T]/g,"-")}.mdgresults`;
  const file=new File([JSON.stringify(out)],name,{type:"application/json"});
  const done=async()=>{r.sent=r.shared=out.sent_at;await vSave();visitPage()};
  try{if(navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file],title:`${PRODUCT} Site: ${job.number}`});await done();say("Shared. Check the office has it.",4000);return}}catch(e){if(e.name==="AbortError")return}
  const a=document.createElement("a");a.href=URL.createObjectURL(file);a.download=name;document.body.appendChild(a);a.click();a.remove();
  await done();say("Saved to Downloads. Email or message that file to the office.",5000)}
