(() => {
"use strict";

const WIDTH=780;
const HEIGHT=540;
let database;
const writes=new Map();
const pageSize=32;
const gridLeft=6, gridTop=14, gridRight=gridLeft+24*pageSize, gridBottom=gridTop+16*pageSize;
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
const iconText="在方格内直接书写，笔迹会保存在本机。交卷后自动识别文字并评分。";
function drawLine(ctx,from,to) {
  ctx.beginPath();
  ctx.moveTo(from[0],from[1]);
  ctx.lineTo(to[0]+(from===to?.01:0),to[1]);
  ctx.stroke();
}
function nearStroke(point,from,to,radius) {
  const x=to[0]-from[0], y=to[1]-from[1];
  const length=x*x+y*y;
  const along=length?Math.min(1,Math.max(0,((point[0]-from[0])*x+(point[1]-from[1])*y)/length)):0;
  return Math.hypot(point[0]-from[0]-along*x,point[1]-from[1]-along*y)<=radius;
}
function paintPage(ctx,page,grid) {
  ctx.fillStyle="#ffffff";
  ctx.fillRect(0,0,WIDTH,HEIGHT);
  if (grid) {
    ctx.strokeStyle="#c6d5c7";
    ctx.lineWidth=.75;
    for(let x=gridLeft;x<=gridRight;x+=pageSize) {
      ctx.beginPath();ctx.moveTo(x,gridTop);ctx.lineTo(x,gridBottom);ctx.stroke();
    }
    for(let y=gridTop;y<=gridBottom;y+=pageSize) {
      ctx.beginPath();ctx.moveTo(gridLeft,y);ctx.lineTo(gridRight,y);ctx.stroke();
    }
  }
  ctx.strokeStyle="#17211c";
  ctx.lineWidth=2.35;
  ctx.lineCap="round";
  ctx.lineJoin="round";
  for(const line of page) {
    if(line.length===1) drawLine(ctx,line[0],line[0]);
    for(let i=1;i<line.length;i++) drawLine(ctx,line[i-1],line[i]);
  }
}
async function exportPages(key) {
  if (writes.has(key)) await writes.get(key);
  const draft=await storage(key);
  const canvas=document.createElement("canvas");
  canvas.width=WIDTH;
  canvas.height=HEIGHT;
  const ctx=canvas.getContext("2d");
  return (draft?.pages||[]).filter(page=>page.length).map(page=>{
    paintPage(ctx,page,false);
    return canvas.toDataURL("image/jpeg",.76);
  });
}

async function deleteAttempt(attemptId) {
  const prefix=attemptId+"/";
  await Promise.allSettled([...writes].filter(([key])=>key.startsWith(prefix)).map(([,write])=>write));
  const db=await open();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction("draft","readwrite");
    tx.objectStore("draft").delete(IDBKeyRange.bound(prefix,prefix+"\uffff"));
    tx.oncomplete=resolve;
    tx.onabort=tx.onerror=()=>reject(tx.error);
  });
}

