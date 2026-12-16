(() => {
"use strict";

const supplied = location.hash.startsWith("#sync=") ? location.hash.slice(6) : "";
if (location.hash.startsWith("#sync=")) history.replaceState(history.state, "", "#history");
const config = window.XiangRecordSyncConfig;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", {fatal:true});
const tokenPattern = /^[a-f0-9]{64}$/;
let db;
let identity;
let adapter;
let queued;
let work;
let again = false;
let status = "off";
const hex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2,"0")).join("");
const unhex = value => Uint8Array.from(value.match(/../g), character => parseInt(character,16));
const digest = async text => hex(await crypto.subtle.digest("SHA-256",encoder.encode(text)));

function open() {
  return db ??= new Promise((resolve,reject)=>{
    const request=indexedDB.open("xiang-exam-record-sync",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("sync");
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

async function stored(name,value) {
  const database=await open();
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction("sync",value===undefined?"readonly":"readwrite");
    const store=transaction.objectStore("sync");
    const request=value===undefined?store.get(name):store.put(value,name);
    transaction.oncomplete=()=>resolve(request.result);
    transaction.onabort=()=>reject(transaction.error);
  });
}

async function derive(secret) {
  if (!tokenPattern.test(secret)) throw new Error("access");
  const root=await crypto.subtle.importKey("raw",unhex(secret),"HKDF",false,["deriveBits","deriveKey"]);
  const params=label=>({name:"HKDF",hash:"SHA-256",salt:encoder.encode("xiang-exam-record-sync-v1"),info:encoder.encode(label)});
  const [id,proof,key,nameKey]=await Promise.all([
    crypto.subtle.deriveBits(params("vault"),root,256),
    crypto.subtle.deriveBits(params("proof"),root,256),
    crypto.subtle.deriveKey(params("content"),root,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]),
    crypto.subtle.deriveKey(params("item"),root,{name:"HMAC",hash:"SHA-256"},false,["sign"])
  ]);
  return {secret,id:hex(id),proof:hex(proof),key,nameKey};
}

async function opaque(vault,name) {
  return hex(await crypto.subtle.sign("HMAC",vault.nameKey,encoder.encode(name)));
}

function base64(bytes) {
  let text="";
  for (let start=0;start<bytes.length;start+=8192) text+=String.fromCharCode(...bytes.subarray(start,start+8192));
  return btoa(text);
}

async function encrypt(vault,item,name,value) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:encoder.encode(item)},vault.key,encoder.encode(JSON.stringify([name,value])));
  return hex(iv)+"."+base64(new Uint8Array(cipher));
}

async function decrypt(vault,item,payload) {
  const [iv,content]=payload.split(".");
  if (!/^[a-f0-9]{24}$/.test(iv)||!content) throw new Error("data");
  const cipher=Uint8Array.from(atob(content),character=>character.charCodeAt(0));
  const [name,value]=JSON.parse(decoder.decode(await crypto.subtle.decrypt(
    {name:"AES-GCM",iv:unhex(iv),additionalData:encoder.encode(item)},vault.key,cipher)));
  if (typeof name!=="string"||await opaque(vault,name)!==item) throw new Error("data");
  return {name,value};
}

async function request(vault,action,fields={}) {
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),12000);
  try {
    const response=await fetch(config.endpoint,{method:"POST",headers:{"Content-Type":"application/json",apikey:config.key},
      body:JSON.stringify({vault_id:vault.id,proof:vault.proof,action,...fields}),cache:"no-store",credentials:"omit",
      referrerPolicy:"no-referrer",signal:controller.signal});
    if (!response.ok) throw new Error("network");
    const result=await response.json();
    if (result.error) throw new Error(result.error);
    return result;
  } finally { clearTimeout(timer); }
}

function update(next) {
  status=next;
  adapter?.update();
}

