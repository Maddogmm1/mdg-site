"use strict";
/* MDG Site. A job is opened from the .mdgsite file the office sends; every tick stays on this phone
   (IndexedDB) until it is sent back as a .mdgresults file. It records what the engineer says was done: it
   approves and certifies nothing. */
const PRODUCT=(document.querySelector("meta[name=product]")||{}).content||"MDG";document.title=PRODUCT+" Site";
document.getElementById("markName").textContent=PRODUCT;
const $=s=>document.querySelector(s), esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const REASONS=["Ceiling not ready","No access","Customer asked to leave it out","Wrong part on site","Other"];
/* 28 Dec (walkthrough): dates and times without the seconds */
function dt(iso){return iso?new Date(iso).toLocaleString([], {day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"}):""}
/* 28 Dec (walkthrough): the page reopens where the engineer was (the job, and the system on a visit) */
function remember(v){try{v?localStorage.setItem("mdg-site-open",JSON.stringify(v)):localStorage.removeItem("mdg-site-open")}catch(e){}}
function remembered(){try{return JSON.parse(localStorage.getItem("mdg-site-open")||"null")}catch(e){return null}}
let db=null, memory={jobs:{},results:{},keys:{}}, job=null, results=null, floorIdx=-1, view={s:1,x:0,y:0}, mode=null, pending=null;

/* ---------------------------------------------------------------- storage (IndexedDB, else memory) */
function openDb(){return new Promise(res=>{try{const r=indexedDB.open("mdg-site",2);
  r.onupgradeneeded=()=>{for(const n of ["jobs","results","keys"])if(!r.result.objectStoreNames.contains(n))r.result.createObjectStore(n)};
  r.onsuccess=()=>{db=r.result;res()};r.onerror=()=>res()}catch(e){res()}})}
/* audit, 27 Dec: a full phone said nothing and lost the tick; now it says so plainly and keeps it in the page */
let phoneFull=false;
function put(store,key,val){if(!db){memory[store][key]=val;return Promise.resolve()}
  return new Promise(res=>{let t;const full=e=>{memory[store][key]=val;phoneFull=true;
      say("This phone is full: free some space (photos, apps). What you've done is kept while this page stays open.",9000);showStatus();res()};
    try{t=db.transaction(store,"readwrite");t.objectStore(store).put(val,key)}catch(e){return full(e)}
    t.oncomplete=()=>{if(phoneFull){phoneFull=false;showStatus()}res()};
    t.onerror=t.onabort=ev=>{const e=t.error||(ev&&ev.target&&ev.target.error);if(ev&&ev.preventDefault)ev.preventDefault();full(e)}})}
function get(store,key){if(!db)return Promise.resolve(memory[store][key]);
  return new Promise(res=>{const r=db.transaction(store).objectStore(store).get(key);r.onsuccess=()=>res(r.result);r.onerror=()=>res(undefined)})}
function all(store){if(!db)return Promise.resolve(Object.values(memory[store]));
  return new Promise(res=>{const r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>res(r.result||[]);r.onerror=()=>res([])})}
function del(store,key){if(!db){delete memory[store][key];return Promise.resolve()}
  return new Promise(res=>{const t=db.transaction(store,"readwrite");t.objectStore(store).delete(key);t.oncomplete=res;t.onerror=res})}
function engineer(){try{return localStorage.getItem("mdg-site-engineer")||""}catch(e){return ""}}
function setEngineer(n){try{localStorage.setItem("mdg-site-engineer",n)}catch(e){}}
function say(t,ms=2600){const b=$("#banner");b.textContent=t;b.style.display="block";clearTimeout(say.t);say.t=setTimeout(()=>b.style.display="none",ms)}
/* 20 Dec: the message sits over the top of the page for a moment; a tap puts it away (it covered Sign out) */
$("#banner").onclick=()=>{clearTimeout(say.t);$("#banner").style.display="none"};

/* ---------------------------------------------------------------- results */
const itemsOf=r=>Object.values(r.items);
let office={};   /* what earlier results sent to the office said, carried in the job file */
function officeOf(j){const o={};for(const f of j.floors)for(const d of f.devices)if(d.done)o[d.id]=d.done;return o}
function stateOf(id){const it=results.items[id]||office[id];return it?it.kind:"todo"}
function counts(fl){const c={todo:0,fitted:0,not_fitted:0};for(const d of fl.devices)c[stateOf(d.id)]++;return c}
async function save(){results.updated=new Date().toISOString();await put("results",job.job,results);sendSoon()}
function record(dev,fl,kind,extra){const prev=results.items[dev.id]||{};
  results.items[dev.id]={id:dev.id,ref:dev.ref,type:dev.type_name,floor:fl.name,kind,at:new Date().toISOString(),
    engineer:engineer(),photo:extra.photo??prev.photo??"",note:extra.note??prev.note??"",reason:extra.reason||"",
    moved:(extra.moved??(kind==="fitted"?prev.moved:null))||null};return save()}

/* ---------------------------------------------------------------- the cloud (20 Dec) */
/* Opened from the company's cloud (its address ending /site/), the page signs in, makes this phone's key, gets the
   jobs the office sent to this phone and sends ticks back by itself whenever there is signal. Opened as a file or
   from a website, it works with files as before. All of it is sealed on this phone first: the cloud can't read
   a job or a tick, and this phone's key can't be read out of it. */
const CLOUD=location.pathname.startsWith("/site/")&&!!window.isSecureContext&&!!(window.crypto&&crypto.subtle)&&!!window.MDGCrypto;
function cget(k){try{return JSON.parse(localStorage.getItem("mdg-cloud-"+k)||"null")}catch(e){return null}}
function cset(k,v){try{v==null?localStorage.removeItem("mdg-cloud-"+k):localStorage.setItem("mdg-cloud-"+k,JSON.stringify(v))}catch(e){}}
async function sha256hex(b){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),x=>x.toString(16).padStart(2,"0")).join("")}
/* audit, 27 Dec: a cloud call on a weak signal could hang for minutes; now it gives up and says why */
async function timed(path,opts,ms){const c=new AbortController(),t=setTimeout(()=>c.abort(),ms);
  try{return await fetch(path,{...opts,signal:c.signal})}
  catch(e){if(e.name==="AbortError")throw new Error(`No answer after ${Math.round(ms/1000)} seconds. The signal may be weak: try again.`);
    throw new Error(navigator.onLine?"Couldn't reach the office's server. Try again.":"No signal. Try again when you have some.")}
  finally{clearTimeout(t)}}
async function api(method,path,{body,raw}={}){const a=cget("account"),h={};if(a)h.Authorization="Bearer "+a.token;let data;
  if(body){h["Content-Type"]="application/json";data=JSON.stringify(body)}
  else if(raw){h["Content-Type"]="application/octet-stream";h["X-Content-SHA256"]=await sha256hex(raw);data=raw}
  const r=await timed(path,{method,headers:h,body:data,cache:"no-store"},raw?45000:20000);
  if(r.status===401&&a){cset("account",null);throw new Error("Please sign in again")}
  if(!r.ok){let d="";try{d=(await r.json()).detail}catch(e){}
    /* 29 Dec: signed in but never past the starting password (an earlier version let that sheet be tapped away) */
    if(a&&/^Choose your own password/.test(d)&&!path.endsWith("/password")){cset("account",null);throw new Error("Sign in again with your starting password, then choose your own")}
    throw new Error(typeof d==="string"&&d?d:`The office's server wouldn't accept that (${r.status}). Tell the office.`)}
  return r}
function phoneId(){let id=cget("phone");if(!id){id="p-"+crypto.randomUUID();cset("phone",id)}return id}
async function phoneKey(){let k=await get("keys","phone");if(!k){const m=await MDGCrypto.makePhoneKey();k={privateKey:m.privateKey,publicRaw:m.publicRaw,public:m.public};await put("keys","phone",k)}return k}
/* 29 Dec: a password typed with thumbs can be looked at; the welcome email's link carries the username (never the password) */
function pwBox(id,words,auto){return `<div class="row" style="margin-top:8px"><input id="${id}" type="password" placeholder="${words}" autocomplete="${auto}" autocapitalize="none" class="grow"><button class="plain" data-show="${id}" aria-label="Show what's typed">Show</button></div>`}
function wireShow(){document.querySelectorAll("[data-show]").forEach(b=>b.onclick=()=>{const i=$("#"+b.dataset.show),on=i.type==="password";i.type=on?"text":"password";b.textContent=on?"Hide":"Show"})}
function linkName(){try{const n=decodeURIComponent(location.hash.slice(1));return /^[\w.@+\-]{2,120}$/.test(n)?n:""}catch(e){return ""}}
function accountCard(){const a=cget("account");
  if(!a)return `<div class="card" id="signin"><div class="big">Sign in</div><div class="muted">With the username and password your manager gave you. You stay signed in while you use it at least once a month.</div>
    <input id="login" type="text" placeholder="Username" autocomplete="username" autocapitalize="none" value="${esc(linkName())}" style="margin-top:8px">
    ${pwBox("pw","Password","current-password")}
    <input id="code" type="text" inputmode="numeric" placeholder="Two-step code" class="hide" style="margin-top:8px">
    <button class="primary" id="signinBtn" style="margin-top:10px">Sign in</button></div>`;
  const when=cget("synced");
  return `<div class="card"><div class="row"><div class="grow"><div class="big">${esc(a.name)}</div><div class="muted">${esc(a.org)}${when?" · checked for jobs "+esc(new Date(when).toLocaleTimeString()):""}</div>${cget("phonecheck")?`<div class="muted" id="phonecheck">Phone code: ${esc(cget("phonecheck"))}</div>`:""}${cget("waiting")?`<div id="waiting"><b>Waiting for the office to approve this phone.</b> Read the phone code above to the office. Jobs arrive once they approve this phone.</div>`:""}</div>
    <button class="plain" id="signout">Sign out</button></div><button class="plain" id="sync" style="width:100%;margin-top:10px">Check for new jobs</button></div>`}
function wireAccount(){wireShow();if($("#signinBtn")){$("#signinBtn").onclick=signIn;$("#pw").onkeydown=e=>e.key==="Enter"&&signIn()}
  if($("#signout"))$("#signout").onclick=()=>{if(!confirm("Sign out on this phone? Jobs and ticks stay on it; ticks not yet sent go when you sign in again."))return;cset("account",null);home()};
  if($("#sync"))$("#sync").onclick=async()=>{await syncJobs(false);home()}}
async function signIn(){const login=$("#login").value.trim(),pw=$("#pw").value,code=$("#code").value.trim();
  if(!login||!pw){say("Type your username and password");return}
  $("#signinBtn").disabled=true;say("Signing in…",10000);
  try{const r=await timed("/v1/auth/sign-in",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",
      body:JSON.stringify({login,password:await MDGCrypto.signInKey(pw,login),code,device:"Phone"})},20000);
    if(r.headers.get("X-Signin-Need")==="code"){$("#code").classList.remove("hide");$("#code").focus();throw new Error((await r.json()).detail)}
    if(!r.ok){let d="";try{d=(await r.json()).detail}catch(e){}throw new Error(typeof d==="string"&&d?d+(/don't match/.test(d)?". Forgotten it? Ask the office for a new starting password":""):"Couldn't sign in. Check the username and password, or ask the office.")}
    const g=await r.json();$("#banner").style.display="none";
    if((g.user.roles||[]).join()!=="engineer")throw new Error(PRODUCT+" Site is for engineers. Office staff use "+PRODUCT+" Office on the computer.");
    cset("account",{token:g.token,name:g.user.name,login:g.user.login,org:g.organisation.name,...(g.must_change?{must:true}:{})});setEngineer(g.user.name);
    if(g.must_change){choosePassword(pw);return}
    await afterSignIn()}
  catch(e){say(e.message,6000);if($("#signinBtn"))$("#signinBtn").disabled=false}}
function choosePassword(start){openSheet(`<div class="big">Choose your own password</div><div class="muted">12 or more characters. A few words together is easy to remember.</div>
    ${pwBox("np1","New password","new-password")}
    ${pwBox("np2","New password again","new-password")}
    <div class="row" style="margin-top:10px"><span class="grow"></span><button class="plain" id="npOk">Save</button></div>`);
  sheetStays=true;wireShow();       /* 29 Dec: tapped away, the phone looked signed in and never got a job */
  $("#npOk").onclick=async()=>{const a=$("#np1").value,acc=cget("account");
    if(a!==$("#np2").value){say("The two passwords are different");return}
    const prob=MDGCrypto.passwordProblem(a,acc.login,acc.name);if(prob){say(prob,6000);return}
    try{await api("POST","/v1/auth/password",{body:{current:await MDGCrypto.signInKey(start,acc.login),new:await MDGCrypto.signInKey(a,acc.login)}});
      delete acc.must;cset("account",acc);closeSheet();say("Password saved");await afterSignIn()}catch(e){say(e.message,6000)}}}
async function afterSignIn(){const k=await phoneKey();cset("phonecheck",await MDGCrypto.fingerprint(k.publicRaw));
  await api("PUT","/v1/site/phone",{body:{phone:phoneId(),public:k.public,name:(navigator.userAgentData&&navigator.userAgentData.platform)||"Phone"}});
  await syncJobs(false);home()}
let syncing=false;
const signedIn=()=>{const a=cget("account");return !!a&&!a.must};
async function syncJobs(quiet){if(!CLOUD||!signedIn()||syncing||!navigator.onLine)return;syncing=true;
  try{const k=await phoneKey();
    const got=await (await api("GET","/v1/site/my-jobs?phone="+encodeURIComponent(phoneId()))).json(),list=got.jobs;
    const wasWaiting=cget("waiting");cset("waiting",got.approved===false);if(!!wasWaiting!==(got.approved===false))home();
    const have=new Set((await all("jobs")).map(j=>j.job)),live=new Set(list.map(j=>j.job));let n=0;
    const gone=new Set(cget("removed")||[]);
    for(const j of list){if(have.has(j.job)||gone.has(j.job))continue;
      const raw=await MDGCrypto.openSealed(k.privateKey,k.publicRaw,j.sealed,MDGCrypto.jobContext(j.org,j.job));
      const blob=new Uint8Array(await (await api("GET","/v1/site/jobs/"+encodeURIComponent(j.job)+"/pack")).arrayBuffer());
      const p=JSON.parse(new TextDecoder().decode(await MDGCrypto.openBlob(MDGCrypto.JOB_MAGIC,raw,blob,MDGCrypto.jobAad(j.org,j.job))));
      if((p.format!=="mdg-site-pack"&&p.format!==VISIT)||p.job!==j.job)throw new Error("A job from the cloud isn't what it says");
      if(p.version>1)throw new Error("A job comes from a newer "+PRODUCT+": reload this page");
      p.cloud={org:j.org};await put("keys","job:"+j.job,await MDGCrypto.jobKey(raw));await put("jobs",p.job,p);
      if(!await get("results",p.job))await put("results",p.job,isVisit(p)?visitBlank():{format:"mdg-site-results",items:{}});n++}
    for(const j of await all("jobs"))if(j.cloud&&!live.has(j.job)&&!j.cloud.finished)await closed(j);
    cset("synced",new Date().toISOString());if(n&&!quiet)say(n===1?"A new job from the office":n+" new jobs from the office");
  }
  catch(e){if(!quiet)say(e.message,6000)}finally{syncing=false}
  await sendAll(true)}
async function sendCloud(j,r){const since=r.cloudSent||"";
  if(!r.pending&&isVisit(j)){if(!r.updated||(since&&r.updated<=since))return 0;   /* a visit goes whole, each time it changed */
    const id=crypto.randomUUID();r.pending={id,upto:r.updated,msgs:[],body:visitBody(r,id,j)};await put("results",j.job,r)}
  if(!r.pending){const items=itemsOf(r).filter(i=>!since||i.at>since),messages=(r.messages||[]).filter(m=>!m.sent);
    const ho=r.handover&&!r.handover.sent?r.handover:null;
    if(!items.length&&!messages.length&&!ho)return 0;
    r.pending={id:crypto.randomUUID(),upto:items.reduce((a,i)=>i.at>a?i.at:a,since),msgs:messages.map(m=>m.id),
      body:{format:"mdg-site-results",version:1,job:j.job,project_id:j.project_id,project:j.project,revision:j.revision,
        engineer:engineer(),sent_at:new Date().toISOString(),items,...(messages.length?{messages}:{}),...(ho?{handover:ho}:{})}};
    await put("results",j.job,r)}
  const p=r.pending,key=await get("keys","job:"+j.job);
  const blob=await MDGCrypto.sealBlob(MDGCrypto.RESULTS_MAGIC,key,new TextEncoder().encode(JSON.stringify(p.body)),MDGCrypto.resultsAad(j.cloud.org,j.job,p.id));
  await api("PUT","/v1/site/jobs/"+encodeURIComponent(j.job)+"/results/"+p.id,{raw:blob});
  r.cloudSent=p.upto;for(const m of r.messages||[])if(p.msgs.includes(m.id))m.sent=true;r.sent=new Date().toISOString();
  if(p.body.format===VISIT_RESULTS)visitSent(r,p.body);
  if(p.body.handover&&r.handover&&r.handover.at===p.body.handover.at)r.handover.sent=true;delete r.pending;
  await put("results",j.job,r);return p.body.format===VISIT_RESULTS?1:p.body.items.length+(p.body.messages||[]).length+(p.body.handover?1:0)}
/* 29 Dec: the office closed the job (a workmate pressed Finished, or the job was invoiced). What's on this phone still
   goes; only when the cloud won't take it does the job say so and offer a file. It used to sit here for ever */
async function closed(j,refused){j.cloud={...j.cloud,finished:true,closedAt:j.cloud.closedAt||new Date().toISOString(),...(refused?{refused:true}:{})};
  if(job&&job.job===j.job)job.cloud=j.cloud;await put("jobs",j.job,j)}
const REFUSED="The office closed this job before all your work reached them. Use Send as a file, then tell the office.";
let sendTimer=null, sending=false;
function sendSoon(){if(!CLOUD||!signedIn())return;clearTimeout(sendTimer);sendTimer=setTimeout(()=>sendAll(true),3000)}
async function sendAll(quiet){if(!CLOUD||!signedIn()||!navigator.onLine||sending)return 0;sending=true;let n=0,failed=false;
  try{for(const j of await all("jobs")){if(!j.cloud||j.cloud.refused)continue;const r=(job&&job.job===j.job)?results:await get("results",j.job);if(!r||(j.cloud.finished&&!unsent(r)))continue;
      try{n+=await sendCloud(j,r)}
      catch(e){if(!/No such job/.test(e.message))throw e;await closed(j,true)}}
    if(n&&!quiet)say("Sent to the office")}
  catch(e){failed=true;lastSendError={msg:e.message,at:new Date().toISOString()};
    if(!quiet)say("Not sent yet: "+e.message+". Kept on this phone; it goes when there's signal.",6000)}
  finally{sending=false;if(!failed)lastSendError=null;showStatus()}return n}
let lastSendError=null;
/* audit, 27 Dec: one line, always there on a job, saying where your work is */
function hhmm(iso){return iso?new Date(iso).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}):""}
function showStatus(){const el=$("#status");if(!el)return;
  const r=typeof results!=="undefined"?results:null,open=typeof job!=="undefined"&&job&&r;
  if(!open){el.classList.add("hide");return}
  let t="",cls="",retry=false;const waiting=unsent(r);
  if(phoneFull){t="⚠ Phone full: free some space. Your work is kept only while this page stays open.";cls="bad"}
  else if(job.cloud){if(job.cloud.refused&&waiting){t=r.shared?`Shared as a file at ${hhmm(r.shared)}. Check the office has it.`:REFUSED;cls=r.shared?"":"bad"}
    else if(job.cloud.finished&&!waiting)t="The office has finished this job.";
    else if(!cget("account")){t="Kept on this phone · sign in to send it";cls="bad"}
    else if(lastSendError&&waiting){t=`Couldn't send at ${hhmm(lastSendError.at)} (${lastSendError.msg}) · kept on this phone`;cls="bad";retry=true}
    else if(waiting)t=navigator.onLine?"Kept on this phone · sending…":"No signal · kept on this phone, it goes when there's signal";
    else if(r.sent){t=`✓ All sent at ${hhmm(r.sent)}`;cls="ok"}
    else t="Kept on this phone"}
  else t=r.sent?`Kept on this phone · last shared at ${hhmm(r.sent)}`:"Kept on this phone · not sent yet";
  $("#statusText").textContent=t;el.className="status"+(cls?" "+cls:"");$("#statusTry").classList.toggle("hide",!retry)}
$("#statusTry").onclick=async()=>{await sendAll(false);showStatus()};
window.addEventListener("online",()=>showStatus());window.addEventListener("offline",()=>showStatus());
function unsent(r){if(!r)return 0;if(r.format===VISIT_RESULTS)return r.updated&&(!r.cloudSent||r.updated>r.cloudSent)?1:0;const since=r.cloudSent||"";return itemsOf(r).filter(i=>!since||i.at>since).length+(r.messages||[]).filter(m=>!m.sent).length+(r.handover&&!r.handover.sent?1:0)}
/* 28 Dec (walkthrough): back in signal, what was done offline goes even if looking for new jobs fails */
if(CLOUD){window.addEventListener("online",()=>{sendAll(true);syncJobs(true)});
  document.addEventListener("visibilitychange",()=>document.visibilityState==="visible"&&syncJobs(true));
  setInterval(()=>syncJobs(true),120000)}

/* ---------------------------------------------------------------- screens */
async function home(){job=null;floorIdx=-1;closeSheet();showStatus();if(typeof vplan!=="undefined"){vplan=null;vsys=-1}showPlan(false);$("#back").classList.add("hide");$("#send").classList.add("hide");$("#mark").classList.remove("hide");
  $("#title").textContent="Site";const jobs=await all("jobs");const m=$("#main");
  let h=CLOUD?accountCard():`<div class="card"><div class="big">Your name</div><div class="muted">It goes on everything you record.</div>
    <input id="eng" type="text" placeholder="Your name" value="${esc(engineer())}" autocomplete="name"></div>`;
  /* 29 Dec: in the order of the day, not of the jobs' internal numbers; what's finished is folded away */
  const groups={today:[],late:[],next:[],none:[],done:[]};
  for(const j of jobs){const r=await get("results",j.job)||(isVisit(j)?visitBlank():{items:{}});groups[whenGroup(j,r)].push([j,r])}
  for(const k in groups)groups[k].sort((a,b)=>String(a[0].starts_at||"").localeCompare(String(b[0].starts_at||""))||String(a[0].project||a[0].number||"").localeCompare(String(b[0].project||b[0].number||"")));
  groups.done.reverse();
  const card=(j,r)=>{if(isVisit(j))return visitCard(j,r);const st={...officeOf(j)};for(const i of itemsOf(r))if(i.kind!=="added")st[i.id]=i;
    const ds=Object.values(st),done=ds.length,nf=ds.filter(i=>i.kind==="fitted").length,nx=ds.filter(i=>i.kind==="not_fitted").length;
    return `<div class="card"><div class="row"><div class="grow"><div class="big">${esc(j.project)}</div>
      <div class="muted">${[j.site,"design revision "+j.revision,done+" of "+j.devices+" done",j.cloud?(unsent(r)?unsent(r)+" not sent yet":j.cloud.finished?"finished by the office":itemsOf(r).length?"all sent":""):""].filter(Boolean).map(esc).join(" · ")}</div></div>
      <button class="plain" data-open="${esc(j.job)}">Open</button></div>
      ${bar(j.devices,nf,nx)}${removeLink(j)}</div>`};
  for(const [k,words] of [["today","Today"],["late","Earlier, not finished"],["next","Coming up"],["none","No date yet"]]){if(!groups[k].length)continue;
    if(jobs.length>1)h+=`<h2 class="when">${words}</h2>`;h+=groups[k].map(x=>card(...x)).join("")}
  if(groups.done.length)h+=`<details id="doneJobs"${jobs.length===groups.done.length?" open":""}><summary>Finished (${groups.done.length})</summary>${groups.done.map(x=>card(...x)).join("")}</details>`;
  if(CLOUD&&!jobs.length&&cget("account"))h+=`<p class="muted">No jobs sent to this phone yet. They appear here when the office sends one.</p>`;
  h+=CLOUD?`<label class="plain" for="packIn" style="display:block;text-align:center">Open a job from a file</label><input id="packIn" type="file" class="hide">`:`<label class="primary" for="packIn">Open a job from the office</label><input id="packIn" type="file" class="hide">
    <p class="muted">The office sends the job as a file ending <b>.mdgsite</b>.${/iPhone|iPad|iPod/.test(navigator.userAgent)?" Save the file to Files first, then choose it here with <b>Choose File</b>.":""} Your work stays on this phone until you send it.</p>
    ${db?"":'<p class="notice">This browser is not keeping data between visits: send results before you close it.</p>'}`;
  h+=`<p class="muted" id="version" style="text-align:center;font-size:13px">Version ${SITE_VERSION} · <button class="plain" id="tellOffice" style="min-height:0;padding:4px 8px;font-size:13px">Report a problem with this app</button></p>`;
  // 21 Dec (the owner: engineers "get straight to business"): how to put the page on the home screen. 28 Dec
  // (walkthrough): one notice, not two, with the steps for this kind of phone; it stays while the phone may
  // clear the page's data, otherwise it goes once seen
  const standalone=(window.matchMedia&&matchMedia("(display-mode: standalone)").matches)||navigator.standalone;
  let seen="1";try{seen=localStorage.getItem("mdg-site-home-hint")}catch(e){}
  const atRisk=db&&keptSafe===false;
  if(!standalone&&(!seen||atRisk)){const ios=/iPhone|iPad|iPod/.test(navigator.userAgent);
    h=`<div class="notice" id="homeHint">Add ${PRODUCT} Site to your home screen: ${ios?"tap <b>Share</b>, then <b>Add to Home Screen</b>":"open the browser's <b>⋮</b> menu, then <b>Add to Home screen</b>"}. It then opens like an app and keeps your work safely until it's sent.${atRisk?"":'<p style="margin:8px 0 0"><button class="plain" id="homeHintOk">Got it</button></p>'}</div>`+h}
  m.innerHTML=h;
  if($("#homeHintOk"))$("#homeHintOk").onclick=()=>{try{localStorage.setItem("mdg-site-home-hint","1")}catch(e){}$("#homeHint").remove()};
  if($("#eng"))$("#eng").onchange=e=>setEngineer(e.target.value.trim());
  if($("#tellOffice"))$("#tellOffice").onclick=tellOffice;
  if(CLOUD)wireAccount();
  $("#packIn").onchange=e=>e.target.files[0]&&loadPack(e.target.files[0]);
  m.querySelectorAll("[data-open]").forEach(b=>b.onclick=()=>openJob(b.dataset.open));
  m.querySelectorAll("[data-remove]").forEach(b=>b.onclick=async()=>{const r=await get("results",b.dataset.remove),jj=jobs.find(x=>x.job===b.dataset.remove)||{};
    /* review, 26 Dec: a file shared from this phone may never have reached the office, so it always asks first;
       through the cloud only what has really gone counts as sent */
    const has=r&&(Object.keys(r.items||{}).length||Object.keys(r.assets||{}).length||Object.keys(r.checks||{}).length||(r.defects||[]).length||r.handover||r.signature||r.readings||r.summary||r.finished);
    if(has){const msg=jj.cloud?(unsent(r)?"Some of this job hasn't reached the office yet. Remove it from this phone anyway?":"Everything has reached the office. Remove the job from this phone?")
        :r.sent?`The results were shared from this phone on ${new Date(r.sent).toLocaleString()}, but the phone can't tell whether the office got the file. Only remove it once the office says they have it. Remove now?`
        :"These results have not been shared yet. Remove them from this phone anyway?";
      if(!confirm(msg))return}
    const was=await get("jobs",b.dataset.remove);if(was&&was.cloud)cset("removed",[...(cget("removed")||[]),b.dataset.remove].slice(-200));
    await del("jobs",b.dataset.remove);await del("results",b.dataset.remove);await del("keys","job:"+b.dataset.remove);home()});
}
const removeLink=j=>`<div style="text-align:right"><button class="link" data-remove="${esc(j.job)}">Remove from this phone</button></div>`;
function whenGroup(j,r){const sent=!j.cloud||!unsent(r);
  if(sent&&((j.cloud&&j.cloud.finished)||(isVisit(j)&&r.finished&&(j.cloud||r.sent))))return "done";
  const d=j.starts_at?new Date(j.starts_at):null;if(!d||isNaN(d))return "none";
  const day=x=>new Date(x.getFullYear(),x.getMonth(),x.getDate()).getTime(),a=day(d),b=day(new Date());return a===b?"today":a<b?"late":"next"}
/* 29 Dec: a job the office has closed, with everything sent, goes from the phone by itself after 14 days */
async function tidy(){const old=new Date(Date.now()-14*864e5).toISOString();
  for(const j of await all("jobs")){if(!j.cloud||!j.cloud.finished||!(j.cloud.closedAt<old)||(job&&job.job===j.job))continue;
    if(unsent(await get("results",j.job)))continue;await del("jobs",j.job);await del("results",j.job);await del("keys","job:"+j.job)}}
/* one letter for the kind of device, so a plan can be read before zooming in */
function mark(t){t=String(t||"").toLowerCase();for(const [w,m] of [["call point","C"],["multi","M"],["heat","H"],["smoke","S"],["beam","B"],["aspirat","A"],["sounder","♪"],["vad","♪"],["beacon","♪"],["bell","♪"],["interface","I"],["module","I"],["panel","P"]])if(t.includes(w))return m;return (t.match(/[a-z]/)||["•"])[0].toUpperCase()}
const MARKS="S smoke · H heat · M multi · C call point · ♪ sounder";
function bar(n,f,x){return `<div class="bar" aria-hidden="true"><i style="width:${100*f/n}%;background:var(--go)"></i><i style="width:${100*x/n}%;background:var(--stop)"></i></div>`}
async function loadPack(file){try{let p;
    // 28 Dec (breaking tests): a damaged or wrong file said the parser's words ("Unexpected token...")
    // 28 Dec (walkthrough): a photo or PDF chosen by mistake said the download was to blame
    const NOT_JOB="That isn't a job file. Job files end .mdgsite: look in Files or Downloads.";
    try{p=JSON.parse(await file.text())}catch(_){throw new Error(/\.mdgsite$/i.test(file.name||"")?"It isn't a whole job file: it may not have finished downloading. Ask the office to send it again.":NOT_JOB)}
    if(!p||typeof p!=="object"||Array.isArray(p))throw new Error(NOT_JOB);
    if(p.format===VISIT)return await loadVisit(p);
    if(p.format!=="mdg-site-pack")throw new Error(NOT_JOB);
    if(p.version>1)throw new Error(NEWER);
    await put("jobs",p.job,p);if(!await get("results",p.job))await put("results",p.job,{format:"mdg-site-results",items:{}});
    say(`${p.project}: ${p.devices} devices on ${p.floors.length} floor plans`);openJob(p.job)}
  catch(e){openSheet(`<div class="big">That file couldn't be opened</div><p>${esc(e.message)}</p><p><button class="primary" id="fileOk">OK</button></p>`);$("#fileOk").onclick=closeSheet}}
const NEWER="This job needs a newer version of "+PRODUCT+" Site. Close it, open it again with signal, then try the file again.";
/* 28 Dec (walkthrough): a job isn't opened without the engineer's name: the app's own sheet, not the browser's
   prompt (which could be cancelled, leaving results with nobody's name on them) */
function askName(then){openSheet(`<div class="big">Your name</div><div class="muted">It goes on everything you record.</div>
    <input id="nmIn" type="text" autocomplete="name" placeholder="Your name" style="margin-top:8px"><p><button class="primary" id="nmOk">Save</button></p>`);
  $("#nmOk").onclick=()=>{const n=$("#nmIn").value.trim();if(n.length<2){say("Type your name");return}setEngineer(n);if($("#eng"))$("#eng").value=n;closeSheet();then()}}
async function openJob(id,sys){if(!engineer())return askName(()=>openJob(id,sys));
  job=await get("jobs",id);if(!job)return home();setTimeout(showStatus,0);remember({job:id});
  if(isVisit(job)){results=await get("results",id)||visitBlank();return sys>=0&&job.systems[sys]?systemPage(sys):visitPage()}
  office=officeOf(job);results=await get("results",id)||{format:"mdg-site-results",items:{}};
  floors()}
function floors(){floorIdx=-1;showPlan(false);$("#back").classList.remove("hide");$("#mark").classList.add("hide");$("#send").classList.remove("hide");$("#send").textContent=job.cloud&&job.cloud.refused?"Send as a file":"Send results";$("#title").textContent=job.project;
  let h=`<div class="muted" style="margin-bottom:10px">${[job.site,"design revision "+job.revision].filter(Boolean).map(esc).join(" · ")}</div><div class="list">`;
  job.floors.forEach((f,i)=>{const c=counts(f);h+=`<button class="floor" data-f="${i}"><div class="row"><div class="grow"><div class="big">${esc(f.name)}</div>
    <div class="muted">${c.fitted} fitted · ${c.not_fitted} not fitted · ${c.todo} to do</div></div><span aria-hidden="true">›</span></div>${bar(f.devices.length,c.fitted,c.not_fitted)}</button>`});
  const added=itemsOf(results).filter(i=>i.kind==="added").length;
  h+=`</div>${added?`<p class="muted">${added} device(s) added that were not on the design: the office decides on them.</p>`:""}`;
  const ho=results.handover;
  h+=`<button class="jobnotes" id="handoverBtn"><div class="row"><div class="grow"><div class="big">Customer's signature</div><div class="muted">${ho?`Signed by ${esc(ho.client)} ${esc(dt(ho.at))}${ho.sent?" · sent":" · not sent yet"}`:"For the handover: the customer signs to say they've received it"}</div></div><span aria-hidden="true">›</span></div></button>`;
  if(job.notes_enabled){const n=(job.messages||[]).length+(results.messages||[]).length;
    h=`<button class="jobnotes" id="notesBtn"><div class="row"><div class="grow"><div class="big">Job notes</div><div class="muted">${n?`${n} note${n===1?"":"s"}`:"None yet"} · from the office and from site</div></div><span aria-hidden="true">›</span></div></button>`+h}
  $("#main").innerHTML=h;$("#main").querySelectorAll("[data-f]").forEach(b=>b.onclick=()=>floor(+b.dataset.f));
  if($("#notesBtn"))$("#notesBtn").onclick=notesSheet;
  $("#handoverBtn").onclick=handoverSheet}

/* ---------------------------------------------------------------- the client's signature (20 Dec) */
/* At handover the client signs on the phone to say they've received the system and its handover. It goes back
   with the ticks, and the office's app puts it in the handover pack. It records receipt: it approves nothing. */
function handoverSheet(){const ho=results.handover||{};
  openSheet(`<div class="big">Customer's signature</div>
    <div class="muted">The customer signs to confirm they've received the system and its handover today. It isn't approval of the work.</div>
    <input id="hoName" type="text" placeholder="Customer's full name" value="${esc(ho.client||"")}" style="margin-top:8px">
    <input id="hoRole" type="text" placeholder="Their role or company (optional)" value="${esc(ho.role||"")}" style="margin-top:8px">
    <div class="muted" style="margin-top:8px">Sign in the box with a finger:</div>
    <canvas id="hoPad" width="600" height="220" style="width:100%;height:150px;border:1px solid var(--line);border-radius:10px;background:#fff;touch-action:none"></canvas>
    <div class="row" style="margin-top:10px"><button class="plain" id="hoClear">Clear</button><span class="grow"></span><button class="plain" id="hoCancel">Cancel</button><button class="plain" id="hoSave">Save</button></div>`);
  const pad=$("#hoPad"),g=pad.getContext("2d");let drawing=false,inked=false;
  g.lineWidth=3;g.lineCap="round";g.lineJoin="round";g.strokeStyle="#111";
  const at=e=>{const r=pad.getBoundingClientRect();return[(e.clientX-r.left)*pad.width/r.width,(e.clientY-r.top)*pad.height/r.height]};
  pad.onpointerdown=e=>{drawing=true;pad.setPointerCapture&&pad.setPointerCapture(e.pointerId);const[x,y]=at(e);g.beginPath();g.moveTo(x,y)};
  pad.onpointermove=e=>{if(!drawing)return;const[x,y]=at(e);g.lineTo(x,y);g.stroke();inked=true};
  pad.onpointerup=pad.onpointercancel=()=>{drawing=false};
  $("#hoClear").onclick=()=>{g.clearRect(0,0,pad.width,pad.height);inked=false};
  $("#hoCancel").onclick=closeSheet;
  $("#hoSave").onclick=async()=>{const client=$("#hoName").value.trim();
    if(client.length<2){say("Type the customer's full name");return}
    if(!inked){say("The customer signs in the box first");return}
    results.handover={client,role:$("#hoRole").value.trim(),at:new Date().toISOString(),engineer:engineer(),signature:pad.toDataURL("image/png")};
    await save();closeSheet();say("Signature kept: it goes with your results");floors()}}

/* ---------------------------------------------------------------- job notes (Enterprise) */
/* The office's notes come in the job file; notes written here go back with the results. Nothing is edited
   or deleted once sent: a correction is a new note. */
function notesSheet(){const mine=(results.messages||[]).map(m=>({...m,mine:true})),all=[...(job.messages||[]),...mine].sort((a,b)=>String(b.at).localeCompare(String(a.at)));
  let photo="";
  openSheet(`<div class="big">Job notes</div><div class="muted">Your notes go to the office with your results.</div>
    <textarea id="msg" placeholder="Write a note for the office"></textarea>
    <input id="msgDev" placeholder="About a device (optional), e.g. SD-014" style="width:100%;font-size:16px;padding:10px;border:1px solid var(--line);border-radius:10px;margin-top:8px">
    <div class="row" style="margin-top:10px"><button class="plain" id="msgPhoto">Add a photo</button><span class="grow"></span><button class="plain" id="msgAdd">Add the note</button></div>
    <div id="msgList" style="margin-top:12px">${all.length?all.map(m=>`<div style="border-top:1px solid var(--line);padding:10px 0">
      <div class="muted">${esc(dt(m.at))} · ${esc(m.by||"")} ${m.mine?(m.sent?"(sent)":"(not sent yet)"):m.source==="site"?"(site)":"(office)"}${m.device?" · "+esc(m.device):""}</div>
      <div>${esc(m.text)}</div>${m.photo?`<img class="photo" src="${m.photo}" alt="Photo with the note">`:""}</div>`).join(""):`<p class="muted">No notes yet.</p>`}</div>
    <div class="row" style="margin-top:10px"><span class="grow"></span><button class="plain" id="close">Done</button></div>`);
  $("#msgPhoto").onclick=()=>takePhoto(ph=>{photo=ph;$("#msgPhoto").textContent="Photo added ✓"});
  $("#msgAdd").onclick=async()=>{const text=$("#msg").value.trim();if(!text&&!photo){say("Write the note first");return}
    results.messages=results.messages||[];results.messages.push({id:"m"+Date.now(),at:new Date().toISOString(),by:engineer(),text,device:$("#msgDev").value.trim().toUpperCase(),photo});
    await save();say("Note kept: it goes with your results");notesSheet();floors()};
  $("#close").onclick=closeSheet}

/* ---------------------------------------------------------------- the plan */
function showPlan(on){$("#plan").classList.toggle("hide",!on);$("#tools").classList.toggle("hide",!on);$("#legend").classList.toggle("hide",!on);$("#main").classList.toggle("hide",on)}
function floor(i){floorIdx=i;const f=job.floors[i];$("#title").textContent=f.name;showPlan(true);mode=null;
  const img=$("#img");img.onload=()=>{const W=img.naturalWidth,H=img.naturalHeight,pl=$("#plan");
    $("#pins").setAttribute("width",W);$("#pins").setAttribute("height",H);
    const s=Math.min(pl.clientWidth/W,pl.clientHeight/H);view={s,x:(pl.clientWidth-W*s)/2,y:(pl.clientHeight-H*s)/2};apply();draw()};
  img.src=f.image}
function apply(){$("#stage").style.transform=`translate(${view.x}px,${view.y}px) scale(${view.s})`;if(window.visitDraw&&typeof vplan!=="undefined"&&vplan)return visitDraw();draw()}
function draw(){if(floorIdx<0)return;const f=job.floors[floorIdx],r=Math.max(7,13/view.s),sw=Math.max(1,2/view.s),fs=Math.max(8,12/view.s);let s="";
  for(const d of f.devices){const st=stateOf(d.id),it=results.items[d.id];const c={todo:"#475467",fitted:"#1B7F3B",not_fitted:"#B42318"}[st];
    if(it&&it.moved){s+=`<line x1="${d.x}" y1="${d.y}" x2="${it.moved.x}" y2="${it.moved.y}" stroke="#B54708" stroke-width="${sw}" stroke-dasharray="${4*sw}"/>
      <rect x="${it.moved.x-r*.8}" y="${it.moved.y-r*.8}" width="${r*1.6}" height="${r*1.6}" transform="rotate(45 ${it.moved.x} ${it.moved.y})" fill="#B54708"/>`}
    s+=`<g data-id="${d.id}"><circle cx="${d.x}" cy="${d.y}" r="${r}" fill="${st==="todo"?"#fff":c}" stroke="${c}" stroke-width="${sw*1.6}"/>
      <text x="${d.x}" y="${d.y+fs*.36}" font-size="${fs}" text-anchor="middle" fill="${st==="todo"?c:"#fff"}" font-weight="700">${st==="fitted"?"✓":st==="not_fitted"?"✕":mark(d.type_name)}</text>
      ${view.s>0.45?`<text x="${d.x+r+2}" y="${d.y-r}" font-size="${fs}" fill="#1F2A37" stroke="#fff" stroke-width="${sw*2}" paint-order="stroke">${esc(d.ref)}</text>`:""}</g>`}
  for(const it of itemsOf(results).filter(i=>i.kind==="added"&&i.floor===f.name))
    s+=`<g data-added="${esc(it.id)}"><rect x="${it.x-r}" y="${it.y-r}" width="${2*r}" height="${2*r}" fill="#1F5FBF"/><text x="${it.x}" y="${it.y+fs*.36}" font-size="${fs}" text-anchor="middle" fill="#fff" font-weight="700">+</text></g>`;
  $("#pins").innerHTML=s}

/* pan and pinch on the plan; a tap opens the device under the finger */
(function(){const pl=$("#plan");let pts=new Map(),start=null,moved=false;
  pl.addEventListener("pointerdown",e=>{pl.setPointerCapture(e.pointerId);pts.set(e.pointerId,{x:e.clientX,y:e.clientY});moved=false;start={view:{...view},pts:new Map(pts)}});
  pl.addEventListener("pointermove",e=>{if(!pts.has(e.pointerId))return;pts.set(e.pointerId,{x:e.clientX,y:e.clientY});const a=[...pts.values()],b=[...start.pts.values()];
    if(a.length===1&&b.length===1){const dx=a[0].x-b[0].x,dy=a[0].y-b[0].y;if(Math.hypot(dx,dy)>8)moved=true;if(moved){view.x=start.view.x+dx;view.y=start.view.y+dy;apply()}}
    else if(a.length>=2&&b.length>=2){moved=true;const d0=Math.hypot(b[0].x-b[1].x,b[0].y-b[1].y),d1=Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y);
      const cx=(b[0].x+b[1].x)/2,cy=(b[0].y+b[1].y)/2,ncx=(a[0].x+a[1].x)/2,ncy=(a[0].y+a[1].y)/2,r=pl.getBoundingClientRect();
      const s=Math.min(8,Math.max(.05,start.view.s*d1/d0));const wx=(cx-r.left-start.view.x)/start.view.s,wy=(cy-r.top-start.view.y)/start.view.s;
      view={s,x:ncx-r.left-wx*s,y:ncy-r.top-wy*s};apply()}});
  const up=e=>{if(!pts.has(e.pointerId))return;pts.delete(e.pointerId);if(!moved&&pts.size===0)tap(e);start={view:{...view},pts:new Map(pts)}};
  pl.addEventListener("pointerup",up);pl.addEventListener("pointercancel",e=>pts.delete(e.pointerId));
  pl.addEventListener("wheel",e=>{e.preventDefault();zoomAt(e.deltaY<0?1.2:1/1.2,e.clientX,e.clientY)},{passive:false})})();