async function mount(details,key,options) {
  const readOnly=options.readOnly;
  const shell=document.createElement("div");
  shell.className="ink-area";
  shell.innerHTML=(!readOnly?'<p class="tiny muted"></p>':"")+'<div class="ink-tools">'+
    (!readOnly?'<div class="ink-modes" role="group" aria-label="书写工具">'+
    '<button type="button" class="button secondary ink-pen" aria-pressed="true">笔</button>'+
    '<button type="button" class="button secondary ink-eraser" aria-pressed="false">橡皮擦</button>'+
    '<button type="button" class="button secondary ink-undo">撤销一笔</button></div>':"")+
    '<button type="button" class="button secondary ink-prev" aria-label="手写板上一页">上一页</button>'+
    '<span class="ink-index"></span><button type="button" class="button secondary ink-next" aria-label="手写板下一页">下一页</button>'+
    '<button type="button" class="button secondary ink-expand" aria-pressed="false">放大手写板</button>'+
    (!readOnly?'<button type="button" class="button secondary ink-add">加一页</button>'+
    '<label class="ink-touch">'+
    '<input type="checkbox"> 允许触摸笔画</label>':"")+'</div>'+
    '<canvas width="'+WIDTH+'" height="'+HEIGHT+'" aria-label="手写笔迹答题纸"></canvas>'+
    '<button type="button" class="button secondary ink-export">保存本页手写图</button>';
  const hint=shell.querySelector("p");
  if (hint) hint.textContent=iconText;
  details.append(shell);

  let draft;
  try { draft=await storage(key)||{pages:[[]],selected:0}; }
  catch {
    shell.textContent=readOnly?"原笔迹暂时无法读取。":"本机笔迹存储不可用。可以在「识别与校对」里作答。";
    return;
  }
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
  const add=shell.querySelector(".ink-add");
  const undo=shell.querySelector(".ink-undo");
  const pen=shell.querySelector(".ink-pen");
  const eraser=shell.querySelector(".ink-eraser");
  const touch=shell.querySelector("input");
  const history=new Map();
  let tool="pen";
  let activeId=null;
  let stroke=null;
  let beforeEdit=null;
  let lastPoint=null;

  function setTool(next) {
    if (activeId!==null) return;
    tool=next;
    pen.setAttribute("aria-pressed",String(tool==="pen"));
    eraser.setAttribute("aria-pressed",String(tool==="erase"));
    canvas.dataset.tool=tool;
  }
  if (!readOnly) {
    pen.onclick=()=>setTool("pen");
    eraser.onclick=()=>setTool("erase");
    setTool("pen");
  }

  function persist(inkChanged=true) {
    const snapshot=structuredClone(draft);
    if (inkChanged) options.saved(snapshot.pages.some(page=>page.length));
    const pending=Promise.resolve(writes.get(key)).catch(()=>{}).then(()=>storage(key,snapshot));
    writes.set(key,pending);
    pending.then(()=>{if(writes.get(key)===pending) writes.delete(key);},
      ()=>options.notice("笔迹保存失败，请保存本页手写图。"));
  }

  function point(event) {
    const rect=canvas.getBoundingClientRect();
    return [Math.round(Math.max(0,Math.min(WIDTH,(event.clientX-rect.left)*WIDTH/rect.width))),
      Math.round(Math.max(0,Math.min(HEIGHT,(event.clientY-rect.top)*HEIGHT/rect.height)))];
  }
  function paint() {
    paintPage(ctx,draft.pages[draft.selected],true);
    shell.querySelector(".ink-index").textContent=draft.selected+1+" / "+draft.pages.length+" 页";
    prev.disabled=draft.selected===0;
    next.disabled=draft.selected===draft.pages.length-1;
    if (add) add.disabled=draft.pages.length>=options.pageLimit;
    if (undo) undo.disabled=!history.get(draft.selected)?.length&&!draft.pages[draft.selected].length;
  }
  function remember(page) {
    const edits=history.get(draft.selected)||[];
    edits.push(page);
    if (edits.length>50) edits.shift();
    history.set(draft.selected,edits);
  }
  function eraseBetween(from,to) {
    const page=draft.pages[draft.selected];
    if (!page.length) return;
    const radius=Math.max(10,14*WIDTH/canvas.getBoundingClientRect().width);
    const steps=Math.max(1,Math.ceil(Math.hypot(to[0]-from[0],to[1]-from[1])/radius));
    let remaining=page;
    for (let i=0;i<=steps&&remaining.length;i++) {
      const point=[from[0]+(to[0]-from[0])*i/steps,from[1]+(to[1]-from[1])*i/steps];
      remaining=remaining.filter(line=>!line.some((end,index)=>nearStroke(point,line[Math.max(0,index-1)],end,radius)));
    }
    if (remaining.length===page.length) return;
    draft.pages[draft.selected]=remaining;
    paintPage(ctx,remaining,true);
  }
  function go(delta) {
    const target=draft.selected+delta;
    if (activeId!==null || target<0 || target>=draft.pages.length) return;
    draft.selected=target;
    if (!readOnly) persist(false);
    paint();
  }
  prev.onclick=()=>go(-1);
  next.onclick=()=>go(1);
  if (add) add.onclick=()=>{
    if (!options.canWrite() || activeId!==null || draft.pages.length>=options.pageLimit) return;
    draft.pages.push([]);
    draft.selected=draft.pages.length-1;
    persist(false);paint();
  };
  if (undo) undo.onclick=()=>{
    if(!options.canWrite() || activeId!==null) return;
    const old=history.get(draft.selected)?.pop();
    draft.pages[draft.selected]=old||draft.pages[draft.selected].slice(0,-1);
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
      lastPoint=point(event);
      beforeEdit=draft.pages[draft.selected];
      if (tool==="erase") eraseBetween(lastPoint,lastPoint);
      else {
        stroke=[lastPoint];
        drawLine(ctx,lastPoint,lastPoint);
      }
    });
    canvas.addEventListener("pointermove",event=>{
      if (event.pointerId!==activeId) return;
      const nextPoint=point(event), previous=lastPoint;
      if (nextPoint[0]===previous[0] && nextPoint[1]===previous[1]) return;
      lastPoint=nextPoint;
      if (tool==="erase") eraseBetween(previous,nextPoint);
      else {
        drawLine(ctx,previous,nextPoint);
        stroke.push(nextPoint);
      }
    });
    const end=event=>{
      if(event.pointerId!==activeId) return;
      if (stroke) draft.pages[draft.selected]=[...beforeEdit,stroke];
      const changed=beforeEdit!==draft.pages[draft.selected];
      if (changed) remember(beforeEdit);
      activeId=null;
      stroke=null;
      beforeEdit=null;
      lastPoint=null;
      if (changed) persist();
      paint();
    };
    canvas.addEventListener("pointerup",end);
    canvas.addEventListener("pointercancel",end);
    canvas.addEventListener("lostpointercapture",end);
  }
  paint();
}
const flushWrites = () => Promise.all(writes.values());
window.XiangInk={mount,exportPages,deleteAttempt,flushWrites};
})();