async function reconcile(vault) {
  const key="known/"+vault.id;
  const known=await stored(key)||{};
  const local=new Map();
  const values=await adapter.snapshot();
  await Promise.all([...values].map(async ([name,value])=>{
    const [item,hash]=await Promise.all([opaque(vault,name),digest(JSON.stringify(value))]);
    local.set(item,{name,value,hash});
  }));
  const {items}=await request(vault,"list");
  const remote=new Map(items.map(([item,revision,deleted])=>[item,{revision,deleted}]));
  const keys=new Set([...local.keys(),...remote.keys(),...Object.keys(known)]);
  const groupsChanged=new Set();
  let retry=false;
  const names=item=>local.get(item)?.name||known[item]?.name||"";
  const priority=item=>names(item).startsWith("plan/")?2:names(item).startsWith("scan/")?1:0;
  const order=[...keys].sort((a,b)=>priority(b)-priority(a));
  try {
    for (const item of order) {
      const here=local.get(item);
      const before=known[item];
      const there=remote.get(item);
      const dirty=(here?.hash??null)!==(before?.hash??null);
      const incoming=(there?.revision??0)!==(before?.revision??0);
      if (!dirty&&!incoming) continue;
      // An observed remote deletion is never recreated by an older copy on another browser.
      if (dirty&&(!incoming||!there?.deleted)&&(!incoming||before||!there)) {
        const name=here?.name??before.name;
        const payload=here?await encrypt(vault,item,name,here.value):null;
        const result=await request(vault,"write",{item_id:item,seen:there?.revision??0,payload});
        if (result.conflict) { retry=true; continue; }
        known[item]={name,hash:here?.hash??null,revision:result.revision};
        continue;
      }
      if (!there) continue;
      let name=here?.name??before?.name;
      let value=null;
      if (!there.deleted) {
        const row=await request(vault,"read",{item_id:item});
        if (row.revision!==there.revision) { retry=true; continue; }
        ({name,value}=await decrypt(vault,item,row.payload));
      }
      if (!name) continue;
      const hash=value===null?null:await digest(JSON.stringify(value));
      if ((here?.hash??null)!==hash) {
        if (!await adapter.apply(name,value,here?.value)) { retry=true; continue; }
        groupsChanged.add(name.split("/")[0]);
      }
      known[item]={name,hash,revision:there.revision};
    }
  } finally {
    await stored(key,known);
    if (groupsChanged.size) adapter.changed(groupsChanged);
  }
  return retry;
}

function sync() {
  if (!identity) return;
  if (work) { again=true; return; }
  update("working");
  const task=()=>reconcile(identity);
  work=(navigator.locks?navigator.locks.request("xiang-exam-record-sync",task):task())
    .then(retry=>{ update(retry?"waiting":"ready"); if (retry) schedule(3000); })
    .catch(error=>update(["access","capacity","data"].includes(error.message)?error.message:"offline"))
    .finally(()=>{ work=null; if (again) { again=false; schedule(); } });
}

function schedule(delay=750) {
  if (!identity) return;
  clearTimeout(queued);
  queued=setTimeout(sync,delay);
}

async function start(hooks) {
  adapter=hooks;
  if (!config?.key) { if (supplied) update("offline"); return; }
  try {
    const previous=await stored("identity");
    if (previous) identity=await derive(previous);
    if (supplied&&supplied!==previous) {
      if (previous) { update("other"); return; }
      update("working");
      const candidate=await derive(supplied);
      await request(candidate,"list",{seen:0});
      await stored("identity",supplied);
      identity=candidate;
      navigator.storage?.persist?.().catch(()=>{});
    }
    if (!identity) return;
    sync();
    window.addEventListener("online",()=>schedule(0));
    window.addEventListener("pageshow",()=>schedule(0));
    document.addEventListener("visibilitychange",()=>{if (!document.hidden) schedule(0);});
    setInterval(()=>{if (!document.hidden) schedule(0);},20000);
  } catch (error) { update(error.message==="access"?"access":"offline"); }
}

function pairingLink() {
  if (!identity) return "";
  const url=new URL("./",location.href);
  url.searchParams.set("refresh","sync");
  url.hash="sync="+identity.secret;
  return url.href;
}

window.XiangRecordSync={start,schedule,pairingLink,get status(){ return status; },get linked(){ return !!identity; }};
})();
