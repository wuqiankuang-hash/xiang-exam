(() => {
"use strict";

const WIDTH=780;
const HEIGHT=540;
const PIXEL_RATIO=2.5;
const DEFAULT_DIAMETER=2.65;
const SELECTION_GRACE_MS=550;
let database;
const writes=new Map();
let writingGesture=null;
let selectionTimer=null;
const pageSize=32;
const gridLeft=6, gridTop=14, gridRight=gridLeft+24*pageSize, gridBottom=gridTop+16*pageSize;

function cancelNativeAction(event) {
  if (event.cancelable) event.preventDefault();
}
function lockedSelection() {
  return writingGesture!==null||selectionTimer!==null;
}
function clearPageSelection() {
  const selection=window.getSelection();
  if (selection&&!selection.isCollapsed) selection.removeAllRanges();
}
function blockOtherTouch(event) {
  if (writingGesture&&event.target!==writingGesture.canvas) cancelNativeAction(event);
}
function beginWriting(canvas,pointerId,finish) {
  if (selectionTimer!==null) clearTimeout(selectionTimer);
  selectionTimer=null;
  writingGesture={canvas,pointerId,finish};
  document.documentElement.classList.add("ink-stroke-active");
  clearPageSelection();
  // WebKit can handle a second contact through compatibility touch events.
  document.addEventListener("touchstart",blockOtherTouch,{capture:true,passive:false});
  document.addEventListener("touchmove",blockOtherTouch,{capture:true,passive:false});
}
function endWriting(canvas,pointerId) {
  if (writingGesture?.canvas!==canvas||writingGesture.pointerId!==pointerId) return;
  writingGesture=null;
  document.removeEventListener("touchstart",blockOtherTouch,true);
  document.removeEventListener("touchmove",blockOtherTouch,true);
  selectionTimer=setTimeout(()=>{
    selectionTimer=null;
    document.documentElement.classList.remove("ink-stroke-active");
  },SELECTION_GRACE_MS);
}
const textField="textarea,input:not([type]),input:is([type=text],[type=search],[type=number],[type=email],[type=url],[type=password]),[contenteditable=true],[contenteditable=plaintext-only]";
function isTextField(node) {
  return (node?.nodeType===1?node:node?.parentElement)?.closest(textField);
}
for (const type of ["selectstart","dragstart","contextmenu"]) document.addEventListener(type,event=>{
  if (lockedSelection() || type==="contextmenu" || !isTextField(event.target)) cancelNativeAction(event);
},true);
document.addEventListener("selectionchange",()=>{
  const selection=window.getSelection();
  if (lockedSelection() || (selection && !selection.isCollapsed &&
      (!isTextField(selection.anchorNode) || !isTextField(selection.focusNode)) &&
      !isTextField(document.activeElement))) clearPageSelection();
});
for (const type of ["pointerup","pointercancel","lostpointercapture"]) document.addEventListener(type,event=>{
  if (writingGesture?.pointerId===event.pointerId) writingGesture.finish(event);
});
function finishInterruptedStroke() {
  if (writingGesture) writingGesture.finish({pointerId:writingGesture.pointerId});
}
window.addEventListener("blur",finishInterruptedStroke);
document.addEventListener("visibilitychange",()=>{if(document.hidden) finishInterruptedStroke();});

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
  ctx.lineWidth=(from[2]+to[2])/2;
  ctx.beginPath();
  ctx.moveTo(from[0],from[1]);
  ctx.lineTo(to[0]+(from===to?.01:0),to[1]);
  ctx.stroke();
}
function midpoint(a,b) {
  return [(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];
}
function brushCurve(ctx,from,control,to) {
  const length=Math.hypot(control[0]-from[0],control[1]-from[1])+
    Math.hypot(to[0]-control[0],to[1]-control[1]);
  const steps=Math.max(1,Math.ceil(length/2.5));
  let previous=from;
  for(let i=1;i<=steps;i++) {
    const t=i/steps,u=1-t;
    const point=from.map((n,d)=>u*u*n+2*u*t*control[d]+t*t*to[d]);
    drawLine(ctx,previous,point);
    previous=point;
  }
}
function brushStyle(ctx) {
  ctx.strokeStyle="#17211c";
  ctx.lineCap="round";
  ctx.lineJoin="round";
}
function appendCurve(ctx,points,index) {
  const last=points[index],previous=points[index-1],before=points[index-2];
  brushCurve(ctx,before?midpoint(before,previous):previous,previous,midpoint(previous,last));
}
function strokeTail(ctx,points) {
  const last=points.at(-1),previous=points.at(-2);
  if (!previous) drawLine(ctx,last,last);
  else brushCurve(ctx,midpoint(previous,last),last,[last[0],last[1],last[2]*.68]);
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
  brushStyle(ctx);
  for(const line of page) {
    if (!line.length) continue;
    const points=line.map(([x,y,width])=>[x,y,width??DEFAULT_DIAMETER]);
    for(let i=1;i<points.length;i++) appendCurve(ctx,points,i);
    strokeTail(ctx,points);
  }
}
async function exportPages(key) {
  if (writes.has(key)) await writes.get(key);
  const draft=await storage(key);
  if (draft?.photos?.length) return draft.photos;
  const canvas=document.createElement("canvas");
  canvas.width=WIDTH;
  canvas.height=HEIGHT;
  const ctx=canvas.getContext("2d");
  return (draft?.pages||[]).filter(page=>page.length).map(page=>{
    paintPage(ctx,page,false);
    return canvas.toDataURL("image/jpeg",.76);
  });
}

async function readPhotos(key) {
  if (writes.has(key)) await writes.get(key);
  return (await storage(key))?.photos||[];
}

async function readAllPhotos() {
  await flushWrites();
  const db=await open();
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction("draft","readonly");
    const entries=[];
    const request=transaction.objectStore("draft").openCursor();
    request.onsuccess=()=>{
      const cursor=request.result;
      if (!cursor) return;
      if (cursor.value.photos?.length) entries.push([cursor.key,cursor.value.photos]);
      cursor.continue();
    };
    transaction.oncomplete=()=>resolve(entries);
    transaction.onabort=()=>reject(transaction.error);
  });
}