function zoomAt(k,cx,cy){const r=$("#plan").getBoundingClientRect();cx??=r.left+r.width/2;cy??=r.top+r.height/2;
  const wx=(cx-r.left-view.x)/view.s,wy=(cy-r.top-view.y)/view.s;view.s=Math.min(8,Math.max(.05,view.s*k));view.x=cx-r.left-wx*view.s;view.y=cy-r.top-wy*view.s;apply()}
function toPlan(e){const r=$("#plan").getBoundingClientRect();return{x:(e.clientX-r.left-view.x)/view.s,y:(e.clientY-r.top-view.y)/view.s}}
function tap(e){if(typeof vplan!=="undefined"&&vplan)return visitTap(toPlan(e));const p=toPlan(e),f=job.floors[floorIdx];
  if(mode==="move"){const it=results.items[pending.id];it.moved={x:Math.round(p.x),y:Math.round(p.y)};mode=null;save().then(()=>{draw();say(`${pending.ref}: new place marked (the office decides)`)});return}
  if(mode==="add"){mode=null;addSheet(p);return}
  const tol=Math.max(22/view.s,10);let best=null,bd=1e9;
  for(const d of f.devices){const it=results.items[d.id];for(const q of [d,it&&it.moved].filter(Boolean)){const dd=Math.hypot(q.x-p.x,q.y-p.y);if(dd<bd){bd=dd;best=d}}}
  if(best&&bd<=tol)deviceSheet(best)}

