import { getDocument, GlobalWorkerOptions } from "./vendor/pdfjs-6.5.438/pdf.min.mjs";

GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs-6.5.438/pdf.worker.min.mjs", import.meta.url).href;
let opened;
let rendering;
let clipObserver;
let clipQueue = Promise.resolve();

function openPdf(pdfUrl) {
  if (opened?.url !== pdfUrl) {
    rendering?.cancel();
    opened?.task.destroy().catch(() => {});
    opened = { url: pdfUrl, task: getDocument({
      url: pdfUrl, disableRange: true, disableStream: true, isEvalSupported: false, useWasm: false
    }) };
  }
  return opened.task.promise;
}

export async function show(sheet) {
  const { pdfUrl, pdfPage } = sheet.dataset;
  try {
    clipObserver?.disconnect();
    const pdf = await openPdf(pdfUrl);
    if (!sheet.isConnected) return;
    const page = await pdf.getPage(Number(pdfPage));
    if (!sheet.isConnected) return;
    const canvas = sheet.querySelector("canvas");
    const viewport = page.getViewport({ scale: Math.min(3, Math.max(1.7, devicePixelRatio * 1.45)) });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    rendering = page.render({ canvas, viewport });
    await rendering.promise;
    canvas.hidden = false;
    sheet.querySelector("[role=status]").hidden = true;
  } catch {
    if (!sheet.isConnected) return;
    if (opened?.url === pdfUrl) {
      opened.task.destroy().catch(() => {});
      opened = null;
    }
    const status = sheet.querySelector("[role=status]");
    status.textContent = "本页暂时无法读取。";
    const retry = document.createElement("button");
    retry.className = "button secondary";
    retry.textContent = "重新打开本页";
    retry.onclick = () => { status.textContent = "正在打开试卷…"; show(sheet); };
    status.append(" ", retry);
  }
}

async function showClip(clip, url) {
  if (!clip.isConnected) return;
  const status=clip.querySelector("[role=status]");
  try {
    const pdf=await openPdf(url);
    if (!clip.isConnected) return;
    const page=await pdf.getPage(Number(clip.dataset.clipPage));
    if (!clip.isConnected) return;
    const top=Number(clip.dataset.clipTop), bottom=Number(clip.dataset.clipBottom);
    const canvas=clip.querySelector("canvas");
    const scale=Math.min(2.6,Math.max(1.65,devicePixelRatio*1.3));
    const viewport=page.getViewport({scale});
    canvas.width=Math.ceil(517*scale);
    canvas.height=Math.ceil((bottom-top)*scale);
    await page.render({canvas,viewport,transform:[1,0,0,1,-40*scale,-top*scale]}).promise;
    if (!clip.isConnected) return;
    canvas.hidden=false;
    status.hidden=true;
  } catch {
    if (!clip.isConnected) return;
    status.textContent="此处暂未读出。";
    const retry=document.createElement("button");
    retry.className="button secondary";
    retry.textContent="重试";
    retry.onclick=()=>{
      status.textContent="正在打开…";
      clipQueue=clipQueue.then(async()=>{
        if (opened?.url===url) {
          try { await opened.task.promise; } catch { opened=null; }
        }
        await showClip(clip,url);
      });
    };
    status.append(" ",retry);
  }
}

export function showClips(sheets) {
  clipObserver?.disconnect();
  const observer=new IntersectionObserver(entries=>{
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      const url=entry.target.closest("[data-review-pdf]").dataset.reviewPdf;
      clipQueue=clipQueue.then(()=>showClip(entry.target,url));
    }
  },{rootMargin:"360px"});
  clipObserver=observer;
  for (const sheet of sheets) {
    for (const clip of sheet.querySelectorAll("[data-clip-page]")) observer.observe(clip);
  }
}