async function writePhotos(key,photos,expected) {
  const pending=Promise.resolve(writes.get(key)).catch(()=>{}).then(async()=>{
    const db=await open();
    return new Promise((resolve,reject)=>{
      const transaction=db.transaction("draft","readwrite");
      const drafts=transaction.objectStore("draft");
      const request=drafts.get(key);
      let matched=false;
      request.onsuccess=()=>{
        const draft=request.result;
        if (expected!==undefined&&JSON.stringify(draft?.photos||[])!==JSON.stringify(expected)) return;
        matched=true;
        drafts.put({...draft,photos},key);
      };
      transaction.oncomplete=()=>resolve(matched);
      transaction.onabort=()=>reject(transaction.error);
    });
  });
  writes.set(key,pending);
  try { return await pending; }
  finally { if (writes.get(key)===pending) writes.delete(key); }
}

async function deleteAttempts(attemptIds) {
  const prefixes=attemptIds.map(id=>id+"/");
  await Promise.allSettled([...writes].filter(([key])=>prefixes.some(prefix=>key.startsWith(prefix))).map(([,write])=>write));
  const db=await open();
  await new Promise((resolve,reject)=>{
    const tx=db.transaction("draft","readwrite");
    const drafts=tx.objectStore("draft");
    for (const prefix of prefixes) drafts.delete(IDBKeyRange.bound(prefix,prefix+"\uffff"));
    tx.oncomplete=resolve;
    tx.onabort=tx.onerror=()=>reject(tx.error);
  });
}