/* ---------------------------------------------------------------- the device sheet */
/* a tap is followed by a click at the same place: it must not land on the backdrop the tap has just opened */
let sheetOpenedAt=0, sheetStays=false;
function openSheet(h){sheetStays=false;clearTimeout(closeSheet.t);$("#sheet").innerHTML=h;$("#sheet").classList.add("open");$("#scrim").classList.add("open");sheetOpenedAt=Date.now()}
function closeSheet(){$("#sheet").classList.remove("open");$("#scrim").classList.remove("open");
  /* QA, 26 Dec: a closed sheet's boxes and buttons go once it has slid away, so nothing in it acts on a job left */
  clearTimeout(closeSheet.t);closeSheet.t=setTimeout(()=>{if(!$("#sheet").classList.contains("open"))$("#sheet").innerHTML=""},300)}
/* audit, 27 Dec: a stray tap beside a sheet doesn't throw away what was typed in it */
function sheetTyped(){return [...$("#sheet").querySelectorAll("textarea,input[type=text],input[type=password],input:not([type])")].some(x=>x.value.trim()&&x.value!==x.defaultValue)}
$("#scrim").onclick=()=>{if(sheetStays)return;if(Date.now()-sheetOpenedAt<=500)return;if(sheetTyped()&&!confirm("Close this and lose what you've typed?"))return;closeSheet()};
function deviceSheet(d){const f=job.floors[floorIdx],mine=results.items[d.id],it=mine||office[d.id],st=stateOf(d.id);
  openSheet(`<div class="row"><div class="grow"><div class="big">${esc(d.ref)} · ${esc(d.type_name)}</div><div class="muted">${esc(d.room||"")}</div></div>
    <span class="state s-${st}">${{todo:"To do",fitted:"Fitted",not_fitted:"Not fitted"}[st]}</span></div>
    ${it&&it.photo?`<img class="photo" src="${it.photo}" alt="Photo of ${esc(d.ref)}">`:""}
    ${it&&it.reason?`<p>Reason: ${esc(it.reason)}</p>`:""}
    ${it?`<p class="muted">${esc(it.engineer||"")} · ${esc(dt(it.at))}${mine?"":" · already with the office"}</p>`:""}
    <p><button class="primary go" id="fitNow">Fitted</button></p>
    <p><button class="plain" id="fit" style="width:100%">${mine&&st==="fitted"&&mine.photo?"Retake the photo":"Fitted, with a photo"}</button></p>
    <p><button class="plain stop" id="nofit">Not fitted…</button></p>
    ${mine&&st==="fitted"?`<p><button class="plain" id="mv" style="width:100%">Fitted somewhere else: mark the place</button></p>`:""}
    <textarea id="note" placeholder="Note (optional)">${esc(mine?mine.note:"")}</textarea>
    <div class="row" style="margin-top:10px">${mine?`<button class="plain" id="clear">Undo</button>`:""}<span class="grow"></span><button class="plain" id="close">Done</button></div>`);
  const note=()=>$("#note").value.trim();
  $("#fit").onclick=()=>takePhoto(async ph=>{await record(d,f,"fitted",{photo:ph,note:note()});closeSheet();draw();say(`${d.ref} fitted`)});
  /* 28 Dec (walkthrough): a photo for every device meant 65 photos up a ladder; it's offered, not forced */
  $("#fitNow").onclick=async()=>{await record(d,f,"fitted",{photo:(mine&&mine.photo)||"",note:note()});closeSheet();draw();say(`${d.ref} fitted`)};
  $("#nofit").onclick=()=>reasonSheet(d,f,note());
  if($("#mv"))$("#mv").onclick=()=>{pending=d;mode="move";closeSheet();say("Tap where it was fitted",4000)};
  if($("#clear"))$("#clear").onclick=async()=>{delete results.items[d.id];await save();closeSheet();draw()};
  $("#close").onclick=async()=>{if(it&&note()!==it.note){it.note=note();await save()}closeSheet()}}
