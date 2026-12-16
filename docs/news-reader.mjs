import {getDocument,GlobalWorkerOptions} from "./vendor/pdfjs-6.5.438/pdf.min.mjs";
GlobalWorkerOptions.workerSrc=new URL("./vendor/pdfjs-6.5.438/pdf.worker.min.mjs",import.meta.url).href;

export async function read(box,body,title,file,month,first) {
  const task=getDocument({url:file,disableRange:true,isEvalSupported:false,useWasm:false});
  const active=new Map();
  let observer;
  function release(el) {
    const job=active.get(el);
    if (!job) return;
    active.delete(el);
    job.render?.cancel();
    if (job.canvas) {
      job.canvas.remove();
      job.canvas.width=job.canvas.height=0;
    }
  }
  box.addEventListener("close",()=>{
    observer?.disconnect();
    for (const el of active.keys()) release(el);
    task.destroy().catch(()=>{});
  },{once:true});
  const pdf=await task.promise;
  const sheets=[];
  // Reserve the exact height of every page before positioning the scroll pane.
  for (let n=1;n<=pdf.numPages;n++) {
    if (!box.open) return;
    const page=await pdf.getPage(n);
    const {width,height}=page.getViewport({scale:1});
    const el=document.createElement("div");
    el.className="news-page";
    el.style.aspectRatio=width+" / "+height;
    el.dataset.page=n;
    el.textContent="第 "+n+" 页";
    sheets.push(el);
  }
  async function draw(el) {
    const job={};
    active.set(el,job);
    try {
      const page=await pdf.getPage(Number(el.dataset.page));
      if (active.get(el)!==job) return;
      const scale=Math.min(2.5,el.clientWidth*Math.max(2,devicePixelRatio)/page.getViewport({scale:1}).width);
      const viewport=page.getViewport({scale});
      const canvas=job.canvas=document.createElement("canvas");
      canvas.width=Math.ceil(viewport.width);
      canvas.height=Math.ceil(viewport.height);
      job.render=page.render({canvas,viewport});
      await job.render.promise;
      if (active.get(el)===job) el.append(canvas);
    } catch {
      if (active.get(el)===job) el.textContent="本页加载失败，请打开下方 PDF 原文。";
    }
  }
  if (!box.open) return;
  body.replaceChildren(...sheets);
  body.scrollTop=sheets[first-1].getBoundingClientRect().top-body.getBoundingClientRect().top;
  body.onscroll=()=>{
    const y=body.getBoundingClientRect().top+body.clientHeight*0.25;
    const current=sheets.find(el=>el.getBoundingClientRect().bottom>y);
    if (current) title.textContent=month+" 月时政 · 第 "+current.dataset.page+" / "+pdf.numPages+" 页";
  };
  observer=new IntersectionObserver(entries=>{
    for (const entry of entries) {
      if (!entry.isIntersecting) release(entry.target);
      else if (!active.has(entry.target)) draw(entry.target);
    }
  },{root:body,rootMargin:"600px 0px"});
  for (const el of sheets) observer.observe(el);
}