async function mount(details,key,options) {
  const readOnly=options.readOnly;
  if (!readOnly) {
    const surface=details.closest(".essay-sheet")||details;
    const acceptsSelection=target=>target instanceof Element&&target.closest("textarea, input:not([type='checkbox'])");
    const preventSelection=event=>{if (!acceptsSelection(event.target)) event.preventDefault();};
    for (const type of ["selectstart","contextmenu","dragstart"]) surface.addEventListener(type,preventSelection);
    surface.addEventListener("pointerdown",event=>{
      if (acceptsSelection(event.target)) return;
      const selection=window.getSelection();
      if (selection?.rangeCount&&selection.getRangeAt(0).intersectsNode(surface)) selection.removeAllRanges();
    },true);
  }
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
    '<div class="ink-canvas-scroll" tabindex="0" aria-label="方格纸区域"><div class="ink-paper">'+
    '<canvas class="ink-sheet" width="'+WIDTH*PIXEL_RATIO+'" height="'+HEIGHT*PIXEL_RATIO+'" aria-label="手写笔迹答题纸"></canvas>'+
    (!readOnly?'<canvas class="ink-live" width="'+WIDTH*PIXEL_RATIO+'" height="'+HEIGHT*PIXEL_RATIO+'" aria-hidden="true"></canvas>':"")+'</div></div>'+
    '<button type="button" class="button secondary ink-export">保存本页手写图</button>';
  details.append(shell);

  let draft;
  try { draft=await storage(key)||{pages:[[]],selected:0}; }
  catch {
    shell.textContent=readOnly?"原笔迹暂时无法读取。":"本机笔迹存储不可用。可以在「识别与校对」里作答。";
    return;
  }
  if (!details.isConnected) return;
  const canvas=shell.querySelector(".ink-sheet");
  const ctx=canvas.getContext("2d");
  ctx.setTransform(PIXEL_RATIO,0,0,PIXEL_RATIO,0,0);
  const live=shell.querySelector(".ink-live")?.getContext("2d");
  if (live) {
    live.setTransform(PIXEL_RATIO,0,0,PIXEL_RATIO,0,0);
    brushStyle(live);
  }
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
  let lastTime=0;
  let hasPressure=false;
  let previewBounds=null;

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
  function penPoint(event,position,previous) {
    const pressure=event.pressure;
    if (event.pointerType==="pen"&&pressure>0&&pressure<=1&&Math.abs(pressure-.5)>.025) hasPressure=true;
    const speed=previous?Math.hypot(position[0]-previous[0],position[1]-previous[1])/
      Math.max(1,event.timeStamp-lastTime):0;
    const desired=hasPressure&&pressure>0?1.5+3.8*Math.pow(pressure,.8):2.15+1.35/(1+speed*2.1);
    const width=previous?previous[2]*.43+desired*.57:desired*.8;
    return [...position,Math.round(width*100)/100];
  }
  function clearPreview() {
    if (previewBounds) live.clearRect(...previewBounds);
    previewBounds=null;
  }
  function tracePreview() {
    clearPreview();
    const end=stroke.at(-1),start=stroke.at(-2)||end;
    previewBounds=[Math.min(start[0],end[0])-6,Math.min(start[1],end[1])-6,
      Math.abs(start[0]-end[0])+12,Math.abs(start[1]-end[1])+12];
    strokeTail(live,stroke);
  }
  function paint() {
    clearPreview();
    paintPage(ctx,draft.pages[draft.selected],true);
    syncControls();
  }
  function syncControls() {
    const index=shell.querySelector(".ink-index");
    const pageLabel=draft.selected+1+" / "+draft.pages.length+" 页";
    if (index.textContent!==pageLabel) index.textContent=pageLabel;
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
    if (!page.length) return false;
    const radius=Math.max(10,14*WIDTH/canvas.getBoundingClientRect().width);
    const steps=Math.max(1,Math.ceil(Math.hypot(to[0]-from[0],to[1]-from[1])/radius));
    let remaining=page;
    for (let i=0;i<=steps&&remaining.length;i++) {
      const point=[from[0]+(to[0]-from[0])*i/steps,from[1]+(to[1]-from[1])*i/steps];
      remaining=remaining.filter(line=>!line.some((end,index)=>nearStroke(point,line[Math.max(0,index-1)],end,radius)));
    }
    if (remaining.length===page.length) return false;
    draft.pages[draft.selected]=remaining;
    return true;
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

  if (!readOnly) {
    canvas.addEventListener("touchstart",cancelNativeAction,{passive:false});
    canvas.addEventListener("touchmove",cancelNativeAction,{passive:false});
  }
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
    try { canvas.setPointerCapture(activeId); } catch {}
    beginWriting(canvas,activeId,end);
    lastPoint=point(event);
    beforeEdit=draft.pages[draft.selected];
    if (tool==="erase") {
      if (eraseBetween(lastPoint,lastPoint)) paintPage(ctx,draft.pages[draft.selected],true);
    } else {
      hasPressure=false;
      lastTime=event.timeStamp;
      stroke=[penPoint(event,lastPoint)];
      tracePreview();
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
    let erased=false;
    for (const sample of samples?.length?samples:[event]) {
      const nextPoint=point(sample,rect), previous=lastPoint;
      if (nextPoint[0]===previous[0] && nextPoint[1]===previous[1]) continue;
      lastPoint=nextPoint;
      if (tool==="erase") erased=eraseBetween(previous,nextPoint)||erased;
      else {
        stroke.push(penPoint(sample,nextPoint,stroke.at(-1)));
        lastTime=sample.timeStamp;
        appendCurve(ctx,stroke,stroke.length-1);
      }
    }
    if (erased) paintPage(ctx,draft.pages[draft.selected],true);
    if (stroke) tracePreview();
  });
  const end=event=>{
    if (dragging?.id===event.pointerId) dragging=null;
    if(event.pointerId!==activeId) return;
    endWriting(canvas,activeId);
    if (stroke) {
      clearPreview();
      strokeTail(ctx,stroke);
      draft.pages[draft.selected]=[...beforeEdit,stroke];
    }
    const changed=beforeEdit!==draft.pages[draft.selected];
    if (changed) remember(beforeEdit);
    activeId=null;
    stroke=null;
    beforeEdit=null;
    lastPoint=null;
    if (changed) persist();
    syncControls();
  };
  canvas.addEventListener("pointerup",end);
  canvas.addEventListener("pointercancel",end);
  canvas.addEventListener("lostpointercapture",end);
  paint();
}
const flushWrites = () => Promise.all(writes.values());
window.XiangInk={mount,exportPages,readPhotos,readAllPhotos,writePhotos,deleteAttempts,flushWrites};
})();