function reasonSheet(d,f,note){let pick="";openSheet(`<div class="big">${esc(d.ref)}: why not fitted?</div><div class="chips">${REASONS.map(r=>`<button class="chip" data-r="${r}">${r}</button>`).join("")}</div>
    <textarea id="why" placeholder="More detail (needed for Other)">${esc(note)}</textarea><p><button class="primary stop" id="ok">Save</button></p>`);
  $("#sheet").querySelectorAll("[data-r]").forEach(b=>b.onclick=()=>{pick=b.dataset.r;$("#sheet").querySelectorAll(".chip").forEach(c=>c.classList.toggle("on",c===b))});
  $("#ok").onclick=async()=>{const more=$("#why").value.trim();if(!pick||(pick==="Other"&&!more)){say("Choose a reason"+(pick==="Other"?" and say what":""));return}
    await record(d,f,"not_fitted",{reason:pick+(more&&pick!=="Other"?`: ${more}`:pick==="Other"?`: ${more}`:""),note:more});closeSheet();draw();say(`${d.ref} not fitted`)}}
function addSheet(p){const f=job.floors[floorIdx],types=[...new Set(job.floors.flatMap(x=>x.devices.map(d=>d.type_name)))];let pick=types[0]||"Device";
  openSheet(`<div class="big">A device not on the design</div><div class="muted">The office decides what to do with it. The design isn't changed from here.</div>
    <div class="chips">${types.map((t,i)=>`<button class="chip${i?"":" on"}" data-t="${esc(t)}">${esc(t)}</button>`).join("")}</div>
    <textarea id="why" placeholder="Why was it added? (needed)"></textarea><p><button class="primary" id="ok">Take a photo and add it</button></p>`);
  $("#sheet").querySelectorAll("[data-t]").forEach(b=>b.onclick=()=>{pick=b.dataset.t;$("#sheet").querySelectorAll(".chip").forEach(c=>c.classList.toggle("on",c===b))});
  $("#ok").onclick=()=>{const why=$("#why").value.trim();if(!why){say("Say why it was added");return}
    takePhoto(async ph=>{const id="added-"+Date.now();results.items[id]={id,ref:"",type:pick,floor:f.name,kind:"added",at:new Date().toISOString(),engineer:engineer(),
      photo:ph,note:why,x:Math.round(p.x),y:Math.round(p.y)};await save();closeSheet();draw();say("Added: the office will decide")})}}

