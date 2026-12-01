(() => {
"use strict";

const WIDTH=780;
const HEIGHT=540;
let database;
function open() {
  if (!database) database=new Promise((resolve,reject)=>{
    const request=indexedDB.open("xiang-exam-ink",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("draft");
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  return database;
}
async function storage(key,value) {
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("draft",value?"readwrite":"readonly");
    const items=tx.objectStore("draft");
    const request=value?items.put(value,key):items.get(key);
    tx.oncomplete=()=>resolve(request.result);
    tx.onabort=tx.onerror=()=>reject(tx.error||request.error);
  });
}
const iconText="手写板保留原笔迹。请用 iPad「随手写」或把 Wellnote 等应用已转换的文本粘贴到上方作答框，供 AI 评分。";

async function mount(details,key,options) {
  const readOnly=options.readOnly;
  const shell=document.createElement("div");
  shell.className="ink-area";
  shell.innerHTML='<p class="tiny muted"></p><div class="ink-tools"><button type="button" class="button secondary ink-prev">上一页</button>'+
    '<span class="ink-index"></span><button type="button" class="button secondary ink-next">下一页</button>'+
    '<button type="button" class="button secondary ink-expand" aria-pressed="false">放大手写板</button>'+
    (!readOnly?'<button type="button" class="button secondary ink-add">加一页</button>'+
    '<button type="button" class="button secondary ink-undo">撤销一笔</button><label class="ink-touch">'+
    '<input type="checkbox"> 允许触摸笔画</label>':"")+'</div>'+
    '<canvas width="'+WIDTH+'" height="'+HEIGHT+'" aria-label="手写笔迹答题纸"></canvas>'+
    '<button type="button" class="button secondary ink-export">保存本页手写图</button>';
  shell.querySelector("p").textContent=iconText;
  details.append(shell);

  let draft;
  try { draft=await storage(key)||{pages:[[]],selected:0}; }
  catch { shell.querySelector("p").textContent="本机笔迹存储不可用。可直接在作答框使用随手写。"; shell.querySelector(".ink-tools").hidden=true; return; }
  if (!details.isConnected) return;
  const canvas=shell.querySelector("canvas");
  const ctx=canvas.getContext("2d");
  const prev=shell.querySelector(".ink-prev");
  const next=shell.querySelector(".ink-next");
  const expand=shell.querySelector(".ink-expand");
  function setExpanded(on) {
    details.classList.toggle("expanded",on);
    expand.setAttribute("aria-pressed",String(on));
    expand.textContent=on?"退出放大":"放大手写板";
  }
  expand.onclick=()=>setExpanded(!details.classList.contains("expanded"));
  details.addEventListener("keydown",event=>{if(event.key==="Escape") setExpanded(false);});
  details.addEventListener("toggle",()=>{if(!details.open) setExpanded(false);});
  const add=shell.querySelector(".ink-add");
  const undo=shell.querySelector(".ink-undo");
  const touch=shell.querySelector("input");
  let activeId=null;
  let stroke=null;
  let saving=Promise.resolve();

  function persist() {
    const snapshot=structuredClone(draft);
    saving=saving.catch(()=>{}).then(()=>storage(key,snapshot)).then(()=>{
      options.saved(snapshot.pages.some(page=>page.length));
    }).catch(()=>options.notice("笔迹保存失败，请保存本页手写图。"));
  }

  function point(event) {
    const rect=canvas.getBoundingClientRect();
    return [Math.round(Math.max(0,Math.min(WIDTH,(event.clientX-rect.left)*WIDTH/rect.width))),
      Math.round(Math.max(0,Math.min(HEIGHT,(event.clientY-rect.top)*HEIGHT/rect.height)))];
  }
  function drawLine(from,to) {
    ctx.beginPath();
    ctx.moveTo(from[0],from[1]);
    ctx.lineTo(to[0]+(from===to?.01:0),to[1]);
    ctx.stroke();
  }
  function paint() {
    ctx.fillStyle="#fffefa";
    ctx.fillRect(0,0,WIDTH,HEIGHT);
    ctx.strokeStyle="#d4dfd3";
    ctx.lineWidth=.7;
    for(let x=16;x<=WIDTH-16;x+=32) {
      ctx.beginPath(); ctx.moveTo(x,14); ctx.lineTo(x,HEIGHT-14); ctx.stroke();
    }
    for(let y=14;y<=HEIGHT-14;y+=32) {
      ctx.beginPath(); ctx.moveTo(16,y); ctx.lineTo(WIDTH-28,y); ctx.stroke();
    }
    ctx.strokeStyle="#183c2e";
    ctx.lineWidth=2.2;
    ctx.lineCap="round";
    ctx.lineJoin="round";
    for (const line of draft.pages[draft.selected]) {
      if (line.length===1) drawLine(line[0],line[0]);
      for(let i=1;i<line.length;i++) drawLine(line[i-1],line[i]);
    }
    shell.querySelector(".ink-index").textContent=draft.selected+1+" / "+draft.pages.length+" 页";
    prev.disabled=draft.selected===0;
    next.disabled=draft.selected===draft.pages.length-1;
    if (add) add.disabled=draft.pages.length>=12;
    if (undo) undo.disabled=!draft.pages[draft.selected].length;
  }
  function go(delta) {
    const target=draft.selected+delta;
    if (activeId!==null || target<0 || target>=draft.pages.length) return;
    draft.selected=target;
    if (!readOnly) persist();
    paint();
  }
  prev.onclick=()=>go(-1);
  next.onclick=()=>go(1);
  if (add) add.onclick=()=>{
    if (!options.canWrite() || activeId!==null || draft.pages.length>=12) return;
    draft.pages.push([]);
    draft.selected=draft.pages.length-1;
    persist();paint();
  };
  if (undo) undo.onclick=()=>{
    if(!options.canWrite() || activeId!==null) return;
    draft.pages[draft.selected].pop();
    persist();paint();
  };
  shell.querySelector(".ink-export").onclick=()=>{
    canvas.toBlob(blob=>{
      if (!blob) return;
      const url=URL.createObjectURL(blob);
      const a=document.createElement("a"); a.href=url;a.download="申论手写稿-"+(draft.selected+1)+".png";
      document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    });
  };

  if (!readOnly) {
    canvas.addEventListener("pointerdown",event=>{
      if (!options.canWrite() || activeId!==null || !(event.pointerType==="pen" || touch.checked || (event.pointerType==="mouse"&&event.button===0))) return;
      event.preventDefault();
      activeId=event.pointerId;
      canvas.setPointerCapture(activeId);
      const first=point(event);
      stroke=[first];
      drawLine(first,first);
    });
    canvas.addEventListener("pointermove",event=>{
      if (event.pointerId!==activeId) return;
      const nextPoint=point(event), previous=stroke.at(-1);
      if (nextPoint[0]===previous[0] && nextPoint[1]===previous[1]) return;
      drawLine(previous,nextPoint);
      stroke.push(nextPoint);
    });
    const end=event=>{
      if(event.pointerId!==activeId) return;
      draft.pages[draft.selected].push(stroke);
      activeId=null;
      stroke=null;
      persist();paint();
    };
    canvas.addEventListener("pointerup",end);
    canvas.addEventListener("pointercancel",end);
    canvas.addEventListener("lostpointercapture",end);
  }
  paint();
}
window.XiangInk={mount};
})();