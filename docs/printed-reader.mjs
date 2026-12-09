import { getDocument, GlobalWorkerOptions } from "./vendor/pdfjs-6.5.438/pdf.min.mjs";

GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs-6.5.438/pdf.worker.min.mjs", import.meta.url).href;
let opened;
let rendering;

export async function show(sheet) {
  const { pdfUrl, pdfPage } = sheet.dataset;
  try {
    if (opened?.url !== pdfUrl) {
      rendering?.cancel();
      opened?.task.destroy().catch(() => {});
      opened = { url: pdfUrl, task: getDocument({
        url: pdfUrl, disableRange: true, disableStream: true, isEvalSupported: false, useWasm: false
      }) };
    }
    const pdf = await opened.task.promise;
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