/* photos are made small on the phone (about 300 KB) before they are kept */
function takePhoto(done){const inp=$("#photoIn");inp.value="";inp.onchange=()=>{const file=inp.files[0];if(!file)return;const url=URL.createObjectURL(file),im=new Image();
  im.onload=()=>{const k=Math.min(1,1280/Math.max(im.width,im.height)),c=document.createElement("canvas");c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);
    c.getContext("2d").drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(url);done(c.toDataURL("image/jpeg",.72))};
  im.onerror=()=>{URL.revokeObjectURL(url);say("That photo could not be read")};im.src=url};inp.click()}

/* ---------------------------------------------------------------- sending results */
async function send(){
  if(isVisit(job))return sendVisit();
  if(job.cloud&&!job.cloud.refused){if(!cget("account")){say("Sign in first (Back, then Sign in): your ticks are kept on this phone",6000);return}
    try{const n=await sendCloud(job,results);say(n?"Sent to the office":"Everything is sent already")}
    catch(e){if(/No such job/.test(e.message)){await closed(job,true);showStatus();$("#send").textContent="Send as a file";say(REFUSED,9000);return}
      say("Not sent yet: "+e.message+". Kept on this phone; it goes when there's signal.",6000)}return}
  const items=itemsOf(results),messages=results.messages||[];if(!items.length&&!messages.length&&!results.handover){say("Nothing ticked yet");return}
  const out={format:"mdg-site-results",version:1,job:job.job,project_id:job.project_id,project:job.project,revision:job.revision,
    engineer:engineer(),sent_at:new Date().toISOString(),items,...(messages.length?{messages}:{}),...(results.handover?{handover:results.handover}:{})};
  const name=`${job.project.replace(/[^\w\- ]+/g,"").slice(0,40)} - ${engineer().replace(/[^\w\- ]+/g,"")||"site"} - ${new Date().toISOString().slice(0,16).replace(/[:T]/g,"-")}.mdgresults`;
  const file=new File([JSON.stringify(out)],name,{type:"application/json"});
  const sent=()=>{results.sent=results.shared=out.sent_at;for(const m of messages)m.sent=true;if(results.handover)results.handover.sent=true};
  try{if(navigator.canShare&&navigator.canShare({files:[file]})){await navigator.share({files:[file],title:`${PRODUCT} Site results: ${job.project}`});sent();await save();say("Shared. Check the office has it.",4000);return}}catch(e){if(e.name==="AbortError")return}
  const a=document.createElement("a");a.href=URL.createObjectURL(file);a.download=name;document.body.appendChild(a);a.click();a.remove();
  sent();await save();say("Saved to Downloads. Email or message that file to the office.",5000)}

