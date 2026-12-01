(() => {
"use strict";

const pending=new Map();
const jpegLimit=175000;
const jpegPrefix="data:image/jpeg;base64,";
const jpegBytes=Math.floor((jpegLimit-jpegPrefix.length)/4)*3;
const validPhoto=value=>typeof value==="string"&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);

function compressedJpeg(canvas,quality) {
  return new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",quality));
}
function jpegData(blob) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(new Error("照片处理失败，请重试。"));
    reader.readAsDataURL(blob);
  });
}

async function encodeScan(image) {
    const canvas=document.createElement("canvas");
    const ctx=canvas.getContext("2d",{alpha:false});
    const longest=Math.max(image.width,image.height);
    if (!longest) throw new Error("照片没有有效内容。");
    let previous=0;
    for (const maxSide of [1800,1450,1150,920,740,590,470,375,300]) {
      const size=Math.min(maxSide,longest);
      if (size===previous) continue;
      previous=size;
      const scale=size/longest;
      canvas.width=Math.max(1,Math.round(image.width*scale));
      canvas.height=Math.max(1,Math.round(image.height*scale));
      ctx.fillStyle="white";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      if (maxSide===1800) {
        const color=await compressedJpeg(canvas,.88);
        if (color?.type==="image/jpeg"&&color.size<=jpegBytes) return jpegData(color);
      }
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
      const data=pixels.data;
      for (let i=0;i<data.length;i+=4) {
        const gray=(data[i]*54+data[i+1]*183+data[i+2]*19)>>8;
        data[i]=data[i+1]=data[i+2]=gray;
      }
      ctx.putImageData(pixels,0,0);
      for (const quality of [.83,.68,.51]) {
        const jpeg=await compressedJpeg(canvas,quality);
        if (jpeg?.type==="image/jpeg"&&jpeg.size<=jpegBytes) return jpegData(jpeg);
      }
    }
    throw new Error("这张照片无法转换为评分格式，请重扫或选择 JPG、PNG。");
}

