(() => {
"use strict";

const WIDTH=780;
const HEIGHT=540;
const PIXEL_RATIO=2.5;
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
const iconText="用笔直接写，笔迹自动保存。";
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
    ctx.strokeStyle="#cbd7cd";
    ctx.lineWidth=1.5;
    for(let x=gridLeft;x<=gridRight;x+=pageSize) {
      ctx.beginPath();ctx.moveTo(x,gridTop);ctx.lineTo(x,gridBottom);ctx.stroke();
    }
    for(let y=gridTop;y<=gridBottom;y+=pageSize) {
      ctx.beginPath();ctx.moveTo(gridLeft,y);ctx.lineTo(gridRight,y);ctx.stroke();
    }
  }
  ctx.strokeStyle="#17211c";
  ctx.lineWidth=2.65;
  ctx.lineCap="round";
  ctx.lineJoin="round";
  for(const line of page) {
    if(line.length===1) { drawLine(ctx,line[0],line[0]); continue; }
    ctx.beginPath();
    ctx.moveTo(...line[0]);
    for(let i=1;i<line.length;i++) ctx.lineTo(...line[i]);
    ctx.stroke();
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
  shell.innerHTML='<div class="ink-toolbar"><div class="ink-tools">'+
    (!readOnly?'<div class="ink-modes" role="group" aria-label="书写工具">'+
    '<button type="button" class="button secondary ink-pen" aria-pressed="true">笔</button>'+
    '<button type="button" class="button secondary ink-eraser" aria-pressed="false">橡皮擦</button>'+
    '<button type="button" class="button secondary ink-undo">撤销一笔</button></div>':"")+
    '<button type="button" class="button secondary ink-expand" aria-expanded="false">放大手写板</button>'+
    '<button type="button" class="button secondary ink-pan" aria-pressed="false">移动纸面</button></div>'+
    '<div class="ink-pagination"><button type="button" class="button secondary ink-prev" aria-label="手写板上一页">上一页</button>'+
    '<span class="ink-index" aria-live="polite"></span><button type="button" class="button secondary ink-next" aria-label="手写板下一页">下一页</button>'+
    (!readOnly?'<label class="ink-touch"><input type="checkbox"> 手指书写</label>':"")+'</div></div>'+
    (!readOnly?'<p class="tiny muted ink-hint">'+iconText+'</p>':"")+
    '<div class="ink-canvas-scroll" tabindex="0" aria-label="方格纸区域">'+
    '<canvas width="'+WIDTH*PIXEL_RATIO+'" height="'+HEIGHT*PIXEL_RATIO+'" aria-label="手写笔迹答题纸"></canvas></div>'+
    '<button type="button" class="button secondary ink-export">保存本页手写图</button>';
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
  ctx.setTransform(PIXEL_RATIO,0,0,PIXEL_RATIO,0,0);
  const view=shell.querySelector(".ink-canvas-scroll");
  const prev=shell.querySelector(".ink-prev");
  const next=shell.querySelector(".ink-next");
  const expand=shell.querySelector(".ink-expand");
  const zoom=document.createElement("dialog");
  zoom.className="ink-zoom";
  zoom.setAttribute("aria-label","放大手写板");
  details.append(zoom);
  const hint=shell.querySelector(".ink-hint");
  function setExpanded(on) {
    if (activeId!==null) return;
    if (!on) { zoom.close(); return; }
    zoom.append(shell);
    zoom.showModal();
    expand.setAttribute("aria-expanded","true");
    expand.textContent="退出放大";
    if (hint) hint.textContent="用手指拖动纸面。开启手指书写时，可用「移动纸面」拖动。";
    expand.focus({preventScroll:true});
  }
  expand.onclick=()=>setExpanded(!zoom.open);
  zoom.addEventListener("close",()=>{
    details.insertBefore(shell,zoom);
    expand.setAttribute("aria-expanded","false");
    expand.textContent="放大手写板";
    if (hint) hint.textContent=iconText;
    if (tool==="pan"&&!readOnly) setTool("pen");
    expand.focus({preventScroll:true});
  });
  const undo=shell.querySelector(".ink-undo");
  const pen=shell.querySelector(".ink-pen");
  const eraser=shell.querySelector(".ink-eraser");
  const move=shell.querySelector(".ink-pan");
  const touch=shell.querySelector("input");
  const history=new Map();
  let tool=readOnly?"pan":"pen";
  let dragging=null;
  let activeId=null;
  let stroke=null;
  let beforeEdit=null;
  let lastPoint=null;

  function setTool(next) {
    if (activeId!==null) return;
    tool=next;
    pen?.setAttribute("aria-pressed",String(tool==="pen"));
    eraser?.setAttribute("aria-pressed",String(tool==="erase"));
    move.setAttribute("aria-pressed",String(tool==="pan"));
    canvas.dataset.tool=tool;
  }
  if (!readOnly) {
    pen.onclick=()=>setTool("pen");
    eraser.onclick=()=>setTool("erase");
    setTool("pen");
  }
  move.onclick=()=>setTool(tool==="pan"&&!readOnly?"pen":"pan");

  function persist(inkChanged=true) {
    const snapshot=structuredClone(draft);
    if (inkChanged) options.saved(snapshot.pages.some(page=>page.length));
    const pending=Promise.resolve(writes.get(key)).catch(()=>{}).then(()=>storage(key,snapshot));
    writes.set(key,pending);
    pending.then(()=>{if(writes.get(key)===pending) writes.delete(key);},
      ()=>options.notice("笔迹保存失败，请保存本页手写图。"));
  }

  function point(event,rect=canvas.getBoundingClientRect()) {
    return [Math.round(10*Math.max(0,Math.min(WIDTH,(event.clientX-rect.left)*WIDTH/rect.width)))/10,
      Math.round(10*Math.max(0,Math.min(HEIGHT,(event.clientY-rect.top)*HEIGHT/rect.height)))/10];
  }
  function paint() {
    paintPage(ctx,draft.pages[draft.selected],true);
    shell.querySelector(".ink-index").textContent=draft.selected+1+" / "+draft.pages.length+" 页";
    prev.disabled=draft.selected===0;
    const last=draft.selected===draft.pages.length-1;
    const mayAdd=!readOnly&&options.canWrite()&&draft.pages.length<options.pageLimit;
    next.disabled=last&&!mayAdd;
    next.textContent=last&&mayAdd?"下一页＋":"下一页";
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
    if (activeId!==null || target<0) return;
    if (target===draft.pages.length) {
      if (readOnly || !options.canWrite() || target>=options.pageLimit) return;
      draft.pages.push([]);
    }
    draft.selected=target;
    view.scrollTo(0,0);
    if (!readOnly) persist(false);
    paint();
  }
  prev.onclick=()=>go(-1);
  next.onclick=()=>go(1);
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

  canvas.addEventListener("pointerdown",event=>{
    if (activeId!==null || event.button!==0) return;
    if (tool==="pan" || event.pointerType==="touch"&&!touch?.checked) {
      if (dragging) return;
      event.preventDefault();
      dragging={id:event.pointerId,x:event.clientX,y:event.clientY};
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    if (readOnly || !options.canWrite()) return;
    dragging=null;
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
    if (dragging?.id===event.pointerId) {
      const dx=dragging.x-event.clientX,dy=dragging.y-event.clientY;
      if (zoom.open) view.scrollBy(dx,dy);
      else window.scrollBy(0,dy);
      dragging.x=event.clientX;
      dragging.y=event.clientY;
      return;
    }
    if (event.pointerId!==activeId) return;
    const samples=event.getCoalescedEvents?.();
    const rect=canvas.getBoundingClientRect();
    for (const sample of samples?.length?samples:[event]) {
      const nextPoint=point(sample,rect), previous=lastPoint;
      if (nextPoint[0]===previous[0] && nextPoint[1]===previous[1]) continue;
      lastPoint=nextPoint;
      if (tool==="erase") eraseBetween(previous,nextPoint);
      else {
        drawLine(ctx,previous,nextPoint);
        stroke.push(nextPoint);
      }
    }
  });
  const end=event=>{
    if (dragging?.id===event.pointerId) dragging=null;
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
  paint();
}
const flushWrites = () => Promise.all(writes.values());
window.XiangInk={mount,exportPages,deleteAttempt,flushWrites};
})();