$("#back").onclick=()=>isVisit(job)?(vplan?closePlan():vsys>=0?visitPage():home()):floorIdx>=0?floors():home();
$("#send").onclick=send;
$("#zin").onclick=()=>zoomAt(1.4);$("#zout").onclick=()=>zoomAt(1/1.4);
$("#add").onclick=()=>{mode="add";say("Tap where the extra device is",4000)};
$("#next").onclick=()=>{const f=job.floors[floorIdx],d=f.devices.find(x=>stateOf(x.id)==="todo");if(!d){say("Every device on this floor is done");return}
  const pl=$("#plan");view.s=Math.max(view.s,1.2);view.x=pl.clientWidth/2-d.x*view.s;view.y=pl.clientHeight/2-d.y*view.s;apply();deviceSheet(d)};
window.addEventListener("resize",()=>floorIdx>=0?draw():(typeof vplan!=="undefined"&&vplan&&visitDraw()));
if("serviceWorker" in navigator&&location.protocol.startsWith("http")){
  /* 28 Dec: a new version took over while the page was open: one tap reloads into it (nothing typed is lost:
     ticks and photos are kept on the phone as they're made). 29 Dec: a line under the header, below any open sheet: it
     used to float over a sheet's Save button and threw away what was being typed */
  const had=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange",()=>{if(!had||$("#updateReady"))return;
    const b=document.createElement("button");b.id="updateReady";b.textContent="An update is ready: tap to reload";
    b.onclick=()=>{b.disabled=true;setTimeout(()=>location.reload(),400)};   /* a note just typed is kept first */
    document.body.insertBefore(b,$("#status"))});
  navigator.serviceWorker.register("sw.js").catch(()=>{})}
