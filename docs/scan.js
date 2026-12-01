(() => {
"use strict";
const fullPage=()=>[[0,0],[1,0],[1,1],[0,1]];
const clamp=(n,lo=0,hi=1)=>Math.max(lo,Math.min(hi,n));
const names=["左上","右上","右下","左下"];
function canvas(w,h) {
  const node=document.createElement("canvas");
  node.width=w;node.height=h;
  return node;
}
function validCorners(q) {
  return q.every(([x,y],i)=>{
    const [u,v]=q[(i+1)%4],[a,b]=q[(i+2)%4];
    return (u-x)*(b-v)-(v-y)*(a-u)>.004 && Math.hypot(u-x,v-y)>.045;
  });
}
function detectPage(src) {
  const scale=144/Math.max(src.width,src.height),w=Math.max(4,Math.round(src.width*scale)),h=Math.max(4,Math.round(src.height*scale));
  const ctx=canvas(w,h).getContext("2d");ctx.drawImage(src,0,0,w,h);
  const data=ctx.getImageData(0,0,w,h).data;
  const gray=Uint8Array.from({length:w*h},(_,i)=>(data[i*4]*.21+data[i*4+1]*.72+data[i*4+2]*.07));
  const edge=[];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(y<2||x<2||y>h-3||x>w-3)edge.push(gray[y*w+x]);
  edge.sort((a,b)=>a-b);
  const threshold=Math.max(72,edge[edge.length>>1]+29);
  if(threshold>230)return fullPage();
  // Locate the largest contiguous lighter surface; small bright objects are ignored.
  const seen=new Uint8Array(w*h),queue=new Int32Array(w*h);
  let best=0,result=null;
  for(let start=0;start<gray.length;start++){
    if(seen[start]||gray[start]<threshold)continue;
    let count=1,cursor=0;queue[0]=start;seen[start]=1;
    const corners=[],score=[-Infinity,-Infinity,-Infinity,-Infinity];
    while(cursor<count){
      const i=queue[cursor++],x=i%w,y=Math.floor(i/w);
      const values=[-x-y,x-y,x+y,y-x];
      values.forEach((v,k)=>{if(v>score[k]){score[k]=v;corners[k]=[x/(w-1),y/(h-1)];}});
      for(const n of [x>0?i-1:-1,x<w-1?i+1:-1,y>0?i-w:-1,y<h-1?i+w:-1]){
        if(n<0||seen[n]||gray[n]<threshold)continue;
        seen[n]=1;queue[count++]=n;
      }
    }
    if(count>best && validCorners(corners)){best=count;result=corners;}
  }
  return best>w*h*.22 && result ? result : fullPage();
}
function scanPage(src,points,mono) {
  const p=points.map(([x,y])=>[x*(src.width-1),y*(src.height-1)]);
  const length=(i,j)=>Math.hypot(p[i][0]-p[j][0],p[i][1]-p[j][1]);
  const w=Math.max(2,Math.round(Math.max(length(0,1),length(2,3)))),h=Math.max(2,Math.round(Math.max(length(1,2),length(3,0))));
  const scale=Math.min(1,1800/Math.max(w,h)),out=canvas(Math.max(2,Math.round(w*scale)),Math.max(2,Math.round(h*scale)));
  const input=src.getContext("2d").getImageData(0,0,src.width,src.height).data;
  const ctx=out.getContext("2d"),image=ctx.createImageData(out.width,out.height),dest=image.data;
  const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=p;
  // Project the output rectangle back into the four-sided sheet.
  const ax=x1-x2,bx=x3-x2,cx=x0-x1+x2-x3,ay=y1-y2,by=y3-y2,cy=y0-y1+y2-y3;
  const det=ax*by-ay*bx,g=(cx*by-cy*bx)/det,k=(ax*cy-ay*cx)/det;
  const a=x1-x0+g*x1,b=x3-x0+k*x3,d=y1-y0+g*y1,e=y3-y0+k*y3;
  for(let j=0;j<out.height;j++){
    const v=j/(out.height-1);
    for(let i=0;i<out.width;i++){
      const u=i/(out.width-1),div=1+g*u+k*v;
      const x=clamp((a*u+b*v+x0)/div,0,src.width-1),y=clamp((d*u+e*v+y0)/div,0,src.height-1);
      const xlo=Math.floor(x),ylo=Math.floor(y),fx=x-xlo,fy=y-ylo;
      const idx=4*(ylo*src.width+xlo),xr=xlo+1<src.width?4:0,yd=ylo+1<src.height?4*src.width:0;
      const o=(j*out.width+i)*4;
      for(let c=0;c<3;c++)dest[o+c]=(1-fy)*(input[idx+c]*(1-fx)+input[idx+xr+c]*fx)+fy*(input[idx+yd+c]*(1-fx)+input[idx+yd+xr+c]*fx);
      dest[o+3]=255;
    }
  }
  if(mono){
    const stride=out.width+1,sum=new Uint32Array(stride*(out.height+1));
    for(let y=0;y<out.height;y++){let line=0;for(let x=0;x<out.width;x++){
      const i=4*(y*out.width+x);line+=(dest[i]*54+dest[i+1]*183+dest[i+2]*19)>>8;
      sum[(y+1)*stride+x+1]=sum[y*stride+x+1]+line;
    }}
    const radius=Math.max(7,Math.round(Math.min(out.width,out.height)/38));
    for(let y=0;y<out.height;y++)for(let x=0;x<out.width;x++){
      const l=Math.max(0,x-radius),t=Math.max(0,y-radius),r=Math.min(out.width,x+1+radius),b=Math.min(out.height,y+1+radius);
      const bg=(sum[b*stride+r]-sum[b*stride+l]-sum[t*stride+r]+sum[t*stride+l])/((b-t)*(r-l));
      const i=4*(y*out.width+x),gray=(dest[i]*54+dest[i+1]*183+dest[i+2]*19)>>8;
      dest[i]=dest[i+1]=dest[i+2]=Math.min(gray*1.65,255-(bg-gray)*2.8);
    }
  }
  ctx.putImageData(image,0,0);
  return out;
}
async function open(file,{canWrite,pageNumber}) {
  if(!file.size||file.size>64*1024*1024)throw new Error("请选择小于 64 MB 的有效答卷照片。");
  const image=new Image(),url=URL.createObjectURL(file);
  let src;
  try {
    image.src=url;
    try{await image.decode();}catch{throw new Error("无法读取这张照片，请重拍或选择 JPG、PNG 格式。");}
    const scale=Math.min(1,2200/Math.max(image.naturalWidth,image.naturalHeight));
    src=canvas(Math.max(2,Math.round(image.naturalWidth*scale)),Math.max(2,Math.round(image.naturalHeight*scale)));
    const ctx=src.getContext("2d",{alpha:false});ctx.fillStyle="white";ctx.fillRect(0,0,src.width,src.height);ctx.drawImage(image,0,0,src.width,src.height);
  } finally {URL.revokeObjectURL(url);}
  if(!canWrite())return null;
  const detected=detectPage(src);
  let corners=detected.map(c=>[...c]),result=null,mode="edit",filter="natural";
  const dialog=document.createElement("dialog");
  dialog.className="scan-dialog";dialog.setAttribute("aria-label","扫描答卷");
  dialog.innerHTML='<header><h2>扫描答卷 · 第 '+pageNumber+' 页</h2><button type="button" class="button secondary" data-scan-cancel>取消</button></header>'+
    '<p class="scan-guide" role="status">拖动四角，对准答题纸边缘。</p><div class="scan-stage"><div class="scan-paper"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon/></svg>'+
    names.map((name,i)=>'<button class="scan-handle" data-corner="'+i+'" aria-label="'+name+'纸角，用方向键微调"></button>').join("")+'</div></div>'+
    '<footer><button class="button secondary" data-scan-reset>整张照片</button><button class="button secondary" data-scan-back hidden>调整纸角</button><label hidden class="scan-mode">效果 <select><option value="natural">自然</option><option value="mono">黑白增强</option></select></label><button class="button primary" data-scan-apply>预览扫描</button></footer>';
  const get=s=>dialog.querySelector(s),paper=get(".scan-paper"),svg=get("svg"),handles=[...dialog.querySelectorAll(".scan-handle")],guide=get(".scan-guide"),next=get("[data-scan-apply]");
  const stage=get(".scan-stage");
  function draw(){
    const edit=mode==="edit",page=edit?src:result;
    const prev=paper.querySelector("canvas");if(prev!==page){prev?.remove();paper.prepend(page);}
    const availW=stage.clientWidth-30,availH=stage.clientHeight-30,scale=Math.min(availW/page.width,availH/page.height);
    paper.style.width=Math.max(1,page.width*scale)+"px";paper.style.height=Math.max(1,page.height*scale)+"px";
    svg.style.display=edit?"":"none";
    svg.querySelector("polygon").setAttribute("points",corners.map(([x,y])=>(x*100)+","+(y*100)).join(" "));
    handles.forEach((b,i)=>{b.hidden=!edit;b.style.left=(corners[i][0]*100)+"%";b.style.top=(corners[i][1]*100)+"%";});
    get("[data-scan-reset]").hidden=!edit;get("[data-scan-back]").hidden=edit;get(".scan-mode").hidden=edit;
    next.textContent=edit?"预览扫描":"保存到本题";
    guide.textContent=edit?"拖动四角，对准答题纸边缘。":"检查字迹和纸边，确认后保存本页。";
  }
  function setCorner(i,x,y){
    const q=corners.slice();q[i]=[clamp(x),clamp(y)];if(validCorners(q)){corners=q;draw();}
  }
  handles.forEach((button,i)=>{
    button.onpointerdown=e=>{if(mode!=="edit"||button.hasPointerCapture(e.pointerId))return;e.preventDefault();button.setPointerCapture(e.pointerId);};
    button.onpointermove=e=>{if(!button.hasPointerCapture(e.pointerId))return;const r=paper.getBoundingClientRect();setCorner(i,(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height);};
    button.onkeydown=e=>{const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];if(!d)return;e.preventDefault();setCorner(i,corners[i][0]+d[0]*.003,corners[i][1]+d[1]*.003);};
  });
  document.body.append(dialog);dialog.showModal();draw();
  const resize=new ResizeObserver(draw);resize.observe(stage);
  return await new Promise(resolve=>{
    let saved=false;
    const timer=setInterval(()=>{if(!canWrite()&&dialog.open)dialog.close();},450);
    function preview(){
      try {
        const nextPage=scanPage(src,corners,filter==="mono");
        if(result)result.width=result.height=1;
        result=nextPage;mode="preview";draw();
      } catch {
        mode="edit";draw();guide.textContent="无法生成预览，请调整纸角后再试。";
      }
    }
    get("[data-scan-cancel]").onclick=()=>dialog.close();
    get("[data-scan-reset]").onclick=()=>{corners=fullPage();draw();};
    get("[data-scan-back]").onclick=()=>{mode="edit";draw();};
    get("select").onchange=e=>{filter=e.target.value;preview();};
    next.onclick=()=>{
      if(mode==="edit"){preview();return;}
      saved=canWrite();dialog.close();
    };
    dialog.onclose=()=>{
      clearInterval(timer);resize.disconnect();dialog.remove();src.width=src.height=1;
      resolve(saved?result:null);
    };
  });
}
window.XiangScan={open};
})();