async function mount(section,options) {
  const {key,readOnly,limit}=options;
  section.insertAdjacentHTML("beforeend",
    (readOnly?"":'<div class="photo-actions"><button type="button" class="button primary" data-photo-camera>扫描答卷</button>'+
      '<button type="button" class="button secondary" data-photo-library>从相册扫描</button></div>'+
      '<input type="file" class="photo-camera-input" accept="image/*" capture="environment" hidden aria-label="拍摄答卷">'+
      '<input type="file" class="photo-library-input" accept="image/*" multiple hidden aria-label="选择答卷照片">')+
    '<p class="photo-status" role="status"></p><ul class="photo-pages" aria-label="答卷照片"></ul>'+
    '<dialog class="photo-viewer" aria-label="答卷照片预览"><form method="dialog"><button class="button secondary">关闭预览</button></form>'+
    '<img alt=""></dialog>');
  const list=section.querySelector(".photo-pages");
  const status=section.querySelector(".photo-status");
  const viewer=section.querySelector(".photo-viewer");
  const camera=section.querySelector(".photo-camera-input");
  const library=section.querySelector(".photo-library-input");
  const addButtons=[...section.querySelectorAll("[data-photo-camera],[data-photo-library]")];
  let photos;
  let replace=null;

  function display() {
    if (camera) addButtons[0].textContent=photos.length?"继续扫描":"扫描答卷";
    const saving=pending.has(key);
    status.textContent=saving?"正在处理扫描页…":photos.length?"已添加 "+photos.length+" 页"+
      (readOnly?"":"（最多 "+limit+" 页）"):(readOnly?"找不到本机答卷照片。":options.hasLegacy?
        "已保留本题旧笔迹。上传照片后，本题按照片识别。":"尚未添加扫描页（最多 "+limit+" 页）");
    for (const button of addButtons) button.disabled=saving||photos.length>=limit;
    list.innerHTML=photos.map((photo,i)=>{
      const label="第 "+(i+1)+" 页";
      return '<li><button type="button" class="photo-thumb" data-photo-open="'+i+'" aria-label="预览'+label+'">'+
        '<img src="'+photo+'" alt="">'+label+'</button>'+
        (readOnly?"":'<div class="photo-page-actions"><button type="button" aria-label="重扫'+label+'" data-photo-replace="'+i+'">重扫</button>'+
          (i>0?'<button type="button" aria-label="把'+label+'前移" data-photo-earlier="'+i+'">前移</button>':"")+
          '<button type="button" aria-label="移除'+label+'" data-photo-remove="'+i+'">移除</button></div>')+'</li>';
    }).join("");
    for (const button of list.querySelectorAll("[data-photo-replace],[data-photo-earlier],[data-photo-remove]")) button.disabled=saving;
  }

  status.textContent="正在读取答卷照片…";
  for (const button of addButtons) button.disabled=true;
  try {
    const saving=pending.get(key);
    if (saving) await saving;
    photos=(await window.XiangInk.readPhotos(key)).filter(validPhoto);
  } catch {
    status.textContent="本机暂时无法读取或保存照片。";
    return;
  }
  if (!section.isConnected) return;
  if (!readOnly&&photos.length&&!options.hasPhotos) options.saved(true);
  display();

  async function savePages(pages) {
    if (!pages || !options.canWrite()) return;
    await window.XiangInk.writePhotos(key,pages);
    photos=pages;
    options.saved(photos.length>0);
  }
  function update(makePages) {
    if (readOnly||!options.canWrite()||pending.has(key)) return;
    const task=Promise.resolve().then(makePages).then(savePages).catch(error=>options.notice(error.message||"扫描件保存失败。")).finally(()=>{
      pending.delete(key);
      if (section.isConnected) display();
    });
    pending.set(key,task);
    display();
  }

  section.addEventListener("click",event=>{
    const button=event.target.closest("button");
    if (!button||button.disabled) return;
    const data=button.dataset;
    if (data.photoOpen!==undefined) {
      const image=viewer.querySelector("img");
      image.src=photos[Number(data.photoOpen)];
      image.alt="答卷第 "+(Number(data.photoOpen)+1)+" 页";
      viewer.showModal();
      return;
    }
    if (readOnly||!options.canWrite()) return;
    if (data.photoReplace!==undefined) {
      replace=Number(data.photoReplace);
      camera.click();
    } else if (data.photoCamera!==undefined||data.photoLibrary!==undefined) {
      replace=null;
      (data.photoCamera!==undefined?camera:library).click();
    } else if (data.photoRemove!==undefined) {
      update(()=>photos.filter((_,index)=>index!==Number(data.photoRemove)));
    } else if (data.photoEarlier!==undefined) {
      const i=Number(data.photoEarlier);
      update(()=>{
        const pages=photos.slice();
        [pages[i-1],pages[i]]=[pages[i],pages[i-1]];
        return pages;
      });
    }
  });
  section.addEventListener("change",event=>{
    const input=event.target;
    if (input!==camera&&input!==library) return;
    const files=Array.from(input.files);
    const index=replace;
    replace=null;
    input.value="";
    if (!files.length) return;
    if (index===null&&photos.length+files.length>limit) {
      options.notice("本题还可添加 "+(limit-photos.length)+" 页，请减少选择。");
      return;
    }
    update(async()=>{
      for (const file of files) {
        const scan=await window.XiangScan.open(file,{
          pageNumber:index===null?photos.length+1:index+1,
          canWrite:()=>section.isConnected && options.canWrite()
        });
        if (!scan) break;
        let data;
        try { data=await encodeScan(scan); }
        finally { scan.width=scan.height=1; }
        const pages=photos.slice();
        if (index===null) pages.push(data); else pages[index]=data;
        await savePages(pages);
      }
    });
  });
}

function whenReady(id) {
  const tasks=[...pending].filter(([key])=>key.startsWith(id+"/")).map(([,task])=>task);
  return tasks.length?Promise.all(tasks):undefined;
}

window.XiangPhotos={mount,whenReady};
})();