/* 28 Dec: the phone's Back button (Android, and the back swipe) closes the open sheet, then goes up one level,
   the same as the page's own Back; only at the top does it leave the page. Something typed asks first. */
const SITE_VERSION="19";     /* the same number as sw.js (a test checks) */
/* 28 Dec: "Tell the office something's wrong": the version, the kind of phone and the last problem the page met,
   and nothing else (no names, addresses, readings or photos), shared or put in an email the engineer sends */
let lastProblem="";
window.addEventListener("error",e=>{lastProblem=`${(e.message||"error").slice(0,160)} (${new Date().toLocaleString("en-GB")})`});
window.addEventListener("unhandledrejection",e=>{lastProblem=`${String(e.reason&&e.reason.message||e.reason||"error").slice(0,160)} (${new Date().toLocaleString("en-GB")})`});
function problemText(){const ua=navigator.userAgent,phone=/iPhone|iPad/.test(ua)?"iPhone or iPad":/Android/.test(ua)?"Android":"computer";
  const mode=(window.matchMedia&&matchMedia("(display-mode: standalone)").matches)||navigator.standalone?"from the home screen":"in the browser";
  return `Something's wrong with the site app.\nVersion ${SITE_VERSION}, on ${phone}, ${mode}.\nLast problem: ${lastProblem||"none recorded"}.\nWhat happened: `}
async function tellOffice(){const text=problemText();
  if(navigator.share){try{await navigator.share({title:"Site app problem",text});return}catch(e){if(e&&e.name==="AbortError")return}}
  location.href="mailto:?subject="+encodeURIComponent("Site app problem")+"&body="+encodeURIComponent(text)}
try{history.replaceState({site:0},"");history.pushState({site:1},"")}catch(e){}
window.addEventListener("popstate",()=>{const again=()=>{try{history.pushState({site:1},"")}catch(e){}};
  if($("#sheet").classList.contains("open")){if(sheetStays){again();return}
    if(sheetTyped()&&!confirm("Close this and lose what you've typed?")){again();return}
    const x=$("#scanX");if(x)x.click();else closeSheet();again();return}
  if(!$("#back").classList.contains("hide")){$("#back").onclick();again();return}
  history.back()});
/* review, 26 Dec: ask the browser to keep this page's data (iPhones can clear a site's storage after a while
   unused otherwise); the home screen says whether it is kept safely */
let keptSafe=null;
async function askToKeep(){try{if(navigator.storage&&navigator.storage.persist){keptSafe=await navigator.storage.persisted()||await navigator.storage.persist()}}catch(e){keptSafe=null}}
openDb().then(async()=>{if((cget("account")||{}).must)cset("account",null);     /* closed before choosing their own password */
  await tidy();await askToKeep();await home();const was=remembered();
  if(was&&was.job){const j=await get("jobs",was.job),r=j&&await get("results",was.job);if(j&&!(r&&r.finished))await openJob(was.job,was.sys)}
  if(CLOUD&&cget("account"))syncJobs(true).then(()=>!job&&home())});
