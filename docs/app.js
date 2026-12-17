(() => {
"use strict";

const { sections, itemList, charCount, makeAttempt, submit, otherAttempts, normalizeGrade, essayImages } = window.XiangExam;
function wordCountLabel(count,task) {
  return (Number.isInteger(task.max) && task.max>0 ? count+" / "+task.max : count)+" 字";
}
const app = document.querySelector("#workspace");
const dialog = document.querySelector("#confirm");
const scoreDialog = document.querySelector("#score-entry");
const scoreInput = document.querySelector("#manual-score");
const clearScore = document.querySelector("#clear-score");
const notice = document.querySelector("#notice");
const updates = document.querySelector("#updates");
const updateStatus = document.querySelector("#update-status");
const topbar = document.querySelector(".topbar");
const attemptsKey = "xiang-exam-attempts-v1";
const catalogKey = "xiang-exam-catalog-v2";
const privateCatalogKey = "xiang-exam-private-catalog-v1";
const selectedPapersKey = "xiang-exam-selected-papers-v1";
const usageKey = "xiang-exam-paper-usage-v1";
const deletedUsageKey = "xiang-exam-paper-deleted-usage-v1";
const recycledPapersKey = "xiang-exam-recycled-papers-v1";
const reviewDeviceKey = "xiang-exam-review-device-approved";
const interviewKey = "xiang-exam-interview-v1";
const appVersion = 101;
const planProgressKey = "xiang-exam-plan-progress-v2";
const recordSync = window.XiangRecordSync;
const packs = new Map();
const examLayouts = new WeakMap();
const runningGrades = new Map();
const interviewRequests = new Map();
const interviewErrors = new Map();
const tried = new Set();
const activeRequests = new Map();
const openingPapers = new Map();
let attempts = read(attemptsKey, []);
let published = read(catalogKey, []);
let catalog,essayByNumber;
let revision = 0;
let busy = false;
let updateReady = false;
let noticeTimer;
let scoreEntry;
let deviceKeys;
let deviceConnection;

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save() {
  try { localStorage.setItem(attemptsKey,JSON.stringify(attempts)); recordSync?.schedule(); return true; }
  catch { flash("保存失败。请在考试记录导出答卷备份。"); return false; }
}
function flash(message) {
  notice.textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(()=>{notice.textContent="";},4800);
}
const html = s => String(s ?? "").replace(/[&<>"']/g, key => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[key]);
const lines = s => html(s).replace(/\n/g,"<br>");
const date = v => new Intl.DateTimeFormat("zh-CN",{dateStyle:"medium",timeStyle:"short"}).format(v);
const score = v => Number(v).toLocaleString("zh-CN",{maximumFractionDigits:1});
const validManualScore = value => typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=100;
const hasManualScore = attempt => validManualScore(attempt.manualScore);
const printManualScore = value => value.toLocaleString("zh-CN",{maximumFractionDigits:2});
function examDuration(attempt) {
  if (attempt.manualOnly || !Number.isFinite(attempt.startedAt) || !Number.isFinite(attempt.submittedAt)) return "";
  const seconds=Math.floor(Math.max(0,attempt.submittedAt-attempt.startedAt)/1000);
  return "用时 "+Math.floor(seconds/60)+" 分 "+seconds%60+" 秒";
}
const keyOf = p => p.id+"@"+p.version+"@"+p.sha256;
const idValid = id => typeof id==="string" && /^[a-z0-9-]{1,64}$/.test(id);
const validPaper = p => p && idValid(p.id) && /^\d+\.\d+\.\d+$/.test(p.version) &&
  (p.setNumber===undefined || Number.isSafeInteger(p.setNumber) && p.setNumber>0) &&
  (p.numberedPrint===undefined || p.numberedPrint && ["exam","solutions"].every(kind=>
    p.numberedPrint[kind]==="papers/"+p.id+".v"+p.version+".numbered."+kind+".pdf")) &&
  typeof p.title==="string" && typeof p.subtitle==="string" && Number.isInteger(p.objectiveCount) && Number.isInteger(p.essayCount) && /^[a-f0-9]{64}$/.test(p.sha256) &&
  (p.interviewCount===undefined || Number.isInteger(p.interviewCount)&&p.interviewCount>=0) &&
  (p.layoutFor===undefined || Array.isArray(p.layoutFor)&&p.layoutFor.every(version=>typeof version==="string"&&/^\d+\.\d+\.\d+$/.test(version))) &&
  (p.print===undefined || p.print && ["exam","solutions"].every(kind=>
    p.print[kind]==="papers/"+p.id+".v"+p.version+"."+kind+".pdf")) &&
  p.path==="papers/"+p.id+".v"+p.version+".json";
function readSelectedPapers() {
  const stored=read(selectedPapersKey,[]);
  return Array.isArray(stored)?stored.filter(validPaper):[];
}
let selectedPapers=readSelectedPapers();

const syncGroups={attempts:attemptsKey,selected:selectedPapersKey,usage:usageKey,deleted:deletedUsageKey,
  interview:interviewKey,recycled:recycledPapersKey,plan:planProgressKey,mistake:"xiang-study-errors",study:"xiang-study-results"};
const syncArrays=new Set(["attempts","selected"]);

async function syncSnapshot() {
  const values=new Map();
  for (const [group,key] of Object.entries(syncGroups)) {
    const items=syncArrays.has(group)?read(key,[]).map(item=>[item.id,item]):Object.entries(read(key,{}));
    for (const [id,value] of items) values.set(group+"/"+id,value);
  }
  for (const [key,photos] of await window.XiangInk.readAllPhotos()) values.set("scan/"+key,photos);
  return values;
}

async function applySyncedRecord(name,value,expected) {
  const [group,id,task,...extra]=name.split("/");
  if (!idValid(id)||extra.length||(group!=="scan"&&task!==undefined)) throw new Error("data");
  const taking=currentAttempt()?.submittedAt===null&&currentAttempt()?.id===id;
  const editingRewrite=route().screen==="rewrite"&&route().id===id&&app.querySelector("#rewrite-text")===document.activeElement;
  if (["attempts","scan"].includes(group)&&(editingRewrite||rewritePending.has(id)||taking||runningGrades.has(id)||scoreEntry?.attempt?.id===id)) return false;
  if (group==="interview"&&interviewIsEditing(id)) return false;
  if (group==="scan") {
    if (!/^\d{1,2}$/.test(task)||value!==null&&(!Array.isArray(value)||value.length>8||
        !value.every(photo=>typeof photo==="string"&&photo.length<=175000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(photo)))) throw new Error("data");
    if (id.startsWith(interviewPrefix)&&interviewIsEditing(id.slice(interviewPrefix.length))) return false;
    return window.XiangInk.writePhotos(id+"/"+task,value??[],expected??[]);
  }
  if (!Object.hasOwn(syncGroups,group)) throw new Error("data");
  if (value!==null && (
      group==="attempts" && (value.id!==id||!validBackup(value)) ||
      group==="selected" && (value.id!==id||!validPaper(value)) ||
      ["usage","deleted"].includes(group) && !Number.isFinite(value) ||
      group==="recycled" && typeof value!=="boolean" ||
      group==="mistake" && (!idValid(value.paper)||!Number.isInteger(value.number)||!Number.isInteger(value.due)||!Number.isInteger(value.stage)||typeof value.reason!=="string") ||
      group==="study" && (typeof value!=="string"||value.length>1000) ||
      group==="plan" && (!/^\d{4}-\d{2}-\d{2}-[a-z-]+$/.test(id)||typeof value!=="boolean") ||
      group==="interview" && (!value.answers||typeof value.answers!=="object"))) throw new Error("data");
  const array=syncArrays.has(group);
  const key=syncGroups[group];
  const records=read(key,array?[]:{});
  const index=array?records.findIndex(entry=>entry.id===id):id;
  if (JSON.stringify(records[index])!==JSON.stringify(expected)) return false;
  if (array) {
    if (index>=0) records.splice(index,1);
    if (value!==null) records.push(value);
  } else if (value===null) delete records[id];
  else records[id]=value;
  localStorage.setItem(key,JSON.stringify(records));
  if (group==="attempts") {
    const existing=attempts.findIndex(entry=>entry.id===id);
    if (existing>=0) attempts.splice(existing,1);
    if (value!==null) attempts.push(value);
  }
  if (group==="selected") selectedPapers=readSelectedPapers();
  return true;
}

const syncMessages={off:"首次换设备时，请用已配对设备复制私有配对链接。",working:"正在同步每日进度和考试记录…",
  ready:"跨浏览器同步已完成",waiting:"有记录正在编辑，稍后自动同步。",offline:"同步暂时无法连接，联网后自动重试。",
  access:"配对链接无效或已停用。",other:"此浏览器已通过另一条私有链接配对。",
  capacity:"同步存储已满，新记录仍保存在这个浏览器。",data:"有同步数据无法读取，本机记录已保留。"};
function showSyncStatus() {
  const line=app.querySelector("[data-sync-status]");
  if (!line) return;
  const message=syncMessages[recordSync.status];
  if (line.textContent!==message) line.textContent=message;
  app.querySelector("[data-sync-copy]").hidden=!recordSync.linked;
}

function syncedRecordsChanged(groups) {
  const {screen,id}=route();
  if (screen==="plan"&&app.querySelector(".lesson-pane")) {refreshPlanProgress(); return;}
  if (["practice","study"].includes(screen)) return;
  if (screen!=="roadmap"&&groups.has("plan")&&groups.size===1) {
    refreshPlanProgress();
    return;
  }
  if (screen==="exam"&&id&&findAttempt(id)?.submittedAt===null) return;
  if (scoreDialog.open||dialog.open||screen==="interview") return;
  render();
}
const validImage = s => /^data:image\/png;base64,[A-Za-z0-9+\/=]+$/.test(s);
const validInterview = questions => questions===undefined || Array.isArray(questions) &&
  questions.every((q,i)=>q?.id===i+1 && [q.type,q.prompt,q.analysis,q.tips,q.source?.label,q.source?.locator]
    .every(value=>typeof value==="string"&&value.trim()) && /^https:\/\//.test(q.source?.url));
const validBank = (b,p) => b && Array.isArray(b.questions) && (b.questions.length || p.printed===true) &&
  validInterview(b.interview) &&
  Array.isArray(b.modules) && Array.isArray(b.materials) && Array.isArray(b.essay?.materials) &&
  b.essay?.tasks?.length &&
  (!b.book || ["objective","essay"].every(section=>Array.isArray(b.book[section]) &&
    b.book[section].length>0 && b.book[section].every(validImage))) &&
  (!b.choiceBlanks || Array.isArray(b.choiceBlanks) && b.choiceBlanks.every(page=>Array.isArray(page) &&
    page.every(a=>Array.isArray(a)&&a.length===5&&Number.isInteger(a[0])&&a[0]>=1&&a[0]<=120&&
      a.slice(1).every(n=>typeof n==="number"&&n>=0&&n<=100)))) &&
  (!b.optionAreas || Array.isArray(b.optionAreas) && b.optionAreas.every(page=>Array.isArray(page) &&
    page.every(a=>Array.isArray(a) && a.length===6 && Number.isInteger(a[0]) && a[0]>=1 && a[0]<=120 &&
      /^[A-D]$/.test(a[1]) && a.slice(2).every(n=>typeof n==="number" && n>=0 && n<=100)))) && b.questions.every((q,i)=>q.id===i+1 && q.stem && /^[A-D]$/.test(q.answer) &&
    q.analysis && ["A","B","C","D"].every(l=>typeof q.options?.[l]==="string") &&
    (!q.image || validImage(q.image)) && (!q.optionImages || ["A","B","C","D"].every(l=>validImage(q.optionImages[l]))));

function privatePapers() {
  const saved=read(privateCatalogKey,[]);
  return Array.isArray(saved)?saved.filter(p=>validPaper(p)&&p.id.startsWith("personal-")):[];
}
function mergeCatalog() {
  catalog=published;
  essayByNumber=new Map(catalog.filter(p=>p.essayOnly&&p.setNumber>=16).map(p=>[p.setNumber,p]));
}
mergeCatalog();

async function sha256(bytes) {
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  return Array.from(digest,b=>b.toString(16).padStart(2,"0")).join("");
}

function openingStatus(id,label) {
  const opening=openingPapers.get(id);
  if (!opening || opening.label===label) return;
  opening.label=label;
  for (const el of app.querySelectorAll('[data-opening-label="'+id+'"]')) el.textContent=label;
}

async function tryPaperCache(useStore) {
  let timer;
  try {
    return await Promise.race([
      caches.open("xiang-exam-paper-versions").then(useStore),
      new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1500);}),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadPaperBytes(url,id) {
  openingStatus(id,"正在下载试卷…");
  const controller=new AbortController();
  let timer;
  const resetTimeout=()=>{
    clearTimeout(timer);
    timer=setTimeout(()=>controller.abort(),20000);
  };
  resetTimeout();
  try {
    const response=await fetch(url,{cache:"no-cache",signal:controller.signal});
    if (!response.ok) throw new Error("试卷下载失败，请稍后重试。");
    resetTimeout();
    if (!response.body?.getReader) return await response.arrayBuffer();
    const reader=response.body.getReader();
    const total=response.headers.has("Content-Encoding")?0:Number(response.headers.get("Content-Length"));
    const chunks=[];
    let received=0;
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      resetTimeout();
      chunks.push(value);
      received+=value.byteLength;
      const amount=total>0&&received<=total?Math.min(99,Math.floor(100*received/total))+"%":Math.ceil(received/1024)+" KB";
      openingStatus(id,"正在下载 "+amount);
    }
    return await new Blob(chunks).arrayBuffer();
  } catch (error) {
    if (controller.signal.aborted) throw new Error("试卷下载超时，请检查网络后重试。");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function getPack(paper, download = false, requireCache = false) {
  if (!validPaper(paper)) throw new Error("试卷版本无效");
  const key = keyOf(paper);
  if (!requireCache && packs.has(key)) return packs.get(key);
  const requestKey=key+(requireCache?"@offline":download?"@download":"@cache");
  if (activeRequests.has(requestKey)) return activeRequests.get(requestKey);
  const task = (async ()=>{
    const url=new URL(paper.path,location.href);
    url.searchParams.set("sha256",paper.sha256);
    const saved=await tryPaperCache(async store=>{
      for (const path of [url.href,paper.path]) {
        const response=await store.match(path);
        if (!response?.ok) continue;
        const raw=await response.arrayBuffer();
        if (await sha256(raw)===paper.sha256) return raw;
      }
      return null;
    });
    if (!saved && !download) return null;
    const raw=saved||await downloadPaperBytes(url,paper.id);
    openingStatus(paper.id,"正在校验试卷…");
    if (!saved && await sha256(raw)!==paper.sha256) throw new Error("试卷校验未通过，请检查更新后重试。");
    const bank = JSON.parse(new TextDecoder().decode(raw));
    if (!validBank(bank,paper)||(bank.interview?.length??0)!==(paper.interviewCount??0)) throw new Error("试卷内容格式有误");
    if (!saved) {
      const stored=await tryPaperCache(async store=>{
        await store.put(url.href,new Response(raw,{headers:{"Content-Type":"application/json"}}));
        return true;
      });
      if (requireCache && !stored) throw new Error("试卷离线保存失败，请检查设备存储后重试。");
    }
    packs.set(key,bank);
    return bank;
  })().finally(()=>activeRequests.delete(requestKey));
  activeRequests.set(requestKey,task);
  return task;
}

async function updateCatalog() {
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),8000);
  try {
    const response = await fetch("./papers/catalog.json",{cache:"no-store",signal:controller.signal});
    if (!response.ok) throw new Error();
    const value = await response.json();
    if (value.schema!==1 || !Array.isArray(value.papers) || !value.papers.every(validPaper) ||
      new Set(value.papers.map(p=>p.id)).size!==value.papers.length) throw new Error();
    const numbers=value.papers.map(p=>p.setNumber).filter(n=>n!==undefined);
    if (new Set(numbers).size!==numbers.length) throw new Error();
    const changed=JSON.stringify(published)!==JSON.stringify(value.papers);
    published=value.papers;
    mergeCatalog();
    try { localStorage.setItem(catalogKey,JSON.stringify(published)); } catch {}
    return changed;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}
function refreshCatalogView(changed) {
  if (changed && ["plan","roadmap","hall","recycle","history","result"].includes(route().screen)) return render();
}
async function examLayout(attempt, bank) {
  if (examLayouts.has(bank)) return examLayouts.get(bank);
  const edition=catalog.find(p=>p.id===attempt.paper.id&&p.layoutFor?.includes(attempt.paper.version));
  if (!edition) return bank;
  try {
    const layout=await getPack(edition,true);
    if (layout.book && layout.choiceBlanks && ["questions","modules","materials","essay"].every(
      key=>JSON.stringify(bank[key])===JSON.stringify(layout[key]))) {
      examLayouts.set(bank,layout);
      return layout;
    }
  } catch {}
  return bank;
}
const url = (screen,id="") => "#"+screen+(id?"/"+encodeURIComponent(id):"");
const go = (screen,id) => { location.hash=url(screen,id); };
function route() {
  const [screen,id,question] = location.hash.slice(1).split("/");
  return { screen:["plan","bank","roadmap","rewrite","study","practice","hall","recycle","paper","exam","result","history","interview"].includes(screen)?screen:"plan",id,question };
}
const planStorage = "xiang-exam-daily-plan";
const planCourseKey = "xiang-exam-plan-course";
const planDate = () => new Intl.DateTimeFormat("zh-CN", {
  timeZone:"Asia/Shanghai", year:"numeric", month:"2-digit", day:"2-digit"
}).format();
const planStart = Date.UTC(2026,11,17);
const startLabel= new Date(planStart).toISOString().slice(0,10).replaceAll("-","/");
// Existing synced reviews and timers count days from December 16.
const recordDay=day=>day+(planStart-Date.UTC(2026,11,16))/86400000;
function planDay(date) {
  const [year,month,day]=date.split("/").map(Number);
  return Math.max(0,Math.floor((Date.UTC(year,month-1,day)-planStart)/86400000));
}
const dailyPaperIds = [...Array.from({length:14},(_,i)=>"printed-"+String(i+1).padStart(2,"0")),"december-2026-mock-015"];
const dataCourse = "BV1f4411C7z5";
const reasoningCourse = "BV1uDjV6eESr";
const languageCourse = "BV11a4y1j7kq";
const mathCourse = "BV1nE411o7qp";
const planTopics = [
  ["资料分析 · 结构阅读与查数",dataCourse,4,["locate","dataStatements"],"data-locate"],
  ["资料分析 · 速算与比值比较",dataCourse,5,["share","ratio","average"],"data-calc1"],
  ["判断推理 · 图形中的位置和移动",reasoningCourse,1,["movement","symmetry"],"reason-move"],
  ["言语理解 · 中心理解",languageCourse,3,["mainIdea","intent"],"lang-main1"],
  ["数量关系 · 工程效率",mathCourse,6,["work"],"math-work"],
  ["资料分析 · 速算复练",dataCourse,6,["share","average","ratio"],"data-calc2"],
  ["资料分析 · 统计术语和口径",dataCourse,3,["direct","locate","rate"],"data-term"],
  ["判断推理 · 图形数量规律",reasoningCourse,3,["figureCount"],"reason-count"],
  ["言语理解 · 标题填入",languageCourse,6,["headline"],"lang-title"],
  ["判断推理 · 定义判断",reasoningCourse,7,["definition","definitionExclude"],"reason-def"],
  ["数量关系 · 行程问题",mathCourse,7,["travel"],"math-travel"],
  ["判断推理 · 六面体及视图",reasoningCourse,5,["cubeNet"],"reason-cube"],
  ["言语理解 · 细节判断",languageCourse,7,["readingEvidence"],"lang-detail"],
  ["判断推理 · 类比推理",reasoningCourse,8,["analogy","analogyRole","analogyOrder","analogyFill","analogyWords","taxonomy"],"reason-analogy"],
  ["言语理解 · 语句排序",languageCourse,9,["sentenceOrder"],"lang-order"],
  ["判断推理 · 加强论证",reasoningCourse,12,["strengthen"],"reason-strength"],
  ["数量关系 · 排列组合",mathCourse,9,["count"],"math-comb"],
  ["言语理解 · 语句填空",languageCourse,10,["sentenceGap"],"lang-fill"],
  ["数量关系 · 概率",mathCourse,10,["chance"],"math-prob"],
  ["判断推理 · 削弱论证",reasoningCourse,13,["weaken"],"reason-weaken"],
  ["言语理解 · 接语推断",languageCourse,11,["nextParagraph"],"lang-next"],
  ["言语理解 · 逻辑填空",languageCourse,12,["wordGaps","wordGap"],"lang-blank1"],
  ["判断推理 · 截面图",reasoningCourse,6,["sectionView"],"reason-section"],
  ["数量关系 · 几何",mathCourse,13,["solid","plane"],"math-geo"],
  ["言语理解 · 中心与行文脉络",languageCourse,5,["mainIdea","intent"],"lang-main2"],
  ["言语理解 · 词义辨析",languageCourse,14,["wordGaps","wordGap"],"lang-blank2"]
];
const gongjiTopics = [
  ["gongji-pol","政治理论（习思想/重要全会/党政方针）"],
  ["gongji-law","高频法律（宪法/行政法/民法/刑法/新治安法）"],
  ["gongji-phil","马哲与政经（唯物论/辩证法/认识论/政经）"],
  ["gongji-econ","经济常识（宏观调控/市场机制/财税指标）"],
  ["gongji-doc","公文与管理（法定文种/行文规范/行政管理）"],
  ["gongji-hist","科技人文与省情（党史/科技地理/湖湘文化）"]
];
const essayVideos = [["归纳概括",3],["综合分析",6],["提出对策",9],["应用文",12],["大作文",16]];
function essayLesson(paper) {
  return essayVideos[paper?.lesson]||essayVideos[0];
}
function essaySegment(day) {
  const paper=todayAssignment(day);
  const [type,page]=essayLesson(paper);
  const ep=window.XiangVideos?.BV1YM4y137h3?.[page-1];
  const totalSec=ep?.[2]||1200;
  const step=1200;
  let seen=0;
  for (let d=0;d<day;d++) if (essayLesson(todayAssignment(d))[1]===page) seen++;
  const slots=Math.max(1,Math.ceil(totalSec/step));
  const offset=(seen%slots)*step;
  const end=Math.min(totalSec,offset+step);
  return {type,page,offset,end,totalSec,minutes:Math.max(1,Math.ceil((end-offset)/60))};
}
const dailySchedule = [
  ["news",0,"时政视频与原文","每 5 天一次，包含视频观看与对照月报原文记笔记时间，梳理重点政策与关键词。"],
  ["lesson",0,"学 · 行测专项视频","包含视频学习与暂停推导记笔记时间，总结题型特征与解题步骤。"],
  ["objective",30,"记忆检测","合上笔记与讲义，纸笔独立完成今日所学视频配套检测，交卷后自动核对并生成错题。","objective"],
  ["errors",25,"复盘 · 本课错题","逐题重做刚才记忆检测中的错题，对照解析在纸上标明错因。","errors"],
  ["politics",15,"政治理论与常识每日练","每天固定 10 题（政治理论/马哲 4 题 + 高频法律 3 题 + 经济/公文/科技人文省情 3 题），纸笔独立作答，交卷核对解析并自动沉淀错题。","politics"],
  ["recall",20,"历史错题巩固","重做往日到期的历史错题（暂无到期旧题时加练 5 道政治理论与常识巩固）。","recall"],
  ["essay",150,"整套申论","纸笔限时 150 分钟，完成大作文后扫描交卷。","essay"],
  ["essay-video",20,"申论视频解析","包含分段视频讲解与记笔记时间，记录老师如何找点和组织答案。"],
  ["essay-review",10,"申论复盘","对照自己的原答、视频方法和材料，找出一处失分原因。","essay-review"],
  ["rewrite",15,"申论改写","重写刚才复盘的一题或一段，扫描后比较两次评分。","rewrite"],
  ["interview",20,"面试一题","3 分钟列提纲，9 分钟手写，3 分钟口述，5 分钟复盘。","interview"],
  ["exercise",60,"运动","运动一小时。"],
];

function durationText(minutes) {
  const hours=Math.floor(minutes/60), rest=minutes%60;
  return hours?hours+" 小时"+(rest?" "+rest+" 分钟":""):rest+" 分钟";
}
const dailyStudyMin = 465;
const dailyStudyLimit = 510;
function planSummary(day) {
  const total=scheduleForDay(day).reduce((sum,[key,n])=>sum+(key==="exercise"?0:n),0);
  return "学习约 "+durationText(total)+"（目标 "+durationText(dailyStudyMin)+"–"+durationText(dailyStudyLimit)+"）· 运动 1 小时 · 自选开始时间，休息自定";
}

function videoSplitText(meta) {
  return meta?"视频 "+durationText(meta.videoMin)+" + 记笔记 "+durationText(meta.noteMin):"";
}

function scheduleForDay(day) {
  return computeDayPlan(day).rows;
}

const newsCycle = 5;
const minNewsYM = 2026 * 12;
const newsPdfMeta = {
  "8":[25,"ir5P046xzhkb"], "7":[34,"iI03m46xzh4f"],
  "6":[47,"iZVrD46xzg9e"], "5":[26,"iHk7R46xzfpe"],
  "4":[30,"iryVI46xzeve"], "3":[35,"i1VCT3m1x19a"],
  "2":[10,"ilYtO3m1x0wh"], "1":[29,"icxsz3hyi2lg"]
};
const newsKey = (year,month) => year===2026 ? String(month) : year+"-"+month;
const newsLabel = (year,month) => year+" 年 "+month+" 月";
function parseNewsKey(raw) {
  if (!raw) return null;
  const text=String(raw);
  if (/^\d{4}-\d{1,2}$/.test(text)) {
    const [year,month]=text.split("-").map(Number);
    return month>=1&&month<=12?{year,month,key:newsKey(year,month)}:null;
  }
  const month=Number(text);
  return Number.isInteger(month)&&month>=1&&month<=12?{year:2026,month,key:String(month)}:null;
}
function sortedNewsQuizKeys() {
  return Object.keys(window.XiangNewsQuizzes||{})
    .map(parseNewsKey)
    .filter(info=>info&&window.XiangNewsQuizzes[info.key]?.length)
    .sort((a,b)=>(b.year*12+b.month)-(a.year*12+a.month));
}
function newsVideoInfo(year,month) {
  const prefix=year+"年"+month+"月时政";
  for (const bv of ["BV1NG411F783","BV1LBrTYxESr"]) {
    const matches=(window.XiangVideos?.[bv]||[]).flatMap(([title,,seconds],i)=>
      title.replace("【","").startsWith(prefix)?[{page:i+1,seconds}]:[]);
    if (matches.length) {
      return {
        bv, page:matches[0].page, seconds:matches[0].seconds,
        minutes:Math.ceil(matches[0].seconds/60),
        allPages:matches.map(m=>m.page)
      };
    }
  }
  return {bv:"",page:0,seconds:5400,minutes:90,allPages:[]};
}
const hasNews = day => (day+1)%newsCycle===0;
function newsSession(day) {
  const safeDay=Math.max(0,Math.floor(Number(day)||0));
  const targetSlot=Math.floor(safeDay/newsCycle);
  const counts=new Map();
  let chosenYM=minNewsYM, lastYM=-1, review=false;
  for (let slot=0;slot<=targetSlot;slot++) {
    const d=slot*newsCycle+newsCycle-1;
    const dt=new Date(planStart+d*86400000);
    const latestYM=Math.max(minNewsYM,dt.getUTCFullYear()*12+dt.getUTCMonth()-1);
    let minCount=Infinity;
    for (let ym=latestYM;ym>=minNewsYM;ym--) {
      const c=counts.get(ym)||0;
      if (c<minCount) minCount=c;
    }
    let pick=-1;
    for (let ym=latestYM;ym>=minNewsYM;ym--) {
      if ((counts.get(ym)||0)===minCount) {
        if (pick<0) pick=ym;
        if (minCount===0||ym!==lastYM) { pick=ym; break; }
      }
    }
    chosenYM=pick;
    lastYM=pick;
    review=minCount>0;
    counts.set(pick,minCount+1);
  }
  const year=Math.floor(chosenYM/12), month=(chosenYM%12)+1;
  const key=newsKey(year,month);
  const pdf=newsPdfMeta[key]||null;
  const digest=window.XiangNewsDigests?.[key]||null;
  const video=newsVideoInfo(year,month);
  return {
    slot:targetSlot, review, year, month, key,
    pages:pdf?pdf[0]:0, id:pdf?pdf[1]:"",
    hasPdf:Boolean(pdf), hasDigest:Boolean(digest),
    first:1, last:pdf?pdf[0]:0,
    ...video
  };
}
function newsArchiveLinks() {
  const items=[];
  for (let m=10;m>=1;m--) {
    const info=newsVideoInfo(2026,m);
    if (info.bv&&info.page) items.push(courseLink(info.bv,info.page,"2026年"+m+"月",0));
  }
  return items.length?'<details><summary>已收录全部月度时政视频（2026 年 1–10 月）</summary>'+items.join("")+'</details>':"";
}
function newsVideo(day) {
  const {year,month,bv,page,seconds,allPages}=newsSession(day);
  if (bv&&page&&window.XiangVideos?.[bv]?.[page-1]) {
    return '<p>配套视频 · '+(bv==="BV1LBrTYxESr"?"时政梳理精讲":"月度时政热点串讲")+' · 时长 '+videoTime(seconds)+'</p>'+
      courseLink(bv,page,"时政",0)+(allPages.length>1?
        '<details><summary>本月全部讲解（共 '+allPages.length+' 集）</summary>'+allPages.map(p=>courseLink(bv,p,"时政")).join("")+'</details>':"")+
      newsArchiveLinks();
  }
  const q=encodeURIComponent(year+"年"+month+"月时政热点串讲");
  return '<p>配套视频 · '+newsLabel(year,month)+'时政串讲（视频待合集更新，建议先精读下方要点并去 B 站检索最新讲解）</p>'+
    '<p><a class="button secondary" target="_blank" rel="noopener noreferrer" href="https://www.bilibili.com/video/BV1NG411F783/">查看章晓铭月度时政合集</a> '+
    '<a class="button secondary" target="_blank" rel="noopener noreferrer" href="https://search.bilibili.com/all?keyword='+q+'">B 站搜索本月时政视频</a></p>'+
    newsArchiveLinks();
}
function newsSources(day) {
  const {year,month,id,first,last,review,hasPdf,hasDigest}=newsSession(day);
  const label=newsLabel(year,month);
  const phase=review?"复习 · 先回忆再对照原文":"精读 · 对照视频与要点梳理";
  const reading=hasPdf?
    '<p><button type="button" class="button" data-news-day="'+day+'">点击阅读</button> <strong>时政月报 · '+label+' · 第 '+first+'–'+last+' 页</strong>（'+phase+'）</p>'+
    '<p><a target="_blank" rel="noopener noreferrer" href="https://wenchaoedu.lanzouw.com/'+id+'">网盘下载</a> · '+
    '<a target="_blank" rel="noopener noreferrer" href="https://wenchaoedu.lanzouw.com/b0mbgsd4f">全部月报</a></p>':
    hasDigest?
    '<p><button type="button" class="button" data-news-day="'+day+'">点击阅读</button> <strong>时政要点讲义 · '+label+'</strong>（'+phase+' · 内置精读版）</p>'+
    '<p><a target="_blank" rel="noopener noreferrer" href="https://wenchaoedu.lanzouw.com/b0mbgsd4f">全部月报网盘</a></p>':
    '<p><strong>时政月报 · '+label+'</strong>（待该月结束后补充月报讲义与专项题库）</p>'+
    '<p><a target="_blank" rel="noopener noreferrer" href="https://wenchaoedu.lanzouw.com/b0mbgsd4f">全部月报网盘</a></p>';
  return reading+newsVideo(day)+"最新政策补充："+ '<p><a href="https://www.gov.cn/" target="_blank" rel="noopener noreferrer">中国政府网</a> · '+
    '<a href="https://www.hunan.gov.cn/" target="_blank" rel="noopener noreferrer">湖南省政府门户网站</a></p>';
}

function openNews(day) {
  const {year,month,key,first,hasPdf,hasDigest}=newsSession(day);
  const label=newsLabel(year,month);
  const box=document.createElement("dialog");
  box.className="news-reader";
  box.setAttribute("aria-label","时政月报阅读");
  box.innerHTML='<div class="news-bar"><strong></strong><button>关闭</button></div><div class="news-body">正在打开月报…</div>';
  const close=box.querySelector("button");
  const body=box.querySelector(".news-body");
  const title=box.querySelector("strong");
  title.textContent=label+"时政 · 上下滑动阅读";
  close.onclick=()=>box.close();
  box.onclose=()=>box.remove();
  document.body.append(box);
  box.showModal();
  if (hasPdf) {
    const file="./news/"+year+"-"+month+".pdf";
    import("./news-reader.mjs?v=79").then(reader=>{
      if (box.open) return reader.read(box,body,file,first);
    }).catch(()=>{body.textContent="加载失败，请关闭后重试。";});
    return;
  }
  if (hasDigest) {
    const sections=window.XiangNewsDigests[key]||[];
    body.innerHTML='<article class="news-digest"><h2>'+html(label)+'时政核心考点精读</h2>'+
      sections.map(([heading,points])=>'<section><h3>'+html(heading)+'</h3><ul>'+
        points.map(p=>'<li>'+html(p)+'</li>').join("")+'</ul></section>').join("")+
      '<p class="news-digest-note">建议：边读边在纸质笔记本上标出会议名称、核心提法、数字与时间节点，随后完成本项记忆检测。</p></article>';
    return;
  }
  body.innerHTML='<article class="news-digest"><h2>'+html(label)+'时政</h2><p>该月尚未结束或月报尚未发布，待月度结束后补充完整讲义与题库。</p></article>';
}

function readDailyProgress(date) {
  const prefix=date.replaceAll("/","-")+"-";
  return new Set(Object.entries(read(planProgressKey,{})).filter(([id,value])=>id.startsWith(prefix)&&value===true)
    .map(([id])=>id.slice(prefix.length)));
}

function migratePlanProgress() {
  const saved=read(planStorage,null);
  if (!saved||!/^\d{4}\/\d{2}\/\d{2}$/.test(saved.date)||!Array.isArray(saved.completed)) return;
  const records=read(planProgressKey,{});
  for (const task of saved.completed) {
    if (typeof task!=="string"||!/^[-a-z]+$/.test(task)) continue;
    const id=saved.date.replaceAll("/","-")+"-"+task;
    if (!Object.hasOwn(records,id)) records[id]=true;
  }
  localStorage.setItem(planProgressKey,JSON.stringify(records));
  localStorage.removeItem(planStorage);
}

function planPapers() {
  const recycled=read(recycledPapersKey,{});
  return catalog.filter(paper=>!recycled[paper.id]);
}

function planExamAction(subject,paper,interview,day,showDetail=true) {
  if (Object.hasOwn(studyLabels,subject)) return studyLink(subject,day);
  if (subject==="practice") return link("开始同考点练习","practice",String(day));

  if (subject==="interview") return interview?
    (showDetail?'<p>'+html(numberedTitle(interview.paper))+' · 第 '+interview.question+' 题</p>':"")+
    '<a class="button primary" href="'+url("interview",interview.paper.id)+'/'+interview.question+'">开始面试</a>':
    '<p>今日暂无排定的面试题。</p>';
  const label=sections[subject].short;
  const existing=paper&&attempts.some(a=>a.paper.id===paper.id&&a.section===subject&&a.submittedAt===null);
  return '<button class="button primary" data-start="'+subject+'" data-id="'+html(paper?.id)+'"'+(paper?"":" disabled")+'>'+
    (existing?"继续":"开始")+label+'</button>';
}

function planCourseLinks(lessons,offset=0,end=0) {
  return '<ul class="plan-course-links">'+lessons.map(({page,title,seconds})=>{
    const start=seconds>offset?offset:0;
    const stop=end>start?Math.min(seconds,end):Math.min(seconds,start+1800);
    const segMin=Math.max(1,Math.ceil((stop-start)/60));
    return '<li>'+courseLink("BV1hM4m1U7rA",page,"P"+page+" · "+title,start)+
      ' <small>本次看 '+videoTime(start)+'–'+videoTime(stop)+'（'+segMin+' 分钟 / 全长 '+videoTime(seconds)+'）</small></li>';
  }).join("")+'</ul>';
}

const videoNames={
  [dataCourse]:"资料分析 · 刘文超",[reasoningCourse]:"判断推理 · 郝曜华",
  [languageCourse]:"言语理解 · 霍克",[mathCourse]:"数量关系 · 刘文超",
  BV1LBrTYxESr:"时政梳理精讲",BV1NG411F783:"公考章晓铭 · 月度时政",
  BV1YM4y137h3:"小马哥 · 申论系统课",BV1NE41117dp:"小马哥 · 申论刷题"
};

function videoTime(seconds) {
  return Math.floor(seconds/60)+"分"+String(seconds%60).padStart(2,"0")+"秒";
}
function courseLink(id,page,title,offset=0) {
  const video=window.XiangVideos?.[id]?.[page-1];
  if (!video) return "<span>课程目录未加载，请刷新重试。</span>";
  return '<button type="button" class="watch-course" data-video="'+id+'" data-episode="'+page+'" data-offset="'+offset+'">▶ '+html(videoNames[id])+" · P"+page+" · "+html(video[0])+" · "+videoTime(video[2])+(offset?" · 从 "+videoTime(offset)+" 看起":"")+'</button>';
}
function videoLibrary() {
  if (!window.XiangVideos) return "";
  const entries=Object.entries(videoNames).filter(([id])=>window.XiangVideos[id]?.length);
  const total=entries.reduce((sum,[id])=>sum+window.XiangVideos[id].length,0);
  return '<details class="course-library"><summary>全部课程 · '+entries.length+' 门 · '+total+' 集</summary>'+
    entries.map(([id,name])=>'<p>'+'<button class="watch-course" data-video="'+id+'" data-episode="1">'+name+" · "+window.XiangVideos[id].length+' 集</button>'+'</p>').join("")+'</details>';
}
function biliExternalUrl(id,p,t=0) {
  const params=new URLSearchParams({p:String(p)});
  if (Number(t)>0) params.set("t",String(t));
  return "https://www.bilibili.com/video/"+encodeURIComponent(id)+"?"+params;
}
function videoHdBar(id,p,t=0) {
  return '<div class="video-hd-bar"><span>若内嵌窗口受浏览器限制无法登录或调倍速，可直达 B 站观看高清倍速版：</span>'+
    '<a class="button secondary video-hd-link" target="_blank" rel="noopener noreferrer" href="'+biliExternalUrl(id,p,t)+'">登录 B 站看高清 / 调倍速</a></div>';
}
function loadCourseFrame(frame,id,p,t,auto) {
  const ep=window.XiangVideos?.[id]?.[Number(p)-1];
  if (!ep) return;
  frame.title=ep[0];
  frame.removeAttribute("sandbox");
  frame.allow="autoplay; fullscreen; picture-in-picture";
  frame.allowFullscreen=true;
  frame.src="https://player.bilibili.com/player.html?"+new URLSearchParams({
    bvid:id,cid:ep[1],p,t,autoplay:auto?1:0,poster:0,danmaku:0,high_quality:1,as_wide:1
  });
}
function openCourse(id,page,offset) {
  if (!window.XiangVideos?.[id]?.[page-1]) return;
  const box=document.createElement("dialog");
  box.className="course-player";
  box.setAttribute("aria-label","课程视频");
  box.innerHTML='<div class="news-bar"><strong>课程视频</strong><button type="button">关闭</button></div><select aria-label="选择课程"></select><select aria-label="选择分集"></select><iframe title="课程视频"></iframe><div class="course-hd-slot"></div><small>由哔哩哔哩提供，需联网；登录 B 站账号可解锁 1080P 高清与倍速。</small>';
  const [course,episode]=box.querySelectorAll("select");
  const frame=box.querySelector("iframe");
  const hdSlot=box.querySelector(".course-hd-slot");
  for (const [bv,label] of Object.entries(videoNames)) if (window.XiangVideos[bv]?.length) course.add(new Option(label,bv));
  function play(start=0) {
    const bv=course.value,p=Number(episode.value);
    const [,,duration]=window.XiangVideos[bv][p-1];
    const t=start<duration?start:0;
    loadCourseFrame(frame,bv,p,t,true);
    hdSlot.innerHTML=videoHdBar(bv,p,t);
  }
  function list(p,start) {
    episode.replaceChildren();
    window.XiangVideos[course.value].forEach(([title,,duration],i)=>episode.add(new Option("P"+(i+1)+" · "+title+" · "+videoTime(duration),String(i+1))));
    episode.value=String(p);
    play(start);
  }
  course.value=id;
  course.onchange=()=>list(1,0);
  episode.onchange=()=>play();
  box.querySelector("button").onclick=()=>box.close();
  box.onclose=()=>box.remove();
  document.body.append(box);
  box.showModal();
  list(page,offset);
}

function markSegment(day) {
  const list=(window.XiangMarkCourse||[]).slice(1).flatMap(({page,seconds})=>
    Array.from({length:Math.max(1,Math.ceil(seconds/1800))},(_,i)=>{
      const offset=i*1800, end=Math.min(seconds,offset+1800);
      return {page,offset,end,seconds:end-offset,minutes:Math.max(1,Math.ceil((end-offset)/60))};
    }));
  return list[day%list.length]||{page:2,offset:0,end:1800,seconds:1800,minutes:30};
}
function markPage(date,studyDay) {
  const saved=read(planCourseKey,{});
  return saved.date===date?saved.page:markSegment(studyDay).page;
}

function planCourse(date,studyDay) {
  const lessons=window.XiangMarkCourse??[];
  if (!lessons.length) return courseLink("BV1hM4m1U7rA",2,"马克课程");
  const saved=read(planCourseKey,{});
  const page=markPage(date,studyDay);
  if (page>lessons.length) return '<p>已排完全部课程，可从目录选集复习。</p>'+
    '<details><summary>全部 '+lessons.length+' 集</summary>'+planCourseLinks(lessons)+'</details>';
  const index=Math.max(0,lessons.findIndex(lesson=>lesson.page===page));
  const seg=markSegment(studyDay);
  const start=saved.date===date?0:seg.offset;
  const end=saved.date===date?Math.min(lessons[index].seconds,1800):seg.end;
  return '<label for="plan-course-start">从哪一集开始</label><select id="plan-course-start">'+
    lessons.map(lesson=>'<option value="'+lesson.page+'"'+(lesson===lessons[index]?" selected":"")+
      '>P'+lesson.page+' · '+html(lesson.title)+'</option>').join("")+'</select>'+
    '<div data-plan-course-links>'+planCourseLinks(lessons.slice(index,index+1),start,end)+'</div>'+
    '<details><summary>全部 '+lessons.length+' 集</summary>'+planCourseLinks(lessons)+'</details>';
}

// National Civil Service Exam (国考) high-frequency priority order across the 26 planTopics.
const planTopicOrder = [6,0,1,5,21,25,3,24,9,13,19,15,2,7,11,22,12,17,14,8,20,23,16,18,4,10];
function topicSessions() {
  return planTopicOrder.map(i=>planTopics[i]).map(topic=>{
    const seconds=window.XiangVideos?.[topic[1]]?.[topic[2]-1]?.[2]||3600;
    return {topic,offset:0,end:seconds,minutes:Math.ceil(seconds/60)};
  });
}
function computeDayPlan(targetDay) {
  const sessions=topicSessions();
  const safeDay=Math.max(0,Number.isFinite(targetDay)?Math.floor(targetDay):0);
  let lessonIdx=0;
  for (let d=0;d<=safeDay;d++) {
    const session=sessions[lessonIdx%sessions.length];
    const news=hasNews(d)?newsSession(d):null;
    const essayVid=essaySegment(d);
    let rows=dailySchedule.flatMap(row=>{
      if (row[0]==="news") return news?[[row[0],news.minutes+15,row[2],row[3],row[4],{videoMin:news.minutes,noteMin:15}]]:[];
      if (row[0]==="lesson") return [[row[0],session.minutes+20,row[2],row[3],row[4],{videoMin:session.minutes,noteMin:20}]];
      if (row[0]==="essay-video") return [[row[0],essayVid.minutes+10,row[2],row[3],row[4],{videoMin:essayVid.minutes,noteMin:10}]];
      if (row[0]==="recall"&&d===0) return [];
      return [row];
    });
    const total=list=>list.reduce((sum,[k,n])=>sum+(k==="exercise"?0:n),0);
    let hasLesson=true;
    if (news) {
      rows=rows.filter(([k])=>k!=="lesson");
      hasLesson=false;
    }
    if (d<safeDay) {
      if (hasLesson) lessonIdx++;
      continue;
    }
    let over=total(rows)-dailyStudyLimit;
    if (over>0) {
      rows=rows.map(row=>{
        const meta=row[5];
        if (over<=0||!meta) return row;
        const minNote=row[0]==="essay-video"?5:10;
        const cut=Math.min(over,Math.max(0,meta.noteMin-minNote));
        over-=cut;
        return [row[0],row[1]-cut,row[2],row[3],row[4],{videoMin:meta.videoMin,noteMin:meta.noteMin-cut}];
      });
    }
    for (const drop of [["recall"],["interview"]]) {
      if (total(rows)<=dailyStudyLimit) break;
      rows=rows.filter(([k])=>!drop.includes(k));
    }
    over=total(rows)-dailyStudyLimit;
    if (over>0) {
      rows=rows.map(row=>{
        if (over<=0||!["errors","objective"].includes(row[0])) return row;
        const cut=Math.min(over,Math.max(0,row[1]-15));
        over-=cut;
        return [row[0],row[1]-cut,...row.slice(2)];
      });
    }
    let short=dailyStudyMin-total(rows);
    if (short>0) {
      const mainKey=hasLesson?"lesson":"news";
      rows=rows.map(row=>{
        const meta=row[5];
        if (short<=0||!meta||row[0]!==mainKey) return row;
        const inc=Math.min(short,75);
        short-=inc;
        return [row[0],row[1]+inc,row[2],row[3],row[4],{videoMin:meta.videoMin,noteMin:meta.noteMin+inc}];
      });
      if (short>0) {
        rows=rows.map(row=>{
          const meta=row[5];
          if (short<=0||!meta||row[0]!=="essay-video") return row;
          const inc=short;
          short-=inc;
          return [row[0],row[1]+inc,row[2],row[3],row[4],{videoMin:meta.videoMin,noteMin:meta.noteMin+inc}];
        });
      }
    }
    return {studyDay:d,...session,news,hasNewsVideo:Boolean(news),hasLessonVideo:hasLesson,rows};
  }
}
function planSession(day) {
  return computeDayPlan(day);
}
function assignedVideo(day) {
  const {topic,offset,end}=planSession(day);
  return courseLink(topic[1],topic[2],topic[0],offset)+"<p>本集视频净时长 "+videoTime(end-offset)+" · "+topicSteps[planTopics.indexOf(topic)]+"</p>";
}

function dayTopic(day) {
  const {topic,news,hasNewsVideo}=computeDayPlan(day);
  if (hasNewsVideo) {
    const epTitle=news.bv&&news.page?window.XiangVideos?.[news.bv]?.[news.page-1]?.[0]:"";
    return {
      isNews:true,isCombo:false,year:news.year,month:news.month,newsKey:news.key,
      title:epTitle?newsLabel(news.year,news.month)+"时政 · "+epTitle:newsLabel(news.year,news.month)+"时政热点梳理",
      tags:["policy","statements","knowledge"]
    };
  }
  return {isNews:false,isCombo:false,title:topic[0]+" · P"+topic[2]+" · "+window.XiangVideos[topic[1]][topic[2]-1][0],tags:topic[3],courseKey:topic[4]};
}

function courseTitleByKey(key) {
  const pt=planTopics.find(t=>t[4]===key);
  if (pt) return pt[0]+" · 视频配套题库";
  const gt=gongjiTopics.find(t=>t[0]===key);
  if (gt) return "政治理论与常识 · "+gt[1];
  return "视频配套专项题库";
}

function textQuizItem(paperId,number) {
  if (!paperId) return null;
  if (paperId.startsWith("news-")) {
    const info=parseNewsKey(paperId.slice(5));
    const item=info?window.XiangNewsQuizzes?.[info.key]?.[number-1]:null;
    return item?{kind:"news",year:info.year,month:info.month,newsKey:info.key,number,title:newsLabel(info.year,info.month)+"时政专项题库（对应本月视频与讲义）",stem:item[0],options:item[1],answer:item[2],explain:item[3]}:null;
  }
  if (paperId.startsWith("course-")) {
    const key=paperId.slice(7);
    const item=window.XiangCourseQuizzes?.[key]?.[number-1];
    return item?{kind:"course",key,number,title:courseTitleByKey(key),stem:item[0],options:item[1],answer:item[2],explain:item[3]}:null;
  }
  return null;
}

function answerKeyOf(paper,number) {
  const tq=textQuizItem(paper,number);
  return tq?tq.answer:window.XiangPrintedPages?.[paper]?.key?.[number-1];
}

function newsQuizSets(key,limit=0) {
  const info=parseNewsKey(key);
  if (!info) return [];
  const list=window.XiangNewsQuizzes?.[info.key]||[];
  if (!list.length) return [];
  const len=limit>0?Math.min(limit,list.length):list.length;
  const numbers=Array.from({length:len},(_,i)=>i+1);
  return [{paper:{id:"news-"+info.key,title:newsLabel(info.year,info.month)+"时政专项题库（对应本月视频与讲义）"},numbers,isText:true}];
}

function courseQuizSets(key,title,limit=0) {
  const list=window.XiangCourseQuizzes?.[key]||[];
  if (!list.length) return [];
  const len=limit>0?Math.min(limit,list.length):list.length;
  const numbers=Array.from({length:len},(_,i)=>i+1);
  return [{paper:{id:"course-"+key,title:title+" · 视频配套题库"},numbers,isText:true}];
}

function planSpecialty(day) {
  const {isNews,year,month,newsKey:nKey,courseKey,title}=dayTopic(day);
  if (!isNews) return courseQuizSets(courseKey,title);
  const sets=newsQuizSets(nKey);
  if (sets.length) {
    sets[0].paper.title=title+" · 本月配套检测";
    return sets;
  }
  const latest=sortedNewsQuizKeys()[0];
  if (!latest) return [];
  const fallback=newsQuizSets(latest.key);
  if (fallback.length) fallback[0].paper.title=newsLabel(year,month)+"时政待月末补充 · 暂用 "+newsLabel(latest.year,latest.month)+" 时政巩固";
  return fallback;
}

function studyClock(day,key,minutes) {
  const storage="xiang-clock-"+recordDay(day)+"-"+key;
  let end=read(storage,0);
  if (!end) {
    end=Date.now()+minutes*60000;
    try { localStorage.setItem(storage,JSON.stringify(end)); } catch {}
  }
  return '<strong class="study-clock" data-study-clock="'+end+'"></strong>';
}

function studyQuestions(sets,mode) {
  let index=0;
  return sets.map(({paper,numbers,related,isText})=>{
      if (isText||paper.id.startsWith("news-")||paper.id.startsWith("course-")) {
        const firstItem=textQuizItem(paper.id,numbers[0]);
        const headingText=paper.title||firstItem?.title||"视频配套专项题库";
        return '<article class="paper-sheet readable-sheet printed-review news-quiz-sheet">'+
          '<h2>'+html(headingText)+'</h2>'+numbers.map(number=>{
            index++;
            const nq=textQuizItem(paper.id,number);
            if (!nq) return "";
            return '<section class="printed-review-question news-quiz-question"><h3>第 '+index+' 题</h3>'+
              '<p class="news-quiz-stem">'+html(nq.stem)+'</p>'+
              '<ol class="news-quiz-options">'+nq.options.map((opt,i)=>'<li><span class="news-opt-key">'+"ABCD"[i]+'.</span> '+html(opt)+'</li>').join("")+'</ol>'+
              (mode==="memory"?'<label class="study-choice">第 '+index+' 题 · 纸上选了 <select data-memory-answer="'+paper.id+'-'+number+'"><option value="">请选择</option><option>A</option><option>B</option><option>C</option><option>D</option><option>未答</option></select></label>':"")+
              '<details '+(mode==="memory"?"hidden ":"")+'class="printed-review-detail"><summary>答案与解析</summary><p class="review-answer">正确答案 '+nq.answer+'</p>'+
              '<p class="news-quiz-explain">'+html(nq.explain)+'</p>'+
              errorPicker(paper.id,number)+'</details>'+
              (["errors","recall"].includes(mode)?'<label class="study-choice">重做结果 <select data-retry="'+paper.id+'-'+number+'"><option value="">请选择</option><option>独立做对</option><option>仍需复习</option></select></label>':"")+'</section>';
          }).join("")+'</article>';
      }
      const printed=window.XiangPrintedPages[paper.id];
      const [,entries,materials]=window.XiangPrintedReview[paper.id];
      const shown=new Set();
      return '<article class="paper-sheet readable-sheet printed-review" data-review-pdf="'+printedPdfPath(paper.id)+'">'+
        '<h2>'+(related?'同模块加练 · ':'')+html(numberedTitle(paper))+'</h2>'+numbers.map(number=>{
          index++;
          const first=number>=101?101+5*Math.floor((number-101)/5):0;
          const material=first&&materials[first]&&!shown.has(first)?reviewClips(materials[first],"共用资料"):"";
          shown.add(first);
          return '<section class="printed-review-question"><h3>第 '+number+' 题</h3>'+
            (material?'<details open><summary>第 '+first+'—'+(first+4)+' 题共用资料</summary>'+material+'</details>':"")+
            reviewClips(entries[number][0],"题目与选项")+
            (mode==="memory"?'<label class="study-choice">第 '+index+' 题 · 纸上选了 <select data-memory-answer="'+paper.id+'-'+number+'"><option value="">请选择</option><option>A</option><option>B</option><option>C</option><option>D</option><option>未答</option></select></label>':"")+
            '<details '+(mode==="memory"?"hidden ":"")+'class="printed-review-detail"><summary>答案与解析</summary><p class="review-answer">正确答案 '+printed.key[number-1]+'</p>'+
            reviewClips(entries[number][1],"逐题解析",printed.marks)+
            (window.XiangObjectiveMethods?.question(paper.id,number,parts=>reviewClips(parts,"代入演算"))||"")+
            errorPicker(paper.id,number)+'</details>'+
            (["errors","recall"].includes(mode)?'<label class="study-choice">重做结果 <select data-retry="'+paper.id+'-'+number+'"><option value="">请选择</option><option>独立做对</option><option>仍需复习</option></select></label>':"")+'</section>';
        }).join("")+'</article>';
    }).join("");
}

function planPractice(day,review=false) {
  const {title,isNews}=dayTopic(day);
  if (review) return studyView("objective",String(day));
  const sets=planSpecialty(day);
  if (!sets.length) return link("← 每日计划","plan","","back-link")+'<p class="empty">当前没有可用的同考点题，请检查试卷目录或回收站。</p>';
  return link("← 每日计划","plan","","back-link")+heading("练 · "+title)+
    '<p>在纸上独立演算作答。完成一个题组后，展开每题下方的解析在纸上红笔复盘。</p>'+(isNews?"":assignedVideo(day))+
    studyQuestions(sets,"practice")+
    (day===planDay(planDate())?
      '<div class="plan-return actions"><button class="button primary" data-plan-finish="practice" data-plan-day="'+day+'">完成练习，进入同考点检测</button></div>':"");
}

const studyLabels={
  objective:"开始记忆检测","lesson-review":"复盘后开始检测",politics:"开始每日 10 题",recall:"开始巩固",errors:"重做错题",memory:"开始闭卷检测",
  "video-review":"开始课程自测","essay-review":"开始引导复盘",rewrite:"开始改写"
};
const errorReasons=["待确认错因","审题遗漏","知识点不熟","找错数据","公式用错","计算失误","选项混淆","用时过长"];

function studyLink(key,day) {
  const score=read(syncGroups.study,{})[recordDay(day)+"-"+key];
  return '<a class="button primary" href="#study/'+key+'/'+day+'">'+studyLabels[key]+'</a>'+
    (score?'<p>'+html(score)+'</p>':"");
}

function markStudyDone(key) {
  try { savePlanTask(planDate(),key,true); }
  catch { flash("计划进度保存失败，请检查浏览器存储。"); }
}

function errorPicker(id,number) {
  const saved=read(syncGroups.mistake,{})[id+"-"+number];
  return '<label class="study-choice">错题复习 <select data-error-reason="'+id+'-'+number+'"><option value="">未收录</option>'+
    errorReasons.map(reason=>'<option'+(saved?.reason===reason?" selected":"")+'>'+reason+'</option>').join("")+'</select></label>';
}

function recordError(input) {
  const key=input.dataset.errorReason;
  const errors=read(syncGroups.mistake,{});
  const split=key.lastIndexOf("-");
  const today=recordDay(planDay(planDate()));
  if (input.value) errors[key]={paper:key.slice(0,split),number:Number(key.slice(split+1)),reason:input.value,stage:0,due:today+1,last:today};
  else delete errors[key];
  try {
    localStorage.setItem(syncGroups.mistake,JSON.stringify(errors));
    recordSync?.schedule();
    flash(input.value?"已加入错题复习。":"已移出错题复习。");
  } catch { flash("错题保存失败，请检查本机存储。"); }
}

function dailyPoliticsSets(day) {
  const safeDay=Math.max(0,Math.floor(Number(day)||0));
  const picks=[
    ["gongji-pol",3],
    ["gongji-phil",1],
    ["gongji-law",3],
    ["gongji-econ",1],
    ["gongji-doc",1],
    ["gongji-hist",1]
  ];
  const sets=[];
  for (const [key,count] of picks) {
    const list=window.XiangCourseQuizzes?.[key]||[];
    if (!list.length) continue;
    const take=Math.min(count,list.length);
    const numbers=[];
    for (let i=0;i<take;i++) numbers.push(((safeDay*take+i)%list.length)+1);
    sets.push({paper:{id:"course-"+key,title:courseTitleByKey(key)},numbers,isText:true});
  }
  return sets;
}

function gongjiRecallSet(day) {
  const gt=gongjiTopics[day%gongjiTopics.length];
  const list=window.XiangCourseQuizzes?.[gt[0]]||[];
  if (!list.length) return [];
  const half=Math.floor(day/gongjiTopics.length)%2;
  const start=half*5;
  const numbers=Array.from({length:Math.min(5,Math.max(0,list.length-start))},(_,i)=>start+i+1);
  return numbers.length?[{paper:{id:"course-"+gt[0],title:"公基与常识 · "+gt[1]},numbers,isText:true,isGongjiFallback:true}]:[];
}

function reviewSets(day,mode) {
  const papers=planPapers().filter(p=>window.XiangPrintedReview?.[p.id]);
  const picked=new Map();
  const cap=mode==="recall"?5:10;
  const today=recordDay(day);
  const missedList=(read(syncGroups.study,{})[today+"-missed"]||"").split(",").filter(Boolean);
  const errors=Object.values(read(syncGroups.mistake,{})).sort((a,b)=>(a.due||0)-(b.due||0));
  function add(id,n) {
    if (picked.size>=cap) return;
    if (id.startsWith("news-")||id.startsWith("course-")) {
      const tq=textQuizItem(id,n);
      if (tq) picked.set(id+"-"+n,{paper:{id,title:tq.title},number:n,isText:true});
      return;
    }
    const paper=papers.find(p=>p.id===id);
    if (paper&&window.XiangPrintedReview[id][1][n]) picked.set(id+"-"+n,{paper,number:n});
  }
  if (mode==="errors") {
    for (const id of missedList) {
      const split=id.lastIndexOf("-");
      add(id.slice(0,split),Number(id.slice(split+1)));
    }
    // Also include mistakes manually marked today during practice/review, without pulling yesterday's or practice fallback.
    for (const item of errors) {
      if (item.last===today) add(item.paper,item.number);
    }
  } else if (mode==="recall") {
    const todaySet=new Set(missedList);
    for (const item of errors) {
      if (item.last===today) todaySet.add(item.paper+"-"+item.number);
    }
    for (const item of errors) {
      const id=item.paper+"-"+item.number;
      if (!todaySet.has(id)&&item.due<=today&&item.last!==today) add(item.paper,item.number);
    }
    if (!picked.size) return gongjiRecallSet(day);
  } else {
    for (const item of errors) {
      if (item.due<=today||(mode==="memory"&&item.last===today)) add(item.paper,item.number);
    }
    if (!picked.size||mode==="memory") {
      for (const set of planSpecialty(day)) for (const n of set.numbers) add(set.paper.id,n);
      if (mode==="memory") {
        for (let back=1;back<=Math.min(day,7)&&picked.size<cap;back++) {
          for (const set of planSpecialty(day-back)) for (const n of set.numbers) add(set.paper.id,n);
        }
      }
    }
  }
  const groups=new Map();
  for (const {paper,number,isText} of picked.values()) {
    if (!groups.has(paper.id)) groups.set(paper.id,{paper,numbers:[],isText});
    groups.get(paper.id).numbers.push(number);
  }
  return [...groups.values()];
}

function guidedLessonReview(day,preview=false,submission="") {
  const {topic}=planSession(day);
  const methods=window.XiangObjectiveMethods?.guide(topic[3])||[];
  const stepTip=topicSteps[planTopics.indexOf(topic)]||"";
  const cueHtml=methods.length?methods.map(m=>"<p><strong>"+html(m.title)+"</strong>："+html(m.trigger)+"</p>").join(""):"<p>回忆题干最常出现的关键词、数据口径或问法特征。</p>";
  const stepsHtml=(stepTip?"<p><strong>本课核心动作</strong>："+html(stepTip)+"</p>":"")+
    (methods.length?methods.map(m=>"<p><strong>"+html(m.title)+"</strong></p><ol>"+m.steps.map(s=>"<li>"+html(s)+"</li>").join("")+"</ol>").join(""):"");
  const trapHtml=methods.length?methods.map(m=>"<p><strong>"+html(m.title)+"</strong>："+html(m.trap)+"</p>").join(""):"<p>对照错项最常见的偷换概念、口径错位或逻辑跳跃逐一排除。</p>";
  const cards=[
    ["第 1 步 · 认题线索","合上笔记，在纸上手写「"+topic[0]+"」的题干识别特征词。","先在纸上写再点 · 核对识别线索",cueHtml,"我已在纸上闭卷写出识别线索并核对"],
    ["第 2 步 · 起手与通法","在纸上写出遇到这类题的第一步和后续推进步骤，并重演一道视频例题。","先在纸上写再点 · 核对标准通法步骤",stepsHtml,"我已在纸上理顺起手动作并验证例题"],
    ["第 3 步 · 避坑与排查","在纸上写出本课最容易出错的一步、常见陷阱及排除依据。","先在纸上写再点 · 核对易错避坑清单",trapHtml,"我已在纸上记下本课易错点与排除依据"]
  ];
  const levels=["熟练，直接同考点刷题","基本掌握，做题中巩固","还有卡点，先回看对应片段"];
  return '<article class="paper-sheet readable-sheet guide-review">'+
    '<div class="guide-bar"><h3>'+html(topic[0])+'</h3><span class="guide-badge" data-guide-progress>已完成 0 / '+cards.length+' 步</span></div>'+
    '<p class="guide-paper-note">全程在纸质笔记本上手写复盘，无需在软件内打字或书写。</p>'+
    '<details class="guide-video"><summary>卡壳时再回看本课视频</summary>'+assignedVideo(day)+'</details>'+
    cards.map(([tag,ask,hintLabel,hintBody,checkText])=>
      '<section class="guide-card"><span class="guide-step-tag">'+tag+'</span><p class="guide-ask">'+html(ask)+'</p>'+
      '<details class="guide-hint"><summary>'+hintLabel+'</summary><div class="guide-hint-body">'+hintBody+'</div></details>'+
      '<label class="study-step"><input type="checkbox" data-step> '+checkText+'</label></section>'
    ).join("")+
    '<fieldset class="guide-check"><legend>掌握度自评</legend><div class="guide-levels">'+
    levels.map((label,i)=>'<label class="guide-pill"><input type="radio" name="guide-level-'+day+'" data-guide-level value="'+label+'"'+(i===1?' checked':'')+'><span>'+label+'</span></label>').join("")+
    '</div><p class="guide-tip" data-guide-tip hidden>提示：可展开上方「卡壳时再回看本课视频」，重点听刚才卡住的那一步再进入练习。</p></fieldset>'+
    (preview?'<p class="guide-preview-note">预览模式：可先体验三步引导复盘与展开核对，计划开始后将记录完成进度。</p>':submission)+
    '</article>';
}

function studyView(key,rawDay) {
  const day=planDay(planDate());
  const back=link("← 每日计划","plan","","back-link");
  if (planDate()<startLabel||!Object.hasOwn(studyLabels,key)||String(day)!==rawDay) return back+"<p>请从今天的计划打开任务。</p>";
  const row=scheduleForDay(day).find(task=>task[0]===key);
  if(!row) return back+"<p>今日任务已调整，请返回每日计划。</p>";
  const intro=back+heading(row[2],row[3]);
  const submission='<div class="actions"><button class="button primary" data-study-submit="'+key+'" data-day="'+day+'">'+
    (["objective","memory","politics"].includes(key)?"交卷并核对":key==="lesson-review"?"完成复盘，开始同考点练习":"完成并返回计划")+'</button><span role="status" data-study-feedback></span></div>';
  if (["objective","memory","errors","recall","politics"].includes(key)) {
    const sets=key==="objective"?planSpecialty(day):key==="politics"?dailyPoliticsSets(day):reviewSets(day,key);
    if (!sets.length) {
      if (key==="errors") {
        const doneBtn='<div class="actions"><button class="button primary" data-study-submit="errors" data-day="'+day+'">确认今日无遗留错题，进入下一项</button><span role="status" data-study-feedback></span></div>';
        return intro+'<h2>'+html(dayTopic(day).title)+'</h2><p>今天尚未产生「本课错题」：若还未完成「记忆检测」，请先交卷，错题会自动汇总到这里；若今日检测全对或已复盘完毕，可直接点击下方按钮完成本项。</p>'+doneBtn;
      }
      return intro+"<p>暂无可用题目，请检查试卷回收站。</p>";
    }
    const memory=["memory","objective","politics"].includes(key);
    const count=sets.reduce((sum,set)=>sum+set.numbers.length,0);
    const gongjiNote=key==="recall"&&sets[0]?.isGongjiFallback?'<p class="guide-paper-note">今日暂无到期历史错题，已自动安排「政治理论与常识」每日 5 题巩固（与本课错题不重复）。</p>':
      key==="politics"?'<p class="guide-paper-note">按湖南省考权重固定配题：政治理论/马哲 4 题 + 高频法律 3 题 + 经济/公文/科技人文省情 3 题，错题自动进入错题本循环复习。</p>':"";
    return intro+ (key==="objective"||key==="errors"?"<h2>"+html(dayTopic(day).title)+"</h2>":"")+gongjiNote+(memory?studyClock(day,key,row[1]||30):"")+'<p>共 '+count+' 题。'+
      (memory?"全程在纸上手写演算答题，交卷前逐题选出纸上答案，交卷后显示解析。":"全程在纸上手写独立重做，再展开解析核对，选择错因与重做结果。")+'</p>'+
      studyQuestions(sets,memory?"memory":key)+submission;
  }
  const {studyDay}=planSession(day);
  const page=markPage(planDate(),studyDay);
  const lesson=window.XiangMarkCourse?.find(item=>item.page===page);
  const focus=[
    [/唯物论/,"如何用一个例子解释物质与意识的关系？"],
    [/辩证|辩论/,"举例区分主要矛盾和矛盾的主要方面。"],
    [/认识论/,"实践怎样检验认识？举出一个反例。"],
    [/哲学/,"本节涉及哪两种哲学观点？它们怎样回答同一个问题？"],
    [/经济/,"用一个生活场景解释今天的经济概念，再改变一个条件重新判断。"],
    [/公文/,"向上级请求批准和汇报进展，分别应选什么文种？"],
    [/管理/,"今天学的管理方法适合解决什么问题？写一个基层场景。"],
    [/法律|刑法/,"写出一个适用条件，改动一个事实，结论还成立吗？"],
    [/历史|人文|文学/,"写出三组人物、年代与事件或作品的对应关系。"]
  ].find(([pattern])=>pattern.test(lesson?.title))?.[1];
  const goal=read(syncGroups.study,{})[recordDay(day)+"-goal"];
  const topic=planSession(day).topic;
  const prompts={
    "lesson-review":["不看笔记，说出「"+topic[0]+"」的识别线索。","复做视频例题，先独立写下第一步，再核对提示。"+topicSteps[planTopics.indexOf(topic)],"说出一个容易误选的选项和排除依据，再开始同考点练习。"],
    "video-review":[focus||"用一句话解释本节最重要的概念。","写两个容易混淆的说法，圈出决定对错的关键词。","举一个新例子，说明为什么符合这个概念，再回到视频核对。"],
    "essay-review":["合上视频，写下老师找要点的顺序，对照原答标出不同之处。","看评分反馈，把漏掉的一条要点定位到材料原句。","在纸上记下题号和主要错因，确定接下来的改写目标。"],
    rewrite:["遮住范文，按复盘时圈出的要求重新写一题或一段。","逐条比对材料，检查遗漏的主体、动作和结果是否补齐。","大声读一遍，删去空话，核对字数并标出改进的一句。"]
  };
  const attempt=attempts.filter(a=>a.section==="essay"&&a.paper.id===todayAssignment()?.id&&a.submittedAt!==null).sort((a,b)=>b.submittedAt-a.submittedAt)[0];
  if (key==="rewrite") {
    return intro+(goal?'<p>本次改写目标 · '+html(goal)+'</p>':"")+
      '<article class="paper-sheet readable-sheet">'+prompts.rewrite.map(text=>'<p>'+html(text)+'</p>').join("")+
      (attempt?.grade&&!attempt.manualOnly?rewriteLinks(attempt):
        '<p>先完成本卷申论首次评阅，取得分题评分后即可对比。</p>'+
        (attempt?link("查看首次评分","result",attempt.id):link("返回计划开始申论","plan")))+'</article>';
  }
  if (key==="lesson-review") return intro+guidedLessonReview(day,false,submission);
  return intro+'<article class="paper-sheet readable-sheet">'+
    (key==="video-review"?(lesson?courseLink("BV1hM4m1U7rA",page,lesson.title):"马克课程"):
      (attempt?link("查看本卷评分与建议","result",attempt.id):link("查看考试记录","history")))+
    '<p class="guide-paper-note">在纸质笔记本上手写复盘，逐条核对后勾选完成。</p>'+
    prompts[key].map((prompt,i)=>'<label class="study-step"><input type="checkbox" data-step> '+(i+1)+'. '+prompt+'</label>').join("")+
    submission+'</article>';
}

function submitStudy(button) {
  const day=planDay(planDate());
  if (planDate()<startLabel||String(day)!==button.dataset.day) return go("plan");
  const key=button.dataset.studySubmit;
  const answers=[...app.querySelectorAll("[data-memory-answer],[data-retry]")];
  const feedback=app.querySelector("[data-study-feedback]");
  const missing=app.querySelector("[data-step]:not(:checked)")||answers.find(field=>!field.value);
  if (missing) {
    missing.focus();
    return flash("请先完成这一项。");
  }
  const errors=read(syncGroups.mistake,{});
  let correct=0;
  const missed=[];
  for (const field of answers) {
    const id=field.dataset.memoryAnswer||field.dataset.retry;
    const split=id.lastIndexOf("-");
    const paper=id.slice(0,split);
    const number=Number(id.slice(split+1));
    const right=["memory","objective","politics"].includes(key)?answerKeyOf(paper,number)===field.value:field.value==="独立做对";
    if (right) correct++;
    const item=errors[id];
    if (!right) {
      missed.push(id);
      errors[id]={paper,number,reason:item?.reason||"待确认错因",due:recordDay(day)+1,stage:1,last:recordDay(day)};
    } else if (item&&item.due<=recordDay(day)&&item.last!==recordDay(day)) {
      const intervals=[1,2,4,7,15];
      item.last=recordDay(day);
      item.due=recordDay(day)+(intervals[item.stage]??30);
      item.stage++;
    }
  }
  const level=key==="lesson-review"?app.querySelector("[data-guide-level]:checked")?.value:"";
  const result=answers.length?"本次答对 "+correct+" / "+answers.length+" 题":level?"已完成引导复盘 · "+level:"已完成引导复盘";
  try {
    if (answers.length) localStorage.setItem(syncGroups.mistake,JSON.stringify(errors));
    const results=read(syncGroups.study,{});
    const goal=app.querySelector("[data-study-goal]")?.value.trim();
    if (key==="objective") results[recordDay(day)+"-missed"]=missed.join(",");
    if (goal) results[recordDay(day)+"-goal"]=goal;
    results[recordDay(day)+"-"+key]=result;
    localStorage.setItem(syncGroups.study,JSON.stringify(results));
    savePlanTask(planDate(),key,true);
  } catch { return flash("保存失败，请检查本机存储。"); }
  if (app.querySelector(".lesson-pane")) {
    const pane=app.querySelector(".lesson-pane");
    pane.finished=true;
    if (key==="objective") pane.drafts?.delete("errors");
    refreshPlanProgress();
    if (!["objective","memory","politics"].includes(key)) {
      const rows=scheduleForDay(day);
      return pickTask(rows[rows.findIndex(r=>r[0]===key)+1][0]);
    }
  }
  if (key==="lesson-review") return go("practice",String(day));
  if (!["memory","objective","politics"].includes(key)) return go("plan");
  for (const field of answers) {
    field.disabled=true;
    const section=field.closest(".printed-review-question");
    const details=section.querySelector(".printed-review-detail");
    details.hidden=false;
    const id=field.dataset.memoryAnswer;
    const item=errors[id];
    if (item) details.querySelector("select").value=item.reason;
    const summary=details.querySelector("summary");
    const split=id.lastIndexOf("-");
    const expected=answerKeyOf(id.slice(0,split),Number(id.slice(split+1)));
    summary.textContent=(expected===field.value?"答对":"答错")+" · 查看解析";
  }
  button.hidden=true;
  feedback.innerHTML=result+" · "+(key==="objective"?'<a href="#study/errors/'+day+'">进入本课复盘</a> · ':"")+link("返回每日计划","plan");
  flash(result+"，错题已安排复习。");
}

function updatePlanSlot() {

  const countdown=app.querySelector("[data-study-clock]");
  if (countdown) {
    const left=Math.max(0,Math.ceil((Number(countdown.dataset.studyClock)-Date.now())/1000));
    countdown.textContent=left?"剩余 "+Math.floor(left/60)+" 分 "+left%60+" 秒":"时间到，请核对答案";
  }
  const preview=app.querySelector("[data-preview-date]");
  if (preview&&preview.dataset.previewDate!==planDate()) return render();
  const plan=app.querySelector("[data-plan-date]");
  if (plan&&plan.dataset.planDate!==planDate()) return render();
}

function savePlanTask(date,key,checked) {
  const records=read(planProgressKey,{});
  records[date.replaceAll("/","-")+"-"+key]=checked;
  localStorage.setItem(planProgressKey,JSON.stringify(records));
  recordSync?.schedule();
}

function refreshPlanProgress() {
  const plan=app.querySelector("[data-plan-date]");
  if (!plan) return;
  const tasks=[...plan.querySelectorAll("[data-plan-task]")];
  const done=readDailyProgress(plan.dataset.planDate);
  for (const task of tasks) task.checked=done.has(task.dataset.planTask);
  const count=tasks.filter(task=>task.checked).length;
  plan.querySelector("[data-plan-progress]").textContent="已完成 "+count+" / "+tasks.length+" 项";
  plan.querySelector("[data-plan-meter]").value=count;
  plan.querySelector("[data-streak]").textContent="连续学习 "+studyStreak(planDay(planDate()))+" 天";
}

function todayAssignment(day=planDay(planDate())) {
  const paper=essayByNumber.get(16+day);
  return paper&&!read(recycledPapersKey,{})[paper.id]?paper:undefined;
}

function assignedInterview(day) {
  const papers=planPapers();
  const interviews=dailyPaperIds.flatMap(id=>{
    const entry=papers.find(p=>p.id===id);
    const count=entry&&(window.XiangInterviews?.[id]?.length??entry.interviewCount);
    return Array.from({length:count||0},(_,index)=>({paper:entry,question:index+1}));
  });
  return interviews[day%interviews.length];
}

function studyStreak(day) {
  const progress=read(planProgressKey,{});
  let streak=0;
  for (let d=day;d>=0;d--) {
    const prefix=new Date(planStart+d*86400000).toISOString().slice(0,10)+"-";
    if (dailySchedule.some(([key])=>key&&key!=="exercise"&&progress[prefix+key])) streak++;
    else if (d!==day) break;
  }
  return streak;
}

const studyPhases=[
  [0,"打牢基础","找出题干限制，写清每一步的依据。"],
  [4,"专项提速","先判断题型，再选择用时最少的解法。"],
  [8,"综合应用","混合练习时独立选方法，把遗漏和误判分开记录。"],
  [11,"考前巩固","限时重做反复失分的题，检验能否稳定作答。"]
];
const weeklyGoals=[
  "能从材料定位数据，概括时区分问题和原因","把题干限制转成筛选条件，分条组织答案",
  "练习排除干扰项，把对策写到具体主体","整理四个模块的错因，复述高频解法",
  "记录每组耗时，比较估算和精算","限时抓转折、条件和论证漏洞",
  "判断何时用方程或计数，练习压缩申论表述","复测最慢的两类题，改写失分最多的一题",
  "混合训练中先选会做的题，控制单题耗时","核对材料证据，减少凭印象判断",
  "用新情境检验旧方法，口述答题逻辑","回查高频错题，查漏补缺",
  "按考试节奏作答，复核时间分配和漏答"
];
const topicSteps=[
  "先圈年份、地区和单位，再定位行列交叉处。","先看选项间距，再决定截几位比较分数。",
  "盯住同一元素，依次检查方向、步长和循环。","圈出转折或递进词，先排除只复述背景的选项。",
  "设总量为工期的公倍数，列出各队每天完成量。","先估结果范围，选项接近时再做精算。",
  "区分现期、基期和增长量，先写单位再列式。","从点、线、面入手，检查每一幅是否符合规律。",
  "用主体和中心观点筛标题，排除范围过宽的选项。","拆出主体、条件和行为，逐项检查必要条件。",
  "画路程线段，判断相遇用速度和、追及用速度差。","先排相对面，再按相邻面公共边检查方向。",
  "把选项的范围、时间、程度词逐个回原文核对。","用一句话描述题干词语关系，再按原顺序代入选项。",
  "先定首句，利用代词和关联词捆绑相邻句。","拆出论据与结论，找出两者之间缺少的条件。",
  "先问顺序是否影响结果，再处理重复和限制条件。","对照空格前后的话题与逻辑关系，代入读一遍。",
  "列出等可能情况，比较直接计数和求反面哪种更快。","先定位结论，再检查反例、他因和因果倒置。",
  "抓末句的新话题，排除已经讨论过的内容。","先看递进、转折和并列关系，再辨析词义。",
  "想象切面经过哪些棱，核对交点数量。","标出已知边角，尝试相似、割补或等面积转化。",
  "标出主题词，判断是总分、分总还是提出问题后给对策。","从搭配对象、感情色彩和程度轻重筛选近义词。"
];
const essayFocus=paper=>paper.subtitle+" · 4 题 · 100 分 · 本卷复盘重点为"+essayLesson(paper)[0];
const interviewFocus=[
  ["岗位适应 · 初到乡镇如何赢得信任","综合分析 · 专业选择与就业","组织调研 · 合作社筹建"],
  ["组织策划 · 景区文创选品和试销","综合分析 · 流量治理的边界","应急应变 · 停车纠纷调解"],
  ["岗位认知 · 公平务实与面对批评","观点辨析 · 待发达地区的说法","宣传组织 · 未成年人保护"],
  ["沟通协调 · 坦诚与分寸","组织协调 · 群众议事平台","群众工作 · 施工扰民投诉"],
  ["哲理分析 · 从《苔》谈岗位价值","观点辨析 · 渺小和有所作为","应急应变 · 泥石流现场处置"],
  ["社会现象 · 老旧小区改造","组织调研 · 高校毕业生就业","现场沟通 · 突发事故中的记者采访"]
];

function roadmap(rawDay) {
  const preview=planDate()<startLabel;
  const today=planDay(planDate());
  const weeks=Math.max(weeklyGoals.length,Math.ceil((today+1)/7));
  const requested=Number(rawDay);
  const day=rawDay&&Number.isInteger(requested)&&requested>=0&&requested<weeks*7?requested:today;
  const week=Math.floor(day/7);
  const phase=studyPhases.filter(([start])=>start<=week).length-1;
  const date=d=>new Date(planStart+d*86400000).toISOString().slice(0,10).replaceAll("-","/");
  const short=d=>date(d).slice(5);
  const progress=read(planProgressKey,{});
  const nav=(d,label,active)=>'<a href="#roadmap/'+d+'"'+(active?' aria-current="step"':"")+'>'+label+'</a>';
  const phases=studyPhases.map(([start,title],i)=>nav(start*7,title,phase===i)).join("");
  const first=studyPhases[phase][0];
  const end=studyPhases[phase+1]?.[0]??weeks;
  const weekLinks=Array.from({length:end-first},(_,i)=>{
    const w=first+i;
    return nav(w*7,"第 "+(w+1)+" 周 · "+short(w*7)+"–"+short(w*7+6),week===w);
  }).join("");
  const days=Array.from({length:7},(_,i)=>{
    const d=week*7+i;
    const tasks=scheduleForDay(d).filter(([key])=>key);
    const count=tasks.filter(([key])=>progress[date(d).replaceAll("/","-")+"-"+key]).length;
    const weekday="日一二三四五六"[new Date(planStart+d*86400000).getUTCDay()];
    return nav(d,(d===today?(preview?"首日 · ":"今天 · "):"")+short(d)+" 周"+weekday+
      (!preview&&d<=today?" · "+count+"/"+tasks.length:"")+"<small>"+html(dayTopic(d).title)+"</small>",d===day);
  }).join("");
  const {topic,studyDay}=planSession(day);
  const page=markPage(date(day),studyDay);
  const lesson=window.XiangMarkCourse?.find(item=>item.page===page);
  const offset=read(planCourseKey,{}).date===date(day)?0:markSegment(studyDay).offset;
  const paper=todayAssignment(day);
  const interview=assignedInterview(day);
  const essayVid=essaySegment(day);
  const markSeg=markSegment(studyDay);
  const branch=(title,body)=>'<section><h3>'+title+'</h3>'+body+'</section>';
  const dayRows=scheduleForDay(day);
  const newsRow=dayRows.find(([key])=>key==="news");
  const lessonRow=dayRows.find(([key])=>key==="lesson");
  const essayVidRow=dayRows.find(([key])=>key==="essay-video");
  const hasLesson=Boolean(lessonRow);
  const nextNewsDay=Math.floor(day/newsCycle)*newsCycle+newsCycle-1;
  const news=newsRow?branch(durationText(newsRow[1])+"（"+videoSplitText(newsRow[5])+"） · "+newsRow[2],"<p>"+newsRow[3]+"</p>"+newsSources(day)):
    branch("时政 · 每 "+newsCycle+" 天一次","<p>今日不排时政，下次安排在 "+date(nextNewsDay)+"。</p>");
  const mark="";
  const checkpoint=[
    "做完后合上解析，写出判断的第一步。",
    "挑两题计时重做，比较哪一步可以省去。",
    "混合练习时，先写出识别这一题型的关键词。",
    "复测一道旧错题，确认能独立做对并说清排除依据。"
  ][phase];
  const topicInfo=dayTopic(day);
  const objective=hasLesson?
    branch(durationText(lessonRow[1])+"（"+videoSplitText(lessonRow[5])+"） · 行测 · "+html(topic[0]),assignedVideo(day)+'<p>看课记笔记 → 记忆检测（30 分钟）→ 复盘本课错题（25 分钟）。</p><p>'+topicSteps[planTopics.indexOf(topic)]+checkpoint+'</p>'):
    branch(html(topicInfo.title),"<p>今日主攻时政，配套完成 "+newsLabel(topicInfo.year,topicInfo.month)+"时政专项记忆检测（30 分钟）与错题复盘（25 分钟）。</p>");
  const essay=branch("申论 · "+(paper?setLabel(paper)+" · "+html(paper.title.replace(/^申论 · /,"")):"暂无可用卷"),
    (paper?'<p>'+html(essayFocus(paper))+'</p>':"")+
    '<p>写整卷 2 小时 30 分钟 → 题型视频解析 '+durationText(essayVidRow?.[1]||30)+'（'+(essayVidRow?videoSplitText(essayVidRow[5]):"视频 "+essayVid.minutes+" 分钟")+'，'+videoTime(essayVid.offset)+'–'+videoTime(essayVid.end)+'） → 复盘 10 分钟 → 改写 15 分钟。</p>'+courseLink("BV1YM4y137h3",essayVid.page,essayVid.type,essayVid.offset)+'<p>复盘时选出失分最多的一题，改写后比较两次得分。</p>');
  const oral=branch("20 分钟 · 面试 · "+(interview?setLabel(interview.paper)+" 第 "+interview.question+" 题":"暂无可用题"),
    interview?'<p>'+html(interviewFocus[dailyPaperIds.indexOf(interview.paper.id)-9]?.[interview.question-1]||"结构化面试")+'</p><p>手写提纲，口述 3 分钟，补充一个可执行的细节。</p>':"");
  return '<section class="roadmap"><header class="plan-heading"><h1>长期计划</h1>'+
    link(preview?"定位首日":"定位今天","roadmap",String(today),"button secondary")+'</header>'+
    '<p class="muted">'+date(0)+' — '+date(weeks*7-1)+' · 备考周期暂排，笔试日期以官方公告为准。</p>'+
    '<div class="map-root">2027 湖南省考</div><div class="map-phases">'+phases+'</div>'+
    '<div class="map-weeks">'+weekLinks+'</div><div class="map-goal"><strong>第 '+(week+1)+' 周 · '+
    (weeklyGoals[week]||"依据错题回练薄弱模块")+'</strong><p>'+studyPhases[phase][2]+'</p></div>'+
    '<div class="map-body"><div class="map-days">'+days+'</div><article><h2>'+date(day)+' · 学习重点</h2>'+
    (day===today?link(preview?"预览首日计划":"进入今日计划","plan"):"")+'<div class="map-branches">'+news+objective+mark+
    branch("记忆检测 30 分钟 · 复盘 25 分钟","<p>今日看过的记忆检测只考当天行测章节或当期时政，交卷后自动汇总错题复盘。</p>")+
    branch("15 分钟 · 政治理论与常识每日练","<p>每天固定 10 题（政治理论/马哲 4 题 + 高频法律 3 题 + 经济/公文/科技人文省情 3 题），错题自动沉淀至错题本循环巩固。</p>")+essay+oral+branch("运动 · 1 小时","<p>完成学习后运动。</p>")+
    '</div></article></div></section>';
}

function dailyPlan() {
  const date=planDate(), preview=date<startLabel, day=planDay(date);
  const rows=scheduleForDay(day), done=preview?new Set():readDailyProgress(date);
  const count=rows.filter(([k])=>done.has(k)).length;
  const key=(rows.find(([k])=>!done.has(k))||rows[0])[0];
  const groups={[rows[0][0]]:"行测",essay:"申论",interview:"面试",exercise:"运动"};
  return '<section class="desk" '+(preview?'data-preview-date':'data-plan-date')+'="'+date+'">'+
    '<article class="lesson-pane" data-pane="'+key+'">'+lessonPane(key)+'</article>'+
    '<aside class="plan-rail" aria-label="学习计划"><header><h1>'+(preview?"首日计划":"每日计划")+'</h1>'+
    '<p>'+(preview?startLabel+" · 预览":date+' · <span data-streak>连续学习 '+studyStreak(day)+' 天</span>')+'</p>'+
    '<small data-plan-progress>已完成 '+count+' / '+rows.length+' 项</small>'+
    '<progress class="plan-meter" data-plan-meter max="'+rows.length+'" value="'+count+'" aria-label="计划进度"></progress></header>'+
    '<div class="rail-list">'+rows.map(([id,n,name,,,meta])=>
      (groups[id]?'<h3>'+groups[id]+'</h3>':'')+
      '<div class="rail-row">'+(preview?'':'<input aria-label="完成'+name+'" type="checkbox" data-plan-task="'+id+'"'+(done.has(id)?' checked':'')+'>')+
      '<button type="button" data-pick="'+id+'" aria-pressed="'+(id===key)+'"><span>'+name+'</span><small>'+durationText(n)+(meta?'（'+videoSplitText(meta)+'）':'')+'</small></button></div>').join("")+'</div>'+
    '<footer>'+planSummary(day)+(recordSync&&!preview?'<div><small data-sync-status role="status"></small> <button class="quiet" data-sync-copy hidden>复制私有配对链接</button></div>':'')+'</footer></aside></section>';
}

function lessonPane(key,start=false) {
  const date=planDate(),day=planDay(date),preview=date<startLabel;
  const rows=scheduleForDay(day),i=rows.findIndex(r=>r[0]===key);
  if(i<0) return lessonPane(rows[0][0]);
  const [,minutes,title,desc,,meta]=rows[i];
  const paper=todayAssignment(day), interview=assignedInterview(day);
  const essayVid=essaySegment(day);
  const media=["news","lesson","video","essay-video"].includes(key);
  const noteBanner=meta?'<p class="guide-paper-note">时间分配：'+videoSplitText(meta)+'（合计 '+durationText(minutes)+'，请在纸质笔记本上手写梳理要点）。</p>':"";
  let content="";
  if (key==="news") content=noteBanner+newsSources(day);
  if (key==="lesson") content=noteBanner+assignedVideo(day);
  if (key==="video") content=noteBanner+planCourse(date,day);
  if (key==="essay-video") content=noteBanner+'<p>本次视频区间 '+videoTime(essayVid.offset)+'–'+videoTime(essayVid.end)+'（视频 '+essayVid.minutes+' 分钟 / 全长 '+videoTime(essayVid.totalSec)+'）</p>'+
    courseLink("BV1YM4y137h3",essayVid.page,essayVid.type,essayVid.offset)+
    '<details><summary>按题型选课</summary>'+essayVideos.map(([label,p])=>courseLink("BV1YM4y137h3",p,label)).join("")+'</details>';
  if (key==="practice") content=planPractice(day);
  if (key==="essay") content=paper?'<h3>'+html(numberedTitle(paper))+'</h3><p>'+html(essayFocus(paper)||"")+'</p>'+(preview?"":planExamAction(key,paper,interview,day)):"暂无试卷";
  if (key==="interview"&&interview) content='<p>'+html(window.XiangInterviews?.[interview.paper.id]?.[interview.question-1]?.prompt||"")+'</p>'+(preview?"":planExamAction(key,paper,interview,day));
  if (Object.hasOwn(studyLabels,key)) {
    const timed=["objective","memory","politics"].includes(key);
    const timedTitle=key==="politics"?"政治理论与常识每日 10 题（思政 4 + 法律 3 + 经济/公文/常识 3）":dayTopic(day).title;
    if (preview) content=key==="lesson-review"?guidedLessonReview(day,true):'<p>计划开始后可进入本项。</p>';
    else if (timed&&!start) content='<h3>'+html(timedTitle)+'</h3><p>限时 '+minutes+' 分钟，点击开始后计时。</p><button class="button primary" data-begin="'+key+'">'+studyLabels[key]+'</button>';
    else content=studyView(key,String(day));
  }
  const next=rows[i+1]?.[0];
  return '<div class="pane-heading"><small>任务 '+(i+1)+' / '+rows.length+'　·　'+durationText(minutes)+(meta?'（'+videoSplitText(meta)+'）':'')+'</small><h2>'+title+'</h2><p>'+desc+'</p></div>'+
    (media?'<div class="inline-video"></div>':'')+'<div class="desk-content">'+content+'</div>'+
    (media?videoLibrary():"")+
    (next&& (preview||media)?'<button type="button" class="button primary" data-next="'+next+'">'+(preview?"下一项":"完成并继续")+' · '+rows[i+1][2]+'</button>':"")+
    (key==="exercise"&&!preview?'<button class="button primary" data-next="">完成运动</button>':"");
}

function inlineVideo(button,auto=false) {
  const host=app.querySelector(".inline-video");
  const {video,episode,offset}=button.dataset;
  if (!window.XiangVideos?.[video]?.[Number(episode)-1]) return;
  host.hidden=false;
  const frame=document.createElement("iframe");
  loadCourseFrame(frame,video,episode,offset||0,auto);
  const bar=document.createElement("div");
  bar.innerHTML=videoHdBar(video,episode,offset||0);
  host.replaceChildren(frame,bar.firstElementChild);
  if (auto) host.closest(".lesson-pane").scrollTop=0;
}

function mountReviewSheets() {
  const reviewSheets=[...app.querySelectorAll("[data-review-pdf]")];
  if (reviewSheets.length) import("./printed-reader.mjs?v=66").then(reader=>{
    if (reviewSheets.some(sheet=>sheet.isConnected)) reader.showClips(reviewSheets);
  }).catch(()=>{
    for (const sheet of reviewSheets) for (const status of sheet.querySelectorAll("[role=status]")) status.textContent="阅读器暂未加载，请重新打开本页。";
  });
}

function mountPane() {
  const pane=app.querySelector(".lesson-pane");
  if (!pane) return;
  const watch=[...pane.querySelectorAll(".desk-content [data-video]")].find(el=>!el.closest("details"));
  const selected=app.querySelector('.rail-row [aria-pressed="true"]');
  if (selected&&selected.closest(".rail-list").scrollTop===0) {
    const list=selected.closest(".rail-list");
    const delta=selected.getBoundingClientRect().bottom-list.getBoundingClientRect().bottom;
    if (delta>0) list.scrollTop+=delta;
  }
  const inlineHost=pane.querySelector(".inline-video");
  if (watch&&inlineHost) inlineVideo(watch);
  else if (inlineHost) inlineHost.hidden=true;
  pane.querySelectorAll(".back-link,.page-heading").forEach(el=>el.hidden=true);
  if (planDate()<startLabel) pane.querySelectorAll("[data-error-reason],[data-plan-finish]").forEach(el=>el.hidden=true);
}

function pickTask(key,start=false) {
  const pane=app.querySelector(".lesson-pane");
  if (!pane||(!start&&pane.dataset.pane===key)) return;
  const selected=app.querySelector('[data-pick="'+key+'"]');
  if (!selected) return;
  const list=selected.closest(".rail-list");
  app.querySelectorAll("[data-pick]").forEach(b=>b.setAttribute("aria-pressed",String(b===selected)));
  const cache=pane.drafts??=new Map();
  const old=pane.dataset.pane;
  if (pane.querySelector("[data-step],[data-retry],[data-memory-answer]")&&!pane.finished) {
    cache.set(old,{nodes:[...pane.childNodes],scroll:pane.scrollTop});
  }
  pane.finished=false;
  pane.dataset.pane=key;
  const draft=cache.get(key);
  if (draft) {
    pane.replaceChildren(...draft.nodes);
    pane.scrollTop=draft.scroll;
    cache.delete(key);
  } else {
    pane.innerHTML=lessonPane(key,start);
    pane.scrollTop=0;
  }
  const r=selected.getBoundingClientRect(),bounds=list.getBoundingClientRect();
  if (r.bottom>bounds.bottom) list.scrollTop+=r.bottom-bounds.bottom;
  if (r.top<bounds.top) list.scrollTop+=r.top-bounds.top;
  mountPane();
  mountReviewSheets();
  updatePlanSlot();
}
const findAttempt = id => attempts.find(item=>item.id===id);
const findPaper = id => catalog.find(p=>p.id===id)||selectedPapers.find(p=>p.id===id)||
  attempts.find(a=>a.paper.id===id)?.paper;
const paperTitle = paper => catalog.find(p=>p.id===paper.id)?.title ?? paper.title;
// The first published edition predates setNumber and may still be cached offline.
const firstEdition = ["metro","service","county","industry","town"].map(key=>"personal-mock-"+key);
function setLabel(paper) {
  const number=catalog.find(p=>p.id===paper.id)?.setNumber ?? paper.setNumber ?? (firstEdition.indexOf(paper.id)+1);
  return number ? "第 "+number+" 套" : "历史试卷";
}
const numberedTitle = paper => setLabel(paper)+" · "+paperTitle(paper);
const currentAttempt = () => route().screen==="exam" ? findAttempt(route().id) : null;
const answeredIds = attempt => new Set([
  ...Object.entries(attempt.answers).filter(([,text])=>text.trim()).map(([id])=>id),
  ...essayImages(attempt)
]);
const totalAnswered = attempt => answeredIds(attempt).size;
const link = (caption,screen,id,classes="button primary") => '<a class="'+classes+'" href="'+url(screen,id)+'">'+caption+'</a>';
const heading = (title,detail,kicker="") => '<div class="page-heading">'+(kicker?'<p class="kicker">'+html(kicker)+'</p>':"")+
  "<h1>"+html(title)+"</h1>"+(detail?"<p>"+html(detail)+"</p>":"")+"</div>";

function usedPaperTimes() {
  const times=new Map(Object.entries(read(deletedUsageKey,{})));
  const record=(id,time)=>times.set(id,Math.max(times.get(id)||0,time));
  for (const p of selectedPapers) record(p.id,p.selectedAt||1);
  for (const a of attempts) record(a.paper.id,a.submittedAt??a.startedAt);
  for (const [id,reset] of Object.entries(read(usageKey,{}))) {
    if ((times.get(id)||0)<=reset) times.delete(id);
  }
  return times;
}

function forecastInfo(paper) {
  const f = paper.forecast2027;
  if (!f) return "";
  const topics = f.topics.map(html).join("、");
  const evidence = f.topics.map((name,i)=>html(name)+"（第 "+f.questionNumbers[i].join("、")+" 题；国考 "+f.national[i]+"/9 卷）").join("，");
  const essay = f.essay;
  const politics = f.politics;
  const forecast = essay && politics ? '<details class="forecast"><summary>2027 申论 · '+html(essay.topic)+'</summary><p>'+html(essay.basis)+'</p><p>同卷型历史末题中，“'+html(essay.family)+'”出现 '+html(essay.frequency)+' 次。2027 年具体题目命中概率未知。</p></details>'+
    '<details class="forecast"><summary>2027 时政 · '+html(politics.topic)+'</summary><p>第 '+politics.questions.join("、")+' 题。'+html(politics.focus)+'</p><a href="./forecast-2027.html#set-'+Number(paper.setNumber)+'">查看本套预测依据</a></details>' : "";
  return forecast+'<details class="forecast"><summary>2027 数量关系 · '+topics+' 同考估计 '+f.percent+'%</summary>'+
    '<p>'+evidence+'。湖南近八年两项同考 '+f.years.length+'/8 次（'+(f.years.join("、")||"无")+'）。</p>'+
    '<p>取本卷八类可比考点中题数最多的两项，同数取题号靠前者。估计值为（同考年数＋1）÷10。国考仅作参照。整卷及原题命中概率未知。</p>'+
    '<a href="./forecast-2027.html">查看统计口径与题源</a></details>';
}

function paperCard(p,recycled=false) {
  const opening=openingPapers.get(p.id);
  const title=html(numberedTitle(p));
  const actions=recycled
    ? '<button class="button secondary" data-restore-paper="'+p.id+'" aria-label="恢复使用 · '+title+'">恢复使用</button>'
    : '<button class="button primary" data-select-paper="'+p.id+'"'+(opening?' disabled data-opening-label="'+p.id+'"':'')+'>'+
      (opening?html(opening.label):"使用此卷")+'</button>'+printedPdf(p)+
      '<button class="button secondary" data-recycle-paper="'+p.id+'" aria-label="不再使用 · '+title+'"'+(opening?' disabled':'')+'>不再使用</button>';
  return '<article class="paper-card" data-paper-card="'+p.id+'"><div class="paper-symbol">'+setLabel(p)+'</div>'+
    '<div class="paper-info"><p class="label">湖南省考 · '+html(p.subtitle)+'</p><h2>'+html(p.title)+
    '</h2><p class="muted">行测 '+p.objectiveCount+' 题 · 申论 '+p.essayCount+' 题'+
    (p.interviewCount?' · 面试 '+p.interviewCount+' 题':'')+' · V'+html(p.version)+'</p>'+
    (recycled?"":forecastInfo(p))+'<div class="paper-usage"><span class="state unused">'+
    (recycled?"不再使用":"未使用")+'</span>'+(p.printed?'<span class="state">已打印</span>':"")+'</div></div>'+
    '<div class="paper-actions">'+actions+'</div></article>';
}

function hall() {
  const recycled=read(recycledPapersKey,{});
  const archived=catalog.filter(p=>recycled[p.id]===true);
  return heading("试卷大厅")+'<div class="hall-tools">'+
    link("查看今日试卷","plan","")+
    link("试卷回收站（"+archived.length+"）","recycle","","button secondary")+'</div>';
}

function recycleView() {
  const recycled=read(recycledPapersKey,{});
  const rows=catalog.filter(p=>recycled[p.id]===true).map(p=>paperCard(p,true)).join("");
  return link("← 试卷大厅","hall","","text-link")+heading("试卷回收站")+
    '<div class="paper-list">'+(rows||'<p class="empty">回收站暂无试卷</p>')+'</div>';
}

async function setPaperRecycled(button) {
  const recycle=button.hasAttribute("data-recycle-paper");
  const id=recycle?button.dataset.recyclePaper:button.dataset.restorePaper;
  if (route().screen!==(recycle?"hall":"recycle")||!catalog.some(p=>p.id===id)||
      (recycle&&(openingPapers.has(id)||usedPaperTimes().has(id)))) return;
  const recycled=read(recycledPapersKey,{});
  if ((recycled[id]===true)===recycle) return;
  const card=button.closest("[data-paper-card]");
  const nextId=(card.nextElementSibling||card.previousElementSibling)?.dataset.paperCard;
  recycled[id]=recycle;
  try { localStorage.setItem(recycledPapersKey,JSON.stringify(recycled)); }
  catch { flash("试卷状态无法保存，请重试。"); return; }
  recordSync?.schedule();
  await render();
  const action=recycle?"data-recycle-paper":"data-restore-paper";
  const next=(nextId&&app.querySelector('['+action+'="'+nextId+'"]:not(:disabled)'))||
    app.querySelector(recycle?'a[href="#recycle"]':'a[href="#hall"]');
  next?.focus();
  flash(recycle?"已移入试卷回收站。":"已恢复使用。");
}

function printedPdfPath(id) {
  const revision=window.XiangPrintedPages?.[id]?.revision;
  return "./printed/"+id.slice(-2)+(revision?"-r"+revision:"")+".pdf";
}

function printedPdf(p) {
  if (!p.printed || !/^printed-\d{2}$/.test(p.id)) return "";
  return '<a class="button secondary" data-print href="'+printedPdfPath(p.id)+'" download="'+html(numberedTitle(p))+'-试卷与解析.pdf">试卷与解析 PDF</a>';
}

const restartButton = id => '<button class="button secondary" data-restart="'+html(id)+'">重新开始</button>';

function selectPaper(id,replace=false) {
  if (read(recycledPapersKey,{})[id]===true) {
    if (replace) location.replace(url("recycle"));
    else if (route().screen==="hall") render();
    flash("请先在试卷回收站恢复使用。");
    return;
  }
  const paper=findPaper(id);
  if (paper) {
    const next=[{...paper,selectedAt:Math.max(Date.now(),(read(usageKey,{})[id]||0)+1)},...readSelectedPapers().filter(p=>p.id!==id)];
    try {
      localStorage.setItem(selectedPapersKey,JSON.stringify(next));
      selectedPapers=next;
      recordSync?.schedule();
    } catch {
      if (["hall","history"].includes(route().screen)) render();
      flash("选卷无法保存到本机。");
      return;
    }
  } else flash("试卷暂不可用。");
  if (replace) location.replace(url("history"));
  else if (paper && route().screen==="hall") go("history");
  else if (paper && route().screen==="history") render();
}

function historyFiles(paper) {
  const print=paper.numberedPrint??paper.print;
  return '<details class="history-files"><summary>试卷文件</summary><div class="history-actions">'+
    '<button class="button secondary" data-download="'+html(paper.id)+'">下载整卷供离线使用</button>'+
    printedPdf(paper)+(print?'<a class="button secondary" data-print href="./'+html(print.exam)+'" download="'+html(numberedTitle(paper))+'-试题册.pdf">下载试题册 PDF</a>'+
      '<a class="button secondary" data-print href="./'+html(print.solutions)+'" download="'+html(numberedTitle(paper))+'-答案解析.pdf">下载答案解析 PDF</a>':"")+
    '</div></details>';
}

const hasInterview=paper=>!paper.essayOnly&&!!(window.XiangInterviews?.[paper.id]?.length||paper.interviewCount);
const interviewRecord=id=>read(interviewKey,{})[id]??{answers:{}};
const interviewPrefix="interview-";
const interviewDraft=id=>interviewPrefix+id;
const activeInterview=id=>route().screen==="interview"&&route().id===id;
const interviewIsEditing=id=>interviewRequests.has(id)||activeInterview(id);
const interviewHasWork=record=>Object.values(record.answers).some(text=>text.trim())||
  Object.values(record.photoDrafts||{}).some(Boolean);

function interviewView(paper,questions) {
  const id=paper.id;
  const graded=questions.every(question=>Number.isFinite(question.points));
  const {answers,grade}=interviewRecord(id);
  const phase=interviewRequests.get(id);
  const status=phase??interviewErrors.get(id)??(grade?"面试 AI 估分 "+score(grade.score)+" / 100 分":"");
  return '<div class="plan-back-links">'+link("← 每日计划","plan","","text-link")+
    link("考试记录","history","","text-link")+'</div>'+heading("面试",numberedTitle(paper))+
    '<article class="paper-sheet readable-sheet interview-book" aria-label="面试题本">'+
    (graded?'<p>纸笔作答后按题扫描。可以先识别、校对，也可以交卷时自动识别并评分。</p>':'')+
    questions.map(q=>{
      const item=grade?.items?.find(row=>row.id===q.id);
      return '<section class="essay-question" data-interview-question="'+q.id+'"><h3>面试第 '+q.id+' 题'+(graded?' <small>'+q.points+' 分</small>':'')+
        '</h3><p class="stem">'+lines(q.prompt)+'</p>'+window.XiangPaper.sourceLine(q)+
        (graded?'<section class="photo-answer" data-interview-photo="'+q.id+'"><h3>纸质答卷扫描</h3></section>'+
          '<details class="reference"'+(answers[q.id]?' open':'')+'><summary>识别与校对</summary>'+
          '<div class="import-line"><button type="button" class="button secondary" data-interview-recognize="'+q.id+'" '+(phase?'disabled':'')+'>识别本题作答</button>'+
          '<span data-interview-ocr-status role="status"></span></div>'+
          '<label class="editor-label" for="interview-'+q.id+'">校对文字</label><textarea id="interview-'+
          q.id+'" data-interview-answer="'+q.id+'" maxlength="5000" '+(phase?'disabled':'')+'>'+html(answers[q.id]||"")+'</textarea>'+
          '<p class="tiny muted">评分采用校对后的文字。修改扫描页后，本题会重新识别。</p></details>':'')+
        (item?'<section class="analysis"><h4>本题 '+score(item.score)+' / '+item.max+' 分</h4>'+
          '<h4>逐项得分依据与不足</h4>'+item.criteria.map(c=>'<p><strong>'+html(c.label)+' · '+score(c.score)+' / '+c.max+
            '</strong><br>'+lines(c.reason)+'</p>').join("")+'<h4>修改建议</h4><p>'+lines(item.feedback)+'</p></section>':'')+
        '<details class="reference"><summary>参考解析</summary><p>'+lines(q.analysis)+'</p>'+
        '<h4>作答提示</h4><p>'+lines(q.tips)+'</p></details></section>';
    }).join("")+(graded?'<div class="interview-submit"><p id="interview-status" role="status">'+html(status)+
      '</p><button class="button primary" data-interview-grade="'+html(id)+'" '+(phase?'disabled':'')+'>'+
      (phase?'处理中…':grade?'重新评分':'提交面试评分')+'</button></div>':'')+'</article>';
}

function saveInterview(id, record) {
  const all=read(interviewKey,{});
  if (record) all[id]=record; else delete all[id];
  localStorage.setItem(interviewKey,JSON.stringify(all));
  recordSync?.schedule();
}

function updateInterviewAfterEdit(id) {
  interviewErrors.delete(id);
  if (!activeInterview(id)) return;
  app.querySelector("#interview-status").textContent="";
  app.querySelectorAll(".interview-book .analysis").forEach(item=>item.remove());
  app.querySelector("[data-interview-grade]").textContent="提交面试评分";
}

function mountInterviewScans(id) {
  const record=interviewRecord(id);
  for (const photos of app.querySelectorAll("[data-interview-photo]")) {
    const number=photos.dataset.interviewPhoto;
    window.XiangPhotos.mount(photos,{
      key:interviewDraft(id)+"/"+number,
      readOnly:interviewRequests.has(id),canWrite:()=>activeInterview(id)&&!interviewRequests.has(id),
      limit:5,hasPhotos:record.photoDrafts?.[number],notice:flash,
      saved:hasPhotos=>{
        const current=interviewRecord(id);
        const answers={...current.answers};
        delete answers[number];
        const photoDrafts={...current.photoDrafts};
        if (hasPhotos) photoDrafts[number]=true; else delete photoDrafts[number];
        saveInterview(id,{answers,photoDrafts});
        if (activeInterview(id)) {
          const editor=app.querySelector('[data-interview-answer="'+number+'"]');
          if (editor) editor.value="";
        }
        updateInterviewAfterEdit(id);
      }
    });
  }
}

async function reviewInterview(id,onlyQuestion) {
  if (interviewRequests.has(id)||dialog.open) return;
  const questions=window.XiangInterviews?.[id];
  if (!questions?.length) return;
  const draft=interviewDraft(id);
  if (window.XiangPhotos.whenReady(draft)) return flash("正在保存答卷扫描件，请稍候。");
  let record=interviewRecord(id);
  const onlyScan=onlyQuestion!==undefined;
  if (onlyScan?!record.photoDrafts?.[onlyQuestion]:!interviewHasWork(record)) {
    return flash(onlyScan?"请先添加本题的答卷扫描件。":"请至少扫描一题答卷或填写作答文字。");
  }
  const title=onlyScan?"识别本题作答":"面试 AI 评分";
  const detail=onlyScan?"将本题扫描件发送给英伟达识别。识别结果可在本题校对。":
    "将未识别的手写扫描件发送给英伟达识别，再根据作答文字评分并给出修改建议。";
  if (!await confirm(title,detail,onlyScan?"开始识别":"同意并评分")) return;
  if (!activeInterview(id)||interviewRequests.has(id)) return;
  if (window.XiangPhotos.whenReady(draft)) return flash("正在保存答卷扫描件，请稍候。");
  record=interviewRecord(id);
  const unchanged=()=>JSON.stringify(interviewRecord(id))===JSON.stringify(record);
  const attempt={paper:{id:draft,version:"1.0.0"}};
  const phase=label=>{
    interviewRequests.set(id,label);
    const status=activeInterview(id)&&app.querySelector("#interview-status");
    if (status) status.textContent=label;
    if (onlyScan&&activeInterview(id)) {
      const question=app.querySelector('[data-interview-question="'+onlyQuestion+'"]');
      if (question) {
        question.querySelector("details").open=true;
        question.querySelector("[data-interview-ocr-status]").textContent=label;
      }
    }
  };
  phase("正在准备答卷…");
  interviewErrors.delete(id);
  try {
    await render();
    phase("正在准备答卷…");
    const endpoint=await endpointConfig();
    if (!localStorage.getItem(reviewDeviceKey)) {
      phase("正在等待设备确认…");
      await connectReviewDevice(endpoint);
    }
    const scanIds=onlyScan?[onlyQuestion]:questions.map(q=>q.id)
      .filter(number=>record.photoDrafts?.[number]&&!record.answers[number]?.trim());
    if (scanIds.length) {
      const ink={};
      for (const number of scanIds) {
        const pages=await window.XiangInk.readPhotos(draft+"/"+number);
        if (!pages.length) throw new Error("未读到答卷扫描件，请确认本题照片已保存或同步完成。");
        ink[number]=pages;
      }
      phase("正在识别手写答案…");
      const {transcriptions}=await sendGrading(reviewEndpoint(endpoint,"recognize"),attempt,{},ink);
      const answers={...record.answers};
      for (const number of scanIds) {
        const text=transcriptions?.[number];
        if (typeof text!=="string"||!text.trim()||text.length>5000) {
          throw new Error("第 "+number+" 题未识别出文字，答卷扫描件已保存。");
        }
        answers[number]=text;
      }
      if (!unchanged()) throw new Error("作答记录已更新，请重新发起评阅。");
      record={answers,photoDrafts:record.photoDrafts};
      saveInterview(id,record);
    }
    if (onlyScan) {
      if (activeInterview(id)) flash("识别完成，可校对本题作答文字。");
      return;
    }
    if (!Object.values(record.answers).some(text=>text.trim())) {
      throw new Error("请至少扫描一题答卷或填写作答文字。");
    }
    phase("正在评分…");
    const data=await sendGrading(endpoint,attempt,record.answers);
    if (!unchanged()) throw new Error("作答记录已更新，请重新发起评阅。");
    saveInterview(id,{...record,grade:normalizeGrade(data,questions)});
    const planned=assignedInterview(planDay(planDate()));
    if (planned?.paper.id===id&&record.answers[planned.question]?.trim()) markStudyDone("interview");
  } catch(error) {
    const message=error instanceof TypeError||["AbortError","TimeoutError"].includes(error.name)?
      "暂时连不上评阅服务，答卷已保留。":error.message;
    interviewErrors.set(id,message);
    if (activeInterview(id)) flash(message);
  }
  finally {
    interviewRequests.delete(id);
    if (activeInterview(id)) await render();
  }
}

function materialView(bank, id, paper=false) {
  const m=bank.materials[Math.floor((id-101)/5)];
  if (!m) return "";
  const columns=m.headers.map(x=>"<th scope='col'>"+html(x)+"</th>").join("");
  const table=m.rows.map(row=>"<tr><th scope='row'>"+html(row[0])+"</th>"+
    row.slice(1).map(x=>"<td>"+html(x)+"</td>").join("")+"</tr>").join("");
  const chart=m.chart?'<div class="chart"><h3>'+html(m.chart.title)+'</h3>'+m.chart.rows.map(([name,value])=>
    '<div class="chart-row"><span>'+html(name)+'</span><progress max="20" value="'+Math.min(20,Math.max(0,+value))+
    '"></progress><strong>'+html(value)+'</strong></div>').join("")+'</div>':"";
  const imageBlock=src=>src&&validImage(src)?'<img class="book-data-image" src="'+src+'" alt="本组资料图表">':'';
  const content=Array.isArray(m.blocks)&&m.blocks.length?m.blocks.map(block=>block.type==="image"?imageBlock(block.image):'<p>'+lines(block.text)+'</p>').join(""):
    '<p>'+lines(m.description)+'</p>'+imageBlock(m.image);
  return '<aside class="material '+(paper?"paper-data":"panel")+'"><h2>'+html(m.title)+'</h2>'+content+
    (columns?'<div class="table-wrap" tabindex="0" aria-label="资料统计表"><table><thead><tr>'+columns+
    '</tr></thead><tbody>'+table+'</tbody></table></div>':'')+chart+'</aside>';
}

function essay(a, task, review) {
  const id=task.id;
  const answer=a.grade?.transcriptions?.[task.id] || a.answers[task.id] || "";
  const grade=a.grade?.items?.find(item=>item.id===task.id);
  const evaluation=grade?'<section class="analysis"><h3>'+score(grade.score)+' / '+grade.max+' 分</h3><h4>修改建议</h4><p>'+
    lines(grade.feedback)+'</p><h4>逐项得分依据与不足</h4>'+grade.criteria.map(item=>'<div class="rubric"><strong>'+html(item.label)+' · '+
    score(item.score)+' / '+item.max+'</strong><p>'+html(item.reason)+'</p>'+
    (item.evidence?'<blockquote>'+html(item.evidence)+'</blockquote>':"")+'</div>').join("")+'</section>':"";
  const transcription=review?
    '<details class="reference"><summary>评分所用文字</summary><p class="draft">'+(answer?lines(answer):"暂未生成")+'</p></details>':
    '<details class="reference transcription"><summary>识别与校对</summary>'+
    '<div class="import-line"><button class="button secondary" data-recognize="'+id+'">识别本题作答</button></div>'+
    '<label for="essay-answer-'+id+'" class="editor-label">校对文字 <span data-word-count>'+wordCountLabel(charCount(answer),task)+
    '</span></label><textarea id="essay-answer-'+id+'" data-essay-answer maxlength="5000" spellcheck="false" placeholder="识别结果将在这里显示">'+
    html(answer)+'</textarea><label class="ink-touch"><input type="checkbox" data-use-transcription '+
    (a.textOverrides?.[task.id]?"checked":"")+'> 评分采用已校对文字</label>'+
    '<p class="tiny muted">更换答卷扫描件后，交卷时会重新识别。</p></details>';
  const reference=review?'<details class="reference" open><summary>参考作答与评分要点</summary><p>'+lines(task.model)+
    '</p><h4>评分要点</h4><p>'+html(task.grading)+'</p>'+(task.tips?'<h4>作答方法</h4><p>'+html(task.tips)+'</p>':'')+'</details>':"";
  return '<section class="essay-question" data-essay-question="'+id+'" aria-labelledby="essay-question-'+id+'">'+
    '<h3 id="essay-question-'+id+'">第 '+id+' 题 <small>'+task.points+' 分</small></h3><p class="stem">'+html(task.prompt)+'</p>'+
    '<p class="essay-instructions">'+html(task.instructions)+'</p>'+window.XiangPaper.sourceLine(task)+
    (!review||a.photoDrafts?.[task.id]?'<section class="photo-answer" data-photo-task="'+task.id+'">'+
      '<h3>纸质答卷扫描</h3></section>':"")+
    (a.inkDrafts?.[task.id]?'<details class="reference"><summary>查看旧笔迹</summary><section class="ink-pad" data-ink-task="'+task.id+'">'+
      '<h3>原始手写答卷</h3></section></details>':"")+
    transcription+evaluation+reference+'</section>';
}

function bookHeading(a) {
  const review=a.submittedAt!==null;
  const objective=a.section==="objective";
  const back='<div class="plan-back-links">'+link("← 每日计划","plan","","back-link")+
    (review&&!objective?link("成绩","result",a.id,"back-link"):link("考试记录","history","","back-link"))+'</div>';
  const mark='<div class="exam-actions"><button class="button secondary" data-manual-result="'+html(a.id)+'">'+
    (hasManualScore(a)?"修改成绩 · "+printManualScore(a.manualScore)+" 分":"录入行测成绩")+'</button></div>';
  const actions=review?(objective?mark:""):'<div class="exam-actions"><span class="timer" id="timer" role="timer">--:--:--</span>'+
    '<button class="button primary" data-submit>交卷</button></div>';
  return '<div class="book-heading">'+back+'<h1>'+sections[a.section].title+(review?(objective?" · 答案与解析":"复盘"):"")+'</h1><span class="set-label">'+setLabel(a.paper)+'</span>'+
    actions+'</div>';
}

function essayBook(a,bank) {
  const review=a.submittedAt!==null;
  const tasks=bank.essay.tasks;
  const materials=bank.essay.materials.map(entry=>'<section class="essay-material-entry"><h3>资料 '+entry.id+'</h3>'+
    entry.text.split("\n").map(t=>"<p>"+html(t)+"</p>").join("")+'</section>').join("");
  const progress=review?"":'<span id="paper-progress">'+totalAnswered(a)+' / '+tasks.length+' 已作答</span>';
  const navigation='<div class="essay-document-nav"><button class="button secondary" data-essay-scroll="essay-material-title">给定资料</button>'+
    '<button class="button secondary" data-essay-scroll="essay-task-title">作答要求</button>'+progress+'</div>';
  return bookHeading(a)+navigation+'<article class="paper-sheet readable-sheet essay-document" aria-labelledby="essay-document-title">'+
    '<header class="paper-title"><h2 id="essay-document-title">申论'+(review?"复盘":"（"+html(a.paper.subtitle)+"）")+'</h2></header>'+
    '<section class="essay-materials"><h2 id="essay-material-title" tabindex="-1">给定资料</h2>'+materials+'</section>'+
    '<section class="essay-tasks"><h2 id="essay-task-title" tabindex="-1">作答要求</h2>'+
    (review?"":'<p class="essay-upload-note">请用纸笔作答，按题扫描答卷。扫描件先保存在本机，交卷时发送评分。</p>')+
    tasks.map(task=>essay(a,task,review)).join("")+'</section>'+
    (hasInterview(a.paper)&&review?'<section class="essay-tasks"><h2>结构化面试</h2>'+
      link("打开面试题本","interview",a.paper.id,"button secondary")+'</section>':'')+'</article>';
}

const essayQuestion=id=>app.querySelector('[data-essay-question="'+id+'"]');

function examBook(a, bank) {
  const pages=objectivePages(a,bank);
  if (!pages) return null;
  const review=a.submittedAt!==null;
  const printed=window.XiangPrintedPages?.[a.paper.id];
  const inline=review&&window.XiangPrintedReview?.[a.paper.id];
  const position=Math.min(review?(inline?a.reviewSheet:a.reviewPage)||1:a.bookPage||window.XiangPaper.pageForChoice(bank,a.current),pages);
  const progress=review?'<ul class="review-legend" aria-label="解析标记"><li class="review-answer">正确答案</li>'+
    '<li class="review-detail">详解与选项比较</li><li class="review-method">通法与速解</li><li class="review-mistake">易错点</li></ul>':
    '<p class="paper-writing-note">请在纸上作答，交卷后可查看解析并手动录入成绩。</p>';
  const pager=window.XiangPaper.pager(position,pages,review?"解析":"试卷");
  const sheet=inline?printedQuestionReview(a,printed,inline,position):
    printed?printedObjectiveSheet(a,review?printed.analysisStart+position-1:position):window.XiangPaper.pageView(a,bank,position,id=>materialView(bank,id,true));
  return bookHeading(a)+progress+pager+sheet+pager;
}

function objectivePages(a,bank) {
  const printed=window.XiangPrintedPages?.[a.paper.id];
  if (!printed) return window.XiangPaper.pages(bank,"objective").length;
  return a.submittedAt===null?printed.examEnd:window.XiangPrintedReview?.[a.paper.id]?.[0].length||
    printed.analysisEnd-printed.analysisStart+1;
}

function printedObjectiveSheet(a,position) {
  return '<figure class="paper-sheet printed-pdf" data-pdf-url="'+printedPdfPath(a.paper.id)+'" data-pdf-page="'+position+'">'+
    '<div class="printed-page"><canvas hidden role="img" aria-label="行测试卷第 '+position+' 页"></canvas>'+
    '<p class="printed-loading" role="status">正在打开试卷…</p></div></figure>';
}

function reviewClips(parts,label,markMap={}) {
  return parts.map(([page,top,bottom],index)=>{
    const height=bottom-top;
    const highlights=(markMap[page]||[]).map(([style,x,y,width,h])=>
      ({style,x:x*.059528-40,y:y*.084189-top,w:width*.059528,h:h*.084189})).filter(mark=>mark.y>=0&&mark.y+mark.h<=height);
    return '<div class="printed-clip" data-clip-page="'+page+'" data-clip-top="'+top+'" data-clip-bottom="'+bottom+'" style="aspect-ratio:517 / '+height+'">'+
      '<canvas hidden role="img" aria-label="'+label+(parts.length>1?'，第 '+(index+1)+' 段':'')+'"></canvas>'+
      '<div class="printed-highlights" aria-hidden="true">'+highlights.map(({style,x,y,w,h})=>'<i class="highlight-'+style+
        '" style="left:'+x/5.17+'%;top:'+100*y/height+'%;width:'+w/5.17+'%;height:'+100*h/height+'%"></i>').join("")+'</div>'+
      '<p class="printed-loading" role="status">正在打开…</p></div>';
  }).join("");
}

function printedQuestionReview(a,printed,[groups,entries,materials],position) {
  return '<article class="paper-sheet readable-sheet printed-review" data-review-pdf="'+printedPdfPath(a.paper.id)+'" aria-label="行测逐题解析">'+
    groups[position-1].map(number=>{
      const [question,analysis]=entries[number];
      const first=number>=101?101+5*Math.floor((number-101)/5):0;
      return '<section class="printed-review-question" id="review-question-'+number+'" aria-labelledby="review-title-'+number+'" tabindex="-1">'+
        '<h2 class="visually-hidden" id="review-title-'+number+'">第 '+number+' 题</h2>'+
        (first?'<details class="review-source"'+(first===number?' open':'')+'><summary>查看第 '+first+'—'+(first+4)+' 题共用资料</summary>'+
          reviewClips(materials[first],"共用资料")+'</details>':'')+reviewClips(question,"第 "+number+" 题题目和选项")+
        '<section class="printed-review-detail"><h3>答案解析 <span class="review-answer">正确答案 '+printed.key[number-1]+'</span></h3>'+
        errorPicker(a.paper.id,number)+reviewClips(analysis,"第 "+number+" 题原解析",printed.marks)+
        (window.XiangObjectiveMethods?.question(a.paper.id,number,parts=>reviewClips(parts,"第 "+number+" 题代入演算"))||"")+'</section></section>';
    }).join("")+'</article>';
}

function exam(a, bank) {
  if (a.section==="essay") return essayBook(a,bank);
  return examBook(a,bank)||'<p class="empty">本卷行测试题暂不可用。 <a href="#history">返回考试记录</a></p>';
}

const rewritePending=new Map();
const originalText=(a,id)=>a.grade.transcriptions?.[id]||a.answers[id]||"";
const rewriteKey=(a,id)=>a.id+"/"+(50+Number(id));

function rewriteLinks(a) {
  return '<section class="panel"><h2>改写与复评</h2><p>选择一题，扫描这道题的完整改写稿。其余题目沿用首次答案。</p><div class="actions">'+
    a.grade.items.map(item=>'<a class="button secondary" href="'+url("rewrite",a.id)+'/'+item.id+'">第 '+item.id+' 题 · '+
      (a.rewrites?.[item.id]?.grade?"查看对比":"扫描改写")+'</a>').join("")+'</div></section>';
}

function compareRewrite(before,after) {
  const delta=after.score-before.score;
  const changes=after.criteria.map(c=>{
    const old=before.criteria.find(o=>o.label.trim()===c.label.trim()&&o.max===c.max);
    return {c,old};
  });
  const improved=changes.filter(({c,old})=>old&&c.score>old.score);
  const weak=changes.filter(({c})=>c.score<c.max);
  const list=items=>items.map(({c,old})=>'<li><strong>'+html(c.label)+' · '+
    (old?score(old.score)+' → ':'')+score(c.score)+' / '+c.max+'</strong>'+
    (old?'<p>首次 · '+lines(old.reason)+'</p>':'')+
    '<p>改写 · '+lines(c.reason)+'</p>'+(c.evidence?'<p>原文依据 · '+lines(c.evidence)+'</p>':'')+'</li>').join("");
  return '<section class="panel rewrite-report"><h2>本题 '+score(before.score)+' → '+score(after.score)+' / '+after.max+
    ' 分 · '+(delta>0?"提高 "+score(delta)+" 分":delta<0?"下降 "+score(-delta)+" 分":"持平")+'</h2>'+
    '<h3>有进步的地方</h3><ul>'+ (list(improved)||'<li>暂无可直接核对的分项提分，请结合两次评语查看。</li>')+'</ul>'+
    '<h3>还需要改进</h3><ul>'+(list(weak)||'<li>本次未列出分项扣分。</li>')+'</ul>'+
    '<h3>下次修改建议</h3><p>'+lines(after.feedback)+'</p></section>';
}

function rewriteView(a,task) {
  const id=task.id;
  const first=a.grade.items.find(item=>item.id===id);
  const draft=a.rewrites?.[id]||{};
  const phase=rewritePending.get(a.id);
  const latest=draft.grade;
  return link("← 首次成绩","result",a.id,"back-link")+heading("第 "+id+" 题 · 改写复评",numberedTitle(a.paper))+
    '<article class="paper-sheet readable-sheet"><p class="stem">'+lines(task.prompt)+'</p><p>'+lines(task.instructions)+'</p>'+
    (latest?compareRewrite(first,latest):"")+
    '<div class="rewrite-pair"><section><h3>首次 · '+score(first.score)+' / '+first.max+' 分</h3><p>'+lines(originalText(a,id)||"首次未作答")+
    '</p><p>'+lines(first.feedback)+'</p>'+(a.photoDrafts?.[id]?'<div class="photo-answer" data-original-scan></div>':"")+'</section>'+
    '<section><h3>改写稿'+(latest?' · '+score(latest.score)+' / '+latest.max+' 分':"")+'</h3>'+
    (latest?'<p>'+lines(draft.gradedText)+'</p>':"")+
    '<div class="photo-answer" data-rewrite-scan></div></section></div>'+
    '<p>请扫描本题完整答案。仅改写一段时，请在识别后补齐其余段落再评分。</p>'+
    '<button class="button secondary" data-rewrite-action="scan">识别改写稿</button>'+
    '<label class="editor-label" for="rewrite-text">校对改写稿</label>'+
    '<textarea id="rewrite-text" rows="9" maxlength="5000">'+html(draft.text||"")+'</textarea>'+
    '<div class="actions"><button class="button primary" data-rewrite-action="grade">提交复评并对比</button>'+
    '<span role="status" data-rewrite-status>'+html(phase||"")+'</span></div></article>';
}

function mountRewrite(a,task) {
  const number=task.id;
  const original=app.querySelector("[data-original-scan]");
  if (original) window.XiangPhotos.mount(original,{key:a.id+"/"+number,readOnly:true,hasPhotos:true,notice:flash});
  const editor=app.querySelector("#rewrite-text");
  a.rewrites??={};
  const draft=a.rewrites[number]??={};
  editor.onchange=()=>{draft.text=editor.value;save();};
  window.XiangPhotos.mount(app.querySelector("[data-rewrite-scan]"),{
    key:rewriteKey(a,number),limit:task.max>0?Math.ceil(task.max/320)+1:5,hasPhotos:draft.photos,notice:flash,
    canWrite:()=>!rewritePending.has(a.id)&&findAttempt(a.id)===a,
    saved:hasPhotos=>{
      draft.photos=hasPhotos;
      draft.text="";
      editor.value="";
      save();
    }
  });
  rewriteStatus(a,rewritePending.get(a.id)||"");
}

function rewriteStatus(a,text) {
  if (route().screen!=="rewrite"||route().id!==a.id) return;
  const status=app.querySelector("[data-rewrite-status]");
  if (!status) return;
  status.textContent=text;
  const busy=rewritePending.has(a.id);
  app.querySelector("#rewrite-text").disabled=busy;
  for (const button of app.querySelectorAll("[data-rewrite-action]")) button.disabled=busy;
}

async function processRewrite(button) {
  const {id,question}=route();
  const a=findAttempt(id);
  if (!a||rewritePending.has(id)) return;
  const draft=a.rewrites?.[question];
  if (!draft) return;
  const scan=button.dataset.rewriteAction==="scan";
  const text=app.querySelector("#rewrite-text").value.trim();
  if (!scan&&text) { draft.text=text; save(); }
  if (!scan&&!text) return flash("请先扫描识别并校对改写稿。");
  if (!await confirm(scan?"识别改写稿":"提交改写复评",scan?"将本题新扫描件发送给英伟达识别。":"将校对稿和其他题首次答案发送给英伟达评分，仅保存本题的复评结果。",scan?"开始识别":"开始评分")) return;
  if (rewritePending.has(id)||findAttempt(id)!==a) return;
  const phase=label=>{rewritePending.set(id,label);rewriteStatus(a,label);};
  let message="";
  try {
    await window.XiangPhotos.whenReady(id);
    if (!scan&&draft.text?.trim()!==text) throw new Error("扫描件已变化，请重新识别并校对。");
    phase("正在连接评阅服务…");
    const endpoint=await endpointConfig();
    if (!localStorage.getItem(reviewDeviceKey)) await connectReviewDevice(endpoint);
    if (scan) {
      const pages=await window.XiangInk.readPhotos(rewriteKey(a,question));
      if (!pages.length) throw new Error("请先扫描改写稿。");
      phase("正在识别改写稿…");
      const data=await sendGrading(reviewEndpoint(endpoint,"recognize"),a,{},{[question]:pages});
      const value=data.transcriptions?.[question];
      if (typeof value!=="string"||!value.trim()||value.length>5000) throw new Error("未取得完整文字，请检查扫描件后重试。");
      draft.text=value;
      message="识别完成，请核对文字后提交复评。";
    } else {
      phase("正在评分并对比…");
      const bank=await getPack(a.paper,true);
      const answers=Object.fromEntries(bank.essay.tasks.map(task=>[task.id,String(task.id)===question?text:originalText(a,task.id)]));
      const result=normalizeGrade(await sendGrading(endpoint,a,answers),bank.essay.tasks);
      draft.grade=result.items.find(item=>String(item.id)===question);
      draft.gradedText=text;
      draft.text=text;
      message="复评完成，已生成分项对比。";
    }
    if (findAttempt(id)!==a) throw new Error("考试记录已变动，请重新打开。");
    if (!save()) throw new Error("本机未能保存复评，请检查存储空间。");
    if (!scan&&todayAssignment()?.id===a.paper.id) markStudyDone("rewrite");
    if (route().screen==="rewrite"&&route().id===id&&route().question===question) await render(true);
  } catch (error) {
    message=error.message||"评阅失败，请重试。";
  } finally {
    rewritePending.delete(id);
    rewriteStatus(a,message);
    flash(message);
  }
}

function results(a, bank) {
  const isEssay=a.section==="essay";
  const manual=hasManualScore(a);
  let detail;
  if (a.manualOnly || (a.paperWriting&&!isEssay)) {
    detail="";
  } else if (!a.grade) {
    const phase=runningGrades.get(a.id);
    detail='<section class="panel pending" aria-live="polite"><h2>'+html(phase||"待评分")+'</h2><p>'+
      html((!phase&&a.error) || "申论作答已保存在本机，联网后可评分。")+'</p>'+
      (runningGrades.has(a.id)?"":'<button class="button primary" data-grade="'+a.id+'">'+
      (a.consent?"重新发起评分":"同意发送作答并评分")+'</button>')+'</section>';
  } else {
    const values=isEssay?a.grade.items.map(g=>["第 "+g.id+" 题",g.max,g.score]):
      a.grade.modules.map(g=>[g.name,g.total,g.correct]);
    detail='<section class="panel module-result"><h2>'+(isEssay?"分题得分":"模块表现")+'</h2>'+
      values.map(([label,max,points])=>'<div><span>'+html(label)+'</span><progress max="'+max+'" value="'+points+
      '"></progress><strong>'+score(points)+' / '+max+'</strong></div>').join("")+'</section>';
  }
  const autoCaption=a.grade?(isEssay?"按试卷给定评分细则评阅":
    "答对 "+a.grade.correct+" 题 · 已答 "+a.grade.answered+" / "+bank.questions.length+" 题"):"";
  const maximum=isEssay?(a.paper.essayMax??100):100;
  const note=manual&&a.grade?"系统评分 "+score(a.grade.score)+" / "+maximum+" 分"+(autoCaption?" · "+autoCaption:""):autoCaption;
  const mainScore=manual?printManualScore(a.manualScore):a.grade?score(a.grade.score):isEssay?"待评分":"待录入";
  const duration=examDuration(a);
  const submitted=(a.manualOnly?"录入于 ":"已交卷 · ")+date(a.submittedAt)+(duration?" · "+duration:"");
  const essayReview=Object.values(a.photoDrafts||{}).some(Boolean)?
    (a.grade?"查看扫描件与修改建议 →":"查看扫描件与原卷 →"):
    (a.grade?"查看作答、不足与修改建议 →":"查看原卷与解析 →");
  return '<div class="plan-back-links">'+link("← 每日计划","plan","","back-link")+
    link("考试记录","history","","back-link")+'</div>'+heading(sections[a.section].short+"成绩",
    numberedTitle(a.paper)+" · V"+a.paper.version,submitted)+
    '<section class="result-banner"><div><p class="label">'+(manual?"手动录入成绩":isEssay?"申论模拟估分":"行测模拟成绩")+'</p><div class="score">'+
    mainScore+(manual||a.grade?' <small>/ '+maximum+'</small>':"")+'</div>'+(note?"<p>"+html(note)+"</p>":"")+'</div>'+
    '<div class="result-actions"><button class="button white" data-manual-result="'+html(a.id)+'">'+
    (manual?"修改手动成绩":"录入成绩")+'</button>'+link(isEssay?essayReview:"查看行测解析","exam",a.id,"button white")+'</div></section>'+detail+(isEssay&&a.grade&&!a.manualOnly?rewriteLinks(a):'');
}

const bankState={cat:"news",sub:"8",mode:"practice",page:1};
function allInterviewQuestions() {
  const base=Object.values(window.XiangInterviews||{}).flat();
  return [...base,...(window.XiangInterviewExtra||[])];
}
function interviewCategoryOf(type) {
  if (type==="综合分析") return "analysis";
  if (["组织协调","组织管理","计划组织"].includes(type)) return "plan";
  if (type==="应急应变") return "emergency";
  if (["沟通协调","人际沟通"].includes(type)) return "comm";
  return "role";
}
function renderSubjectiveBank(sets,kind) {
  return sets.map(({paper,items})=>
    '<article class="paper-sheet readable-sheet printed-review news-quiz-sheet"><h2>'+html(paper.title)+'</h2>'+
    items.map((item,idx)=>{
      if (kind==="essay") {
        return '<section class="printed-review-question news-quiz-question"><h3>第 '+(idx+1)+' 题 · '+html(item.title)+'</h3>'+
          '<details open class="review-source"><summary>给定材料（点击收起/展开）</summary><p class="essay-bank-material">'+html(item.material)+'</p></details>'+
          '<p class="essay-bank-prompt">'+html(item.prompt)+'</p>'+
          '<p class="guide-paper-note">全程在纸质申论答题纸上列提纲与手写。</p>'+
          '<details class="printed-review-detail"><summary>参考答案与采分要点</summary>'+
          '<ul class="essay-bank-points">'+item.points.map(p=>'<li>'+html(p)+'</li>').join("")+'</ul>'+
          '<p class="news-quiz-explain"><strong>审题与写法提示：</strong>'+html(item.tip)+'</p></details></section>';
      }
      return '<section class="printed-review-question news-quiz-question"><h3>第 '+(idx+1)+' 题 · '+html(item.type)+'</h3>'+
        '<p class="news-quiz-stem">'+html(item.prompt)+'</p>'+
        '<p class="guide-paper-note">建议：3 分钟纸上手写提纲关键词，3 分钟脱稿口述作答。</p>'+
        '<details class="printed-review-detail"><summary>答题思路与避坑提醒</summary>'+
        '<p class="news-quiz-explain"><strong>参考思路：</strong>'+html(item.analysis)+'</p>'+
        (item.tips?'<p class="news-quiz-explain"><strong>避坑提醒：</strong>'+html(item.tips)+'</p>':"")+'</details></section>';
    }).join("")+'</article>'
  ).join("");
}

function bankCategories() {
  const newsSubs=sortedNewsQuizKeys().map(info=>({
    id:info.key,label:info.year+"年"+info.month+"月",count:window.XiangNewsQuizzes[info.key].length,
    kind:"news",year:info.year,month:info.month,newsKey:info.key
  }));
  const byModule=(prefix)=>planTopicOrder.map(i=>planTopics[i]).filter(t=>t[0].startsWith(prefix+" · ")).map((t)=>({
    id:t[4],label:t[0].slice(prefix.length+3),courseKey:t[4],title:t[0]+" · 视频配套题库",
    count:window.XiangCourseQuizzes?.[t[4]]?.length||0,kind:"course"
  }));
  const gongjiSubs=gongjiTopics.map(([key,label])=>({
    id:key,label:label.split("（")[0],courseKey:key,title:"公基与常识 · "+label,
    count:window.XiangCourseQuizzes?.[key]?.length||0,kind:"course"
  }));
  const essaySubs=[
    ["summary","归纳概括"],["analysis","综合分析"],["measure","提出对策"],["app","贯彻执行"],["writing","申发论述"]
  ].map(([k,label])=>({
    id:k,label,kind:"essay",title:"申论题库 · "+label,count:window.XiangEssayBank?.[k]?.length||0
  }));
  const ivAll=allInterviewQuestions();
  const interviewSubs=[
    ["analysis","综合分析"],["plan","计划组织"],["emergency","应急应变"],["comm","人际沟通"],["role","岗位认知"]
  ].map(([k,label])=>({
    id:k,label,kind:"interview",title:"面试题库 · "+label,
    count:ivAll.filter(q=>interviewCategoryOf(q.type)===k).length
  }));
  const mistakes=Object.values(read(syncGroups.mistake,{})).filter(m=>textQuizItem(m.paper,m.number));
  return [
    {id:"news",label:"时政专题",subs:newsSubs},
    {id:"data",label:"资料分析",subs:byModule("资料分析")},
    {id:"reasoning",label:"判断推理",subs:byModule("判断推理")},
    {id:"language",label:"言语理解",subs:byModule("言语理解")},
    {id:"math",label:"数量关系",subs:byModule("数量关系")},
    {id:"gongji",label:"政治理论与常识",subs:gongjiSubs},
    {id:"essay",label:"申论题库",subs:essaySubs},
    {id:"interview",label:"面试题库",subs:interviewSubs},
    {id:"mistakes",label:"我的错题本",subs:[
      {id:"all",label:"全部错题",kind:"mistakes",filter:"all",count:mistakes.length},
      {id:"news",label:"时政错题",kind:"mistakes",filter:"news",count:mistakes.filter(m=>m.paper?.startsWith("news-")).length},
      {id:"course",label:"行测与公基错题",kind:"mistakes",filter:"course",count:mistakes.filter(m=>m.paper?.startsWith("course-")).length}
    ]}
  ];
}

function bankItems(sub) {
  if (!sub) return [];
  if (sub.kind==="news") {
    const list=window.XiangNewsQuizzes?.[sub.newsKey]||[];
    return list.map((_,i)=>({paper:{id:"news-"+sub.newsKey,title:newsLabel(sub.year,sub.month)+"时政专项题库（对应本月视频与讲义）"},number:i+1,isText:true}));
  }
  if (sub.kind==="course") {
    const list=window.XiangCourseQuizzes?.[sub.courseKey]||[];
    return list.map((_,i)=>({paper:{id:"course-"+sub.courseKey,title:sub.title},number:i+1,isText:true}));
  }
  if (sub.kind==="essay") {
    const list=window.XiangEssayBank?.[sub.id]||[];
    return list.map(item=>({paper:{id:"essay-"+sub.id,title:sub.title},item,subjective:"essay"}));
  }
  if (sub.kind==="interview") {
    const list=allInterviewQuestions().filter(q=>interviewCategoryOf(q.type)===sub.id);
    return list.map(item=>({paper:{id:"interview-"+sub.id,title:sub.title},item,subjective:"interview"}));
  }
  if (sub.kind==="mistakes") {
    const list=Object.values(read(syncGroups.mistake,{})).sort((a,b)=>(a.due||0)-(b.due||0));
    const out=[];
    for (const m of list) {
      const isN=m.paper?.startsWith("news-");
      const isC=m.paper?.startsWith("course-");
      if (!isN&&!isC) continue;
      if (sub.filter==="news"&&!isN) continue;
      if (sub.filter==="course"&&!isC) continue;
      const tq=textQuizItem(m.paper,m.number);
      if (tq) out.push({paper:{id:m.paper,title:tq.title},number:m.number,isText:true});
    }
    return out;
  }
  return [];
}

function groupBankItems(slice) {
  const groups=new Map();
  for (const item of slice) {
    const id=item.paper.id;
    if (item.subjective) {
      if (!groups.has(id)) groups.set(id,{paper:item.paper,items:[],subjective:item.subjective});
      groups.get(id).items.push(item.item);
    } else {
      if (!groups.has(id)) groups.set(id,{paper:item.paper,numbers:[],isText:item.isText});
      groups.get(id).numbers.push(item.number);
    }
  }
  return [...groups.values()];
}

function questionBankView(rawCat,rawSub) {
  const cats=bankCategories();
  const cat=cats.find(c=>c.id===rawCat)||cats.find(c=>c.id===bankState.cat)||cats[0];
  const sub=cat.subs.find(s=>s.id===rawSub)||cat.subs.find(s=>s.id===bankState.sub)||cat.subs[0];
  if (cat.id!==bankState.cat||sub?.id!==bankState.sub) bankState.page=1;
  bankState.cat=cat.id;
  bankState.sub=sub?.id||"";
  const all=bankItems(sub);
  const pageSize=10;
  const totalPages=Math.max(1,Math.ceil(all.length/pageSize));
  const page=Math.min(Math.max(1,bankState.page),totalPages);
  bankState.page=page;
  const slice=all.slice((page-1)*pageSize,page*pageSize);
  const sets=groupBankItems(slice);
  const isSubjective=["essay","interview"].includes(cat.id);
  const mode=bankState.mode==="memory"&&!isSubjective?"memory":"practice";
  const catTabs=cats.map(c=>'<a class="bank-tab" href="#bank/'+c.id+'/'+(c.subs[0]?.id||"")+'" aria-pressed="'+(c.id===cat.id)+'">'+html(c.label)+'</a>').join("");
  const subTabs=cat.subs.map(s=>{
    const count=s.count??bankItems(s).length;
    return '<a class="bank-sub" href="#bank/'+cat.id+'/'+s.id+'" aria-pressed="'+(s.id===sub?.id)+'">'+html(s.label)+' <small>('+count+')</small></a>';
  }).join("");
  const toolbar='<div class="bank-toolbar"><p class="bank-meta"><strong>'+html(cat.label)+' · '+html(sub?.label||"")+'</strong> · 共 '+all.length+' 题 · 第 '+page+' / '+totalPages+' 组（'+(isSubjective?"全程纸质提纲与手写/口述":"每组 10 题，全程纸质手写")+'）</p>'+
    (isSubjective?"":'<div class="bank-modes"><button type="button" class="bank-mode" data-bank-mode="practice" aria-pressed="'+(mode==="practice")+'">刷题模式（可看解析）</button>'+
    '<button type="button" class="bank-mode" data-bank-mode="memory" aria-pressed="'+(mode==="memory")+'">自测模式（交卷核对）</button></div>')+'</div>';
  const pager=totalPages>1?'<div class="bank-pager">'+
    '<button type="button" class="button secondary" data-bank-page="'+(page-1)+'"'+(page<=1?' disabled':'')+'>上一组</button>'+
    '<span>第 '+page+' / '+totalPages+' 组</span>'+
    '<button type="button" class="button secondary" data-bank-page="'+(page+1)+'"'+(page>=totalPages?' disabled':'')+'>下一组</button></div>':"";
  const body=sets.length
    ? (isSubjective?renderSubjectiveBank(sets,cat.id):studyQuestions(sets,mode))+
      (mode==="memory"?'<div class="actions"><button type="button" class="button primary" data-bank-submit>交卷并核对</button><span role="status" data-study-feedback></span></div>':"")+
      pager
    : '<p class="empty">'+(cat.id==="mistakes"?"当前分类暂无错题。刷题或自测中标记错因、答错的题目会自动收录到这里。":"当前分类暂无可用题目。")+'</p>';
  return '<section class="bank-page">'+heading("通用题库","按专题与考点分类刷题，错题自动同步到错题本与每日复盘。")+
    '<nav class="bank-cats" aria-label="题库一级分类">'+catTabs+'</nav>'+
    '<nav class="bank-subs" aria-label="题库二级分类">'+subTabs+'</nav>'+
    toolbar+body+'</section>';
}

function submitBankQuiz(button) {
  const answers=[...app.querySelectorAll("[data-memory-answer]")];
  const feedback=app.querySelector("[data-study-feedback]");
  const missing=answers.find(field=>!field.value);
  if (missing) { missing.focus(); return flash("请先选完本组所有题目的纸上答案。"); }
  const errors=read(syncGroups.mistake,{});
  const day=planDay(planDate());
  let correct=0;
  for (const field of answers) {
    const id=field.dataset.memoryAnswer;
    const split=id.lastIndexOf("-");
    const paper=id.slice(0,split), number=Number(id.slice(split+1));
    const expected=answerKeyOf(paper,number);
    const right=expected===field.value;
    if (right) correct++;
    else errors[id]={paper,number,reason:errors[id]?.reason||"待确认错因",due:recordDay(day)+1,stage:1,last:recordDay(day)};
    field.disabled=true;
    const details=field.closest(".printed-review-question").querySelector(".printed-review-detail");
    details.hidden=false;
    if (!right&&details.querySelector("select")) details.querySelector("select").value=errors[id].reason;
    details.querySelector("summary").textContent=(right?"答对":"答错")+" · 查看解析";
  }
  try {
    localStorage.setItem(syncGroups.mistake,JSON.stringify(errors));
    recordSync?.schedule();
  } catch { return flash("错题保存失败，请检查本机存储。"); }
  const result="本组答对 "+correct+" / "+answers.length+" 题";
  button.hidden=true;
  if (feedback) feedback.textContent=result+" · 错题已自动加入「我的错题本」";
  flash(result+"，错题已收录。");
}

function historyView() {
  const sorted=attempts.slice().sort((a,b)=>b.startedAt-a.startedAt);
  const byPaper=new Map(selectedPapers.filter(paper=>catalog.some(p=>p.id===paper.id)).map(paper=>[paper.id,{paper,latest:new Map()}]));
  for (const id of usedPaperTimes().keys()) {
    const paper=catalog.find(p=>p.id===id);
    if (paper&&!byPaper.has(id)) byPaper.set(id,{paper,latest:new Map()});
  }
  for (const attempt of sorted) {
    const {paper}=attempt;
    const {id}=paper;
    if (!byPaper.has(id)) byPaper.set(id,{paper,latest:new Map()});
    const {latest}=byPaper.get(id);
    if (!latest.has(attempt.section)) latest.set(attempt.section,attempt);
  }
  const record=a=>{
    const duration=examDuration(a);
    return '<div class="history-record-meta"><span class="muted">'+
      date(a.submittedAt||a.startedAt)+' · V'+html(a.paper.version)+'</span><span class="state">'+(a.submittedAt===null?"进行中":hasManualScore(a)?
        "手动成绩 · "+printManualScore(a.manualScore)+" 分":a.grade?"已评分 · "+score(a.grade.score)+" 分":a.section==="objective"?"已交卷 · 待录入成绩":"待评分")+
      '</span>'+(duration?'<span class="state exam-duration">'+duration+'</span>':"")+'</div>';
  };
  const cards=Array.from(byPaper,([id,{paper,latest}])=>{
    const activePaper=catalog.find(p=>p.id===id)||paper;
    const retired=!catalog.some(p=>p.id===id);
    const titleId="history-paper-"+html(id);
    const subjects=Object.entries(sections).filter(([section])=>!activePaper.essayOnly||section==="essay").map(([section,meta])=>{
      const subjectId=titleId+"-"+section;
      const attempt=latest.get(section);
      const inProgress=attempt?.submittedAt===null;
      const objective=section==="objective";
      const start=attempt?link(inProgress?"继续考试":objective?"查看行测解析":"查看成绩",inProgress||objective?"exam":"result",attempt.id,"button secondary")+restartButton(attempt.id):
        '<button class="button primary" data-start="'+section+'" data-id="'+html(id)+'">开始'+meta.short+'</button>';
      const actions=retired?'<div class="history-actions">'+(attempt?(inProgress?'已下架':link("查看成绩","result",attempt.id,"button secondary"))+
        '<button class="button delete-record" data-delete-attempt="'+html(attempt.id)+'">删除记录</button>':'已下架')+'</div>':'<div class="history-actions">'+start+
        '<button class="button secondary" data-manual-paper="'+html(id)+'" data-manual-section="'+section+'">录入'+meta.short+'成绩</button>'+
        (attempt?'<button class="button delete-record" data-delete-attempt="'+html(attempt.id)+'">删除记录</button>':"")+
        '</div>';
      return '<section class="history-subject" data-section="'+section+'" aria-labelledby="'+subjectId+'">'+
        '<h3 id="'+subjectId+'">'+meta.short+'</h3>'+
        (attempt?'<div class="history-record">'+record(attempt)+actions+'</div>':actions)+'</section>';
    }).join("");
    return '<article class="history-paper" aria-labelledby="'+titleId+'">'+
      '<header class="history-paper-title"><span class="set-label">'+setLabel(activePaper)+'</span><h2 id="'+titleId+'">'+html(activePaper.title)+'</h2>'+(activePaper.printed?'<span class="state">已打印</span>':"")+forecastInfo(findPaper(id)||activePaper)+'</header>'+
      '<div class="history-subjects">'+subjects+(hasInterview(activePaper)&&!retired?
        '<section class="history-subject" data-section="interview"><h3>面试</h3>'+
        (interviewRecord(id).grade?'<span class="state">AI 估分 · '+score(interviewRecord(id).grade.score)+' 分</span>':"")+
        '<div class="history-actions">'+
        link("打开面试题本","interview",id,"button secondary")+'</div></section>':'')+'</div>'+
      '<footer class="history-footer">'+(retired?'':historyFiles(activePaper))+
      '<button class="button delete-record" data-delete-paper-history="'+html(id)+'">删除使用记录</button></footer></article>';
  }).join("");
  const pending=Array.from(openingPapers.values(),({paper,label})=>
    '<article class="paper-card"><div class="paper-symbol">'+setLabel(paper)+'</div><div class="paper-info"><h2>'+html(paper.title)+'</h2><p class="muted" data-opening-label="'+paper.id+'">'+
    html(label)+'</p></div></article>').join("");
  const activeRecords=catalog.filter(p=>byPaper.has(p.id)).length;
  const archived=byPaper.size-activeRecords;
  return heading("考试记录")+'<p class="paper-count">共 '+catalog.length+' 套 · 已有记录 '+activeRecords+' 套'+
    (archived?' · 历史试卷 '+archived+' 套':'')+'</p>'+
    (recordSync?'<section class="backup" aria-label="跨浏览器同步"><span data-sync-status role="status"></span>'+
    '<button class="button secondary" data-sync-copy hidden>复制私有配对链接</button></section>':'')+
    '<div class="paper-list">'+(pending+cards||'<p class="empty">暂无考试记录</p>')+'</div>'+
    '<div class="backup">'+link("试卷回收站","recycle","","button secondary")+
    '<button class="button secondary" data-export>导出备份</button>'+
    '<button class="button secondary" data-import>恢复备份</button>'+
    '<input type="file" hidden id="backup-file" accept=".json,.txt,application/json,text/plain"></div>';
}

async function render(focus=false) {
  const token=++revision;
  const {screen,id,question}=route();
  if (screen==="paper") return selectPaper(id,true);
  for (const item of document.querySelectorAll("[data-nav]")) {
    if (item.dataset.nav===(screen==="bank"?"bank":screen==="roadmap"?"roadmap":["plan","practice","study"].includes(screen)||(screen==="interview"&&question)?"plan":"history")) item.setAttribute("aria-current","page");
    else item.removeAttribute("aria-current");
  }
  let view, presentedBank;
  let takingExam=false;
  try {
    if (screen==="exam" || screen==="result") {
      const attempt=findAttempt(id);
      if (!attempt) throw new Error("找不到这条考试记录");
      const bank=screen==="result"&&attempt.manualOnly?null:await getPack(attempt.paper,true);
      if (attempt.submittedAt===null && Date.now()>=attempt.deadline) {
        await finish(attempt,bank);
        return;
      }
      presentedBank=screen==="exam"?await examLayout(attempt,bank):bank;
      view=screen==="exam"||attempt.submittedAt===null?exam(attempt,presentedBank):results(attempt,bank);
      takingExam=attempt.submittedAt===null;
    } else if (screen==="interview") {
      const paper=findPaper(id);
      if (!paper||!hasInterview(paper)) throw new Error("这套试卷没有面试题");
      app.innerHTML='<p class="empty" role="status">正在打开面试题本…</p>';
      const questions=window.XiangInterviews?.[id]??(await getPack(paper,true)).interview;
      view=interviewView(paper,questions);
    } else if (screen==="rewrite") {
      const attempt=findAttempt(id);
      if (attempt?.section!=="essay"||!attempt.grade||attempt.manualOnly) throw new Error("请先完成首次申论评阅");
      presentedBank=await getPack(attempt.paper,true);
      const task=presentedBank.essay.tasks.find(item=>String(item.id)===question);
      if (!task) throw new Error("找不到改写题目");
      view=rewriteView(attempt,task);
    } else if (screen==="roadmap") view=roadmap(id);
    else if (screen==="bank") view=questionBankView(id,question);
    else if (screen==="plan") view=dailyPlan();
    else if (screen==="study") view=studyView(id,question);
    else if (screen==="practice") view=planPractice(/^\d{1,5}$/.test(id??"")?Number(id):planDay(planDate()),question==="review");
    else if (screen==="history") view=historyView();
    else if (screen==="recycle") view=recycleView();
    else view=hall();
  } catch (error) {
    view='<div class="empty">'+html(error.message)+'。 '+(screen==="interview"?'<a href="#history">返回考试记录</a>':'<a href="#hall">返回试卷大厅</a>')+'</div>';
  }
  if (token!==revision) return;
  topbar.hidden=takingExam;
  app.innerHTML=view;
  if (["plan","practice","study"].includes(screen)) updatePlanSlot();
  if (screen==="rewrite"&&app.querySelector("#rewrite-text")) mountRewrite(findAttempt(id),presentedBank.essay.tasks.find(item=>String(item.id)===question));
  if (recordSync&&["plan","history"].includes(screen)) showSyncStatus();
  const printedSheet=app.querySelector("[data-pdf-url]");
  if (printedSheet) import("./printed-reader.mjs?v=58").then(reader=>{
    if (printedSheet.isConnected) reader.show(printedSheet);
  }).catch(()=>{
    if (printedSheet.isConnected) printedSheet.querySelector("[role=status]").textContent="试卷阅读器暂时无法加载，请检查网络后重新打开。";
  });
  mountPane();
  mountReviewSheets();
  const target=currentAttempt();
  if (screen==="interview") {
    mountInterviewScans(id);
    if (focus&&/^\d+$/.test(question??"")) requestAnimationFrame(()=>{
      if (token===revision) app.querySelector('[data-interview-question="'+question+'"]')?.scrollIntoView();
    });
  }
  for (const photos of app.querySelectorAll("[data-photo-task]")) {
    const number=Number(photos.dataset.photoTask);
    const task=presentedBank.essay.tasks[number-1];
    window.XiangPhotos.mount(photos,{
      key:target.id+"/"+number,
      readOnly:target.submittedAt!==null,canWrite:()=>target.submittedAt===null&&Date.now()<target.deadline,
      limit:task.max>0?Math.ceil(task.max/320)+1:5,hasLegacy:target.inkDrafts?.[number],hasPhotos:target.photoDrafts?.[number],notice:flash,saved:hasPhotos=>{
        (target.photoDrafts??={})[number]=hasPhotos;
        const edits=target.inkEdits??={};
        edits[number]=(edits[number]||0)+1;
        if(target.textOverrides) delete target.textOverrides[number];
        const stale=target.previewTexts?.[number]===target.answers[number]&&Object.hasOwn(target.previewTexts||{},number);
        if(target.previewTexts) delete target.previewTexts[number];
        if(stale) delete target.answers[number];
        const question=currentAttempt()?.id===target.id?essayQuestion(number):null;
        if(question) {
          const useText=question.querySelector("[data-use-transcription]");
          if(useText) useText.checked=false;
          const editor=question.querySelector("[data-essay-answer]");
          if(stale&&editor) {
            editor.value="";
            const counter=question.querySelector("[data-word-count]");
            counter.textContent=wordCountLabel(0,task);
            counter.classList.remove("over-limit");
          }
          updateProgress(target);
        }
        save();
      }
    });
  }
  for (const ink of app.querySelectorAll(".ink-pad[data-ink-task]")) {
    const number=Number(ink.dataset.inkTask);
    window.XiangInk.mount(ink,target.id+"/"+number,{
      readOnly:true,canWrite:()=>false
    });
  }
  if (focus) {
    window.scrollTo(0,0);
    const title=app.querySelector("h1");
    title?.setAttribute("tabindex","-1");
    title?.focus({preventScroll:true});
  }
  timer();
  showUpdate();
}

function updateProgress(a) {
  const size=a.section==="essay"?a.paper.essayCount:a.paper.objectiveCount;
  const visible=app.querySelector("#paper-progress");
  if (visible) visible.textContent=totalAnswered(a)+" / "+size+" 已作答";
}

function confirm(title, message, caption) {
  document.querySelector("#confirm-title").textContent=title;
  document.querySelector("#confirm-text").textContent=message;
  document.querySelector("#confirm-action").textContent=caption;
  return new Promise(resolve=>{
    dialog.returnValue="cancel";
    dialog.addEventListener("close",()=>resolve(dialog.returnValue==="proceed"),{once:true});
    dialog.showModal();
  });
}

function openScoreEntry(paper,section,attempt) {
  if (!paper||!Object.hasOwn(sections,section)||scoreDialog.open) return;
  scoreEntry={paper,section,attempt};
  document.querySelector("#score-entry-title").textContent="录入"+sections[section].short+"成绩";
  document.querySelector("#score-entry-paper").textContent=numberedTitle(paper);
  scoreInput.max=section==="essay"?(paper.essayMax??100):100;
  scoreInput.value=attempt&&hasManualScore(attempt)?String(attempt.manualScore):"";
  clearScore.hidden=!attempt||!hasManualScore(attempt)||attempt.manualOnly;
  scoreDialog.showModal();
}

document.querySelector("#close-score-entry").addEventListener("click",()=>scoreDialog.close());
scoreDialog.addEventListener("close",()=>{scoreEntry=null;});
document.querySelector("#score-entry-form").addEventListener("submit",event=>{
  event.preventDefault();
  if (!scoreEntry||!scoreInput.reportValidity()||!validManualScore(scoreInput.valueAsNumber)) return;
  const {paper,section,attempt}=scoreEntry;
  const a=attempt||makeAttempt(paper,section);
  const before=a.manualScore;
  a.manualScore=scoreInput.valueAsNumber;
  if (!attempt) {
    a.manualOnly=true;
    a.submittedAt=a.startedAt;
    attempts.unshift(a);
  }
  if (!save()) {
    if (attempt) a.manualScore=before;
    else attempts.shift();
    return;
  }
  scoreDialog.close();
  if (route().id===a.id&&["exam","result"].includes(route().screen)) render();
  else go("result",a.id);
});
clearScore.addEventListener("click",()=>{
  const a=scoreEntry?.attempt;
  if (!a||a.manualOnly||!hasManualScore(a)) return;
  const before=a.manualScore;
  delete a.manualScore;
  if (!save()) { a.manualScore=before; return; }
  scoreDialog.close();
  render();
});

async function clearAttemptMedia(records) {
  const essayIds=records.filter(a=>a.section==="essay").map(a=>a.id);
  if (!essayIds.length) return;
  await Promise.allSettled(essayIds.map(id=>window.XiangPhotos.whenReady(id)));
  await window.XiangInk.deleteAttempts(essayIds);
}

async function deletePaperRecords(id, section) {
  const records=attempts.filter(a=>a.paper.id===id&&(!section||a.section===section));
  await clearAttemptMedia(records);
  const removedIds=new Set(records.map(a=>a.id));
  const remaining=attempts.filter(a=>!removedIds.has(a.id));
  if (!section) {
    const draft=interviewDraft(id);
    await window.XiangPhotos.whenReady(draft);
    await window.XiangInk.deleteAttempts([draft]);
    saveInterview(id,null);
  }
  const release=!remaining.some(a=>a.paper.id===id)&&!interviewHasWork(interviewRecord(id));
  if (release) {
    const selected=readSelectedPapers().filter(p=>p.id!==id);
    localStorage.setItem(selectedPapersKey,JSON.stringify(selected));
    selectedPapers=selected;
    for (const key of [deletedUsageKey,usageKey]) {
      const values=read(key,{});
      if (Object.hasOwn(values,id)) {
        delete values[id];
        localStorage.setItem(key,JSON.stringify(values));
      }
    }
  }
  localStorage.setItem(attemptsKey,JSON.stringify(remaining));
  attempts=remaining;
  recordSync?.schedule();
  if (release&&section) go("hall");
  else await render(true);
}

async function removePaperHistory(id) {
  const paper=findPaper(id);
  if (!paper || busy || dialog.open) return;
  if (interviewRequests.has(id)) return flash("请等面试评阅完成后再删除。");
  const hasAnswers=attempts.some(a=>a.paper.id===id)||interviewHasWork(interviewRecord(id));
  const description=hasAnswers?"将删除本卷的作答、照片及成绩。":"将从考试记录移除这套试卷。";
  const synced=recordSync?.linked?"删除会同步到已配对的浏览器。":"";
  busy=true;
  try {
    if (!await confirm("删除试卷使用记录",paper.title+"。"+description+synced+"可在试卷大厅重新选用此卷。","确认删除")) return;
    await deletePaperRecords(id);
    flash("试卷使用记录已删除。");
  } catch { flash("未能完成使用记录删除，请重试。"); }
  finally { busy=false; }
}

async function removeAttempt(id) {
  const a=findAttempt(id);
  if (!a || busy || dialog.open) return;
  const keepsOther=attempts.some(other=>other.paper.id===a.paper.id&&other.section!==a.section);
  const after=keepsOther?"另一科记录将保留。":"此卷将回到试卷大厅，可重新选用。";
  const synced=recordSync?.linked?"删除会同步到已配对的浏览器。":"";
  busy=true;
  try {
    if (!await confirm("删除考试记录",paperTitle(a.paper)+" · "+sections[a.section].short+
      "。将删除本卷该科的作答、照片和成绩。"+synced+after,"确认删除")) return;
    await deletePaperRecords(a.paper.id,a.section);
    flash("考试记录已删除。");
  } catch { flash("未能完成记录删除，请重试。"); }
  finally { busy=false; }
}

function timer() {
  const a=currentAttempt();
  const el=app.querySelector("#timer");
  if (!el || !a) return;
  const rem=Math.ceil(Math.max(0,a.deadline-Date.now())/1000);
  el.textContent=[Math.floor(rem/3600),Math.floor(rem/60)%60,rem%60].map(i=>String(i).padStart(2,"0")).join(":");
  el.classList.toggle("low",rem<300);
}
function showUpdate() {
  updates.hidden=!updateReady||topbar.hidden;
  updates.innerHTML=updateReady?'<span>软件有新版本</span><button class="button secondary" data-update>更新应用</button>':"";
}
async function softwareUpdateStatus() {
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),8000);
  try {
    const response=await fetch("./sw.js?check="+Date.now(),{cache:"no-store",signal:controller.signal});
    if (!response.ok) return "failed";
    const version=Number((await response.text()).match(/"xiang-exam-shell-v(\d+)"/)?.[1]);
    if (!Number.isSafeInteger(version) || version<appVersion) return "failed";
    if (version===appVersion) return "current";
    updateReady=true;
    showUpdate();
    navigator.serviceWorker?.getRegistration().then(registration=>registration?.update()).catch(()=>{});
    return "available";
  } catch { return "failed"; }
  finally { clearTimeout(timeout); }
}

async function checkUpdates(button) {
  if (!navigator.onLine) {
    updateStatus.textContent="当前离线，联网后可检查更新。";
    return;
  }
  const label=button.querySelector("span");
  button.disabled=true;
  button.setAttribute("aria-busy","true");
  label.textContent="正在检查…";
  updateStatus.textContent="正在检查试卷和软件更新…";
  try {
    const [papers,software]=await Promise.all([updateCatalog(),softwareUpdateStatus()]);
    await refreshCatalogView(papers);
    const catalogMessage=papers===undefined?"试卷目录检查失败":papers?"试卷目录已更新":"试卷目录已是最新";
    const softwareMessages={
      available:"发现软件更新，请点「更新应用」",
      current:"软件已是最新",
      failed:"软件版本检查失败",
    };
    updateStatus.textContent=catalogMessage+"。"+softwareMessages[updateReady?"available":software]+"。";
  } catch {
    updateStatus.textContent="检查更新未完成，请稍后重试。";
  } finally {
    label.textContent="检查更新";
    button.removeAttribute("aria-busy");
    button.disabled=false;
  }
}
async function finish(a, bank, foreground=true) {
  const submittedAt=Date.now();
  const processing=window.XiangPhotos.whenReady(a.id);
  if (processing) await processing;
  if (a.submittedAt!==null) return;
  submit(a,bank,submittedAt);
  save();
  if (a.section==="essay"&&a.paper.id===todayAssignment()?.id) markStudyDone("essay");
  if (foreground) {
    if (dialog.open) dialog.close("cancel");
    const destination=a.section==="objective"?"exam":"result";
    if (route().screen===destination&&route().id===a.id) render(true);
    else go(destination,a.id);
  } else if (route().screen==="hall") render();
  offerGrade(a,foreground);
}
async function expiredAttempts() {
  for (const a of attempts.filter(a=>a.submittedAt===null && a.deadline<=Date.now())) {
    try {
      const bank=await getPack(a.paper);
      if (bank) await finish(a,bank,currentAttempt()?.id===a.id);
    } catch {}
  }
}
async function endpointConfig() {
  const response=await fetch("./graders.json",{cache:"no-store"});
  const config=response.ok?await response.json():{};
  if (!config.endpoint) throw new Error("申论评阅服务尚未接通。答卷已保存在本机。");
  const endpoint=new URL(config.endpoint,location.href);
  if (endpoint.href!=="https://qrgcuakftlmzmxpqtfpq.supabase.co/functions/v1/essay-review/grade?forceFunctionRegion=us-west-2") {
    throw new Error("评阅服务配置正在更新。请更新应用后重试。");
  }
  return endpoint;
}

function readReviewDevice(create) {
  return new Promise((resolve,reject)=>{
    const open=indexedDB.open("xiang-exam-review-device",1);
    open.onupgradeneeded=()=>open.result.createObjectStore("keys");
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      const transaction=db.transaction("keys",create?"readwrite":"readonly");
      const store=transaction.objectStore("keys");
      const request=store.get("device");
      let keys;
      request.onsuccess=()=>{
        keys=request.result??create;
        if (!request.result && create) store.add(create,"device");
      };
      transaction.onabort=()=>{db.close();reject(transaction.error);};
      transaction.oncomplete=()=>{db.close();resolve(keys);};
    };
  });
}

function reviewDevice() {
  deviceKeys??=(async()=>{
    const saved=await readReviewDevice();
    if (saved) return saved;
    const keys=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
    return readReviewDevice(keys);
  })().catch(()=>{
    deviceKeys=undefined;
    throw new Error("此浏览器暂时无法保存评阅设备。答卷已保留。");
  });
  return deviceKeys;
}

function base64Url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=+$/,"").replaceAll("+","-").replaceAll("/","_");
}

async function signedReviewRequest(operation, body="") {
  const {publicKey,privateKey}=await reviewDevice();
  const encoder=new TextEncoder();
  const bytes=encoder.encode(body);
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
    byte=>byte.toString(16).padStart(2,"0")).join("");
  const timestamp=Date.now();
  const message=encoder.encode(["xiang-review-v1",operation,timestamp,digest].join("|"));
  const algorithm={name:"ECDSA",hash:"SHA-256"};
  const [publicBytes,signature]=await Promise.all([
    crypto.subtle.exportKey("raw",publicKey),crypto.subtle.sign(algorithm,privateKey,message),
  ]);
  return "Device "+[base64Url(publicBytes),timestamp,digest,base64Url(signature)].join(".");
}

function reviewEndpoint(endpoint, operation) {
  const url=new URL(operation,endpoint);
  url.search=endpoint.search;
  return url;
}

function connectReviewDevice(endpoint) {
  deviceConnection??=(async()=>{
    const url=reviewEndpoint(endpoint,"connect");
    for (let check=0;check<16;check++) {
      const response=await fetch(url,{method:"POST",credentials:"omit",cache:"no-store",
        headers:{Authorization:await signedReviewRequest("connect")},signal:AbortSignal.timeout(12000)});
      const data=await response.json().catch(()=>({}));
      if (response.ok && data.status==="approved") {
        try { localStorage.setItem(reviewDeviceKey,"1"); } catch {}
        return;
      }
      if (response.status!==202 || data.status!=="pending") {
        throw new Error("暂时连不上评阅服务，答卷已保留。");
      }
      if (check<15) await new Promise(resolve=>setTimeout(resolve,5000));
    }
    throw new Error("设备正在等后台确认。答卷已保留，确认后可重新发起评分。");
  })().finally(()=>{deviceConnection=undefined;});
  return deviceConnection;
}

async function sendGrading(endpoint, a, answers, ink) {
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),145000);
  try {
    const body=JSON.stringify({paperId:a.paper.id,version:a.paper.gradeVersion ?? a.paper.version,answers,ink});
    const operation=endpoint.pathname.split("/").at(-1);
    const authorization=await signedReviewRequest(operation,body);
    const response=await fetch(endpoint,{method:"POST",credentials:"omit",cache:"no-store",signal:controller.signal,
      headers:{"Content-Type":"application/json",Authorization:authorization},body});
    const result=await response.json().catch(()=>({}));
    if (response.ok) return result;
    if (result.error==="grading_quota_exhausted") {
      throw new Error("英伟达评阅额度暂不可用，答卷已保存，可稍后重试。");
    }
    if (response.status===401 && result.error==="access_required") {
      try { localStorage.removeItem(reviewDeviceKey); } catch {}
      throw new Error("本设备需要重新确认，请重新发起评分。答卷已保留。");
    }
    if (response.status===504) throw new Error("本次评阅等待超时。答卷已保存，可重试。");
    throw new Error(response.status===429?"评阅请求较多，请稍后重试。":
      result.error==="recognition_failed"?"答卷文字暂未识别，可稍后重试。答卷图片已保存。":"评阅服务暂不可用，稍后可重试。");
  } finally {clearTimeout(timeout);}
}

async function readInk(a,id) {
  const pages=await window.XiangInk.exportPages(a.id+"/"+id);
  if ((a.inkDrafts?.[id]||a.photoDrafts?.[id])&&!pages.length) throw new Error("未能读取本机答卷图片，暂未评分。");
  return pages;
}

async function previewInk(a,button) {
  const id=Number(button.dataset.recognize);
  if (!a.inkDrafts?.[id]&&!a.photoDrafts?.[id]) return flash("请先添加本题的答卷扫描件。");
  if (!await confirm("识别本题作答","将本题答卷图片发给英伟达识别成文字，你可以校对结果。","开始识别")) return;
  const version=a.inkEdits?.[id];
  button.disabled=true;
  try {
    const endpoint=await endpointConfig();
    flash("正在连接评阅设备…");
    await connectReviewDevice(endpoint);
    const data=await sendGrading(reviewEndpoint(endpoint,"recognize"),a,{},{[id]:await readInk(a,id)});
    if (currentAttempt()?.id!==a.id || a.submittedAt!==null) return;
    if (version!==a.inkEdits?.[id]) return flash("笔迹已改动，请重新识别。");
    const value=data.transcriptions?.[id];
    if (typeof value!=="string" || !value.trim()) throw new Error("手写识别未返回文字。");
    const editor=essayQuestion(id)?.querySelector("[data-essay-answer]");
    if (!editor) return;
    (a.previewTexts??={})[id]=value;
    editor.value=value;
    editor.dispatchEvent(new Event("input",{bubbles:true}));
    flash("识别完成。校对后可勾选采用文字。");
  } catch(error) { flash(error.message); }
  finally {button.disabled=false;}
}

async function offerGrade(a, manual=false) {
  if (a.section!=="essay" || a.manualOnly || a.submittedAt===null || !a.consent || a.grade || runningGrades.has(a.id) ||
      (!manual && tried.has(a.id))) return;
  if (!navigator.onLine) {
    a.error="当前离线。联网后将尝试评分。";
    save();
    return;
  }
  if (!manual && !localStorage.getItem(reviewDeviceKey)) return;
  if (!findAttempt(a.id)) return;
  tried.add(a.id);
  const refresh=()=>{if(route().screen==="result" && route().id===a.id) render();};
  const phase=label=>{runningGrades.set(a.id,label);refresh();};
  phase("正在准备答卷…");
  try {
    const endpoint=await endpointConfig();
    if (!localStorage.getItem(reviewDeviceKey)) {
      phase("正在等待设备确认…");
      await connectReviewDevice(endpoint);
    }
    const bank=await getPack(a.paper);
    const scanIds=essayImages(a).filter(id=>!(a.textOverrides?.[id]&&a.answers[id]?.trim()));
    const transcriptions={};
    for (const id of scanIds) {
      const saved=a.recognizedAnswers?.[id];
      if (saved?.edit===(a.inkEdits?.[id]??0) && typeof saved.text==="string" && saved.text.trim() && saved.text.length<=5000) {
        transcriptions[id]=saved.text;
      }
    }
    const toRecognize=scanIds.filter(id=>!Object.hasOwn(transcriptions,id));
    if (toRecognize.length) {
      const ink=Object.fromEntries(await Promise.all(toRecognize.map(async id=>[id,await readInk(a,id)])));
      phase("正在识别手写答案…");
      const scanned=await sendGrading(reviewEndpoint(endpoint,"recognize"),a,{},ink);
      for (const id of toRecognize) {
        const value=scanned.transcriptions?.[id];
        if (typeof value!=="string" || !value.trim() || value.length>5000) {
          throw new Error("有题目的手写文字未识别，答卷扫描件已保存。");
        }
        transcriptions[id]=value;
        (a.recognizedAnswers??={})[id]={edit:a.inkEdits?.[id]??0,text:value};
      }
      save();
    }
    phase("正在评分…");
    const data=await sendGrading(endpoint,a,{...a.answers,...transcriptions});
    const grade=normalizeGrade(data,bank.essay.tasks);
    grade.transcriptions=transcriptions;
    a.grade=grade;
    delete a.recognizedAnswers;
    delete a.error;
  } catch (error) {
    a.error=error instanceof TypeError || error.name==="AbortError"?"暂时连不上评阅服务，答卷已保留。":error.message;
  } finally {
    save();
    runningGrades.delete(a.id);
    refresh();
  }
}

function downloadFile(file) {
  const blob=URL.createObjectURL(file);
  const download=document.createElement("a");
  download.href=blob;
  download.download=file.name;
  document.body.append(download);
  download.click();
  download.remove();
  setTimeout(()=>URL.revokeObjectURL(blob),30000);
}

const standalone=()=>navigator.standalone===true || matchMedia("(display-mode: standalone)").matches ||
  matchMedia("(display-mode: fullscreen)").matches;
const appleTouch=()=>navigator.standalone===true || /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1);
const fileDialog=document.querySelector("#file-save");
const fileStatus=document.querySelector("#file-status");
const fileAction=document.querySelector("#file-action");
const fileLink=document.querySelector("#file-link");
let fileJob=null;

async function pdfBlob(path,requireCache=false) {
  const store=await window.caches?.open("xiang-exam-print-v1").catch(()=>null);
  const saved=await store?.match(path);
  if (saved) return saved.blob();
  const response=await fetch(path);
  if (!response.ok) throw new Error("文件尚未下载。请联网后重试。");
  const blob=await response.blob();
  if (await blob.slice(0,5).text()!=="%PDF-") throw new Error("文件内容有误，请稍后重试。");
  if (store) {
    try { await store.put(path,new Response(blob,{headers:{"Content-Type":"application/pdf"}})); }
    catch { if (requireCache) throw new Error("PDF 离线保存失败，请检查设备剩余空间。"); }
  } else if (requireCache) throw new Error("当前设备无法保存离线 PDF。");
  return blob;
}

function canShareFile(file) {
  try { return !!navigator.share && !!navigator.canShare?.({files:[file]}); }
  catch { return false; }
}
function fallbackSave(job) {
  if (job.file.type==="application/pdf" && !job.url) {
    job.mode="download";
    fileAction.textContent="存储 PDF";
    fileStatus.textContent="文件已从本机读取。";
  } else if (appleTouch() && job.url) {
    fileLink.value=job.url;
    fileLink.hidden=false;
    fileStatus.textContent="可将链接复制到 Safari，打开 PDF 后存储到“文件”。";
    fileAction.textContent="复制文件链接";
    job.mode="copy";
  } else if (appleTouch()) {
    fileStatus.textContent="可复制备份内容并保存为 .txt 文件，之后可用“恢复备份”导入。";
    fileAction.textContent="复制备份内容";
    job.mode="copy";
  } else {
    job.mode="download";
    fileAction.textContent="下载文件";
    fileStatus.textContent="文件已准备好。";
  }
}
async function prepareSave(name,load,url="") {
  const job={name,url};
  fileJob=job;
  document.querySelector("#file-title").textContent=name;
  fileStatus.textContent="正在准备文件…";
  fileLink.hidden=true;
  fileAction.hidden=false;
  fileAction.disabled=true;
  fileAction.textContent="存储文件";
  fileDialog.showModal();
  try {
    const blob=await load();
    if (job!==fileJob || !fileDialog.open) return;
    job.file=new File([blob],name,{type:url?"application/pdf":blob.type});
    if (!url && blob.type!=="application/pdf" && !canShareFile(job.file)) {
      job.file=new File([blob],name.replace(/\.json$/,".txt"),{type:"text/plain"});
    }
    if (canShareFile(job.file)) {
      job.mode="share";
      fileStatus.textContent="点“存储文件”，在系统菜单中选择保存位置。";
    } else fallbackSave(job);
    fileAction.disabled=false;
  } catch {
    if (job!==fileJob) return;
    fileStatus.textContent="文件暂时无法读取。请检查网络，返回后可重新下载。";
    fileAction.hidden=true;
  }
}
document.querySelector("#file-close").onclick=()=>fileDialog.close();
fileDialog.onclose=()=>{fileJob=null;};
fileAction.onclick=async()=>{
  const job=fileJob;
  if (!job?.file) return;
  fileAction.disabled=true;
  try {
    if (job.mode==="share") await navigator.share({files:[job.file]});
    else if (job.mode==="copy") await navigator.clipboard.writeText(job.url||await job.file.text());
    else downloadFile(job.file);
    fileDialog.close();
  } catch(error) {
    if (job!==fileJob) return;
    if (error.name==="AbortError") fileDialog.close();
    else if (job.mode==="share") fallbackSave(job);
    else if (job.mode==="copy") {
      fileLink.value=job.url||await job.file.text();
      fileLink.hidden=false;
      fileLink.focus();
      fileLink.select();
      fileStatus.textContent=job.url?"请长按复制文件链接。":"请长按复制备份内容。";
    } else fileStatus.textContent="保存失败，请重试。";
  } finally { if (job===fileJob) fileAction.disabled=false; }
};
function downloadBackup() {
  const name="湘考试卷-考试记录.json";
  const selections=new Map(selectedPapers.map(p=>[p.id,p]));
  for (const [id,time] of usedPaperTimes()) {
    const paper=findPaper(id);
    if (paper&&!selections.has(id)) selections.set(id,{...paper,selectedAt:time});
  }
  const backup={schema:1,attempts,selectedPapers:[...selections.values()],usageReset:read(usageKey,{})};
  const file=new File([JSON.stringify(backup)],name,{type:"application/json"});
  if (standalone()) return prepareSave(name,()=>file);
  downloadFile(file);
}

function validBackup(a) {
  return a && idValid(a.id) && validPaper(a.paper) && Object.hasOwn(sections,a.section) &&
    Number.isFinite(a.startedAt) && Number.isFinite(a.deadline) && a.deadline>a.startedAt &&
    (a.submittedAt===null || Number.isFinite(a.submittedAt) && a.submittedAt<=a.deadline) &&
    Number.isInteger(a.current) && a.current>0 && typeof a.answers==="object" && a.answers &&
    Object.entries(a.answers).every(([id,value])=>/^[1-9]\d{0,2}$/.test(id) && typeof value==="string" &&
      (a.section==="essay"?+id<=a.paper.essayCount&&value.length<=5000:/^[A-D]$/.test(value)));
}

async function restore(input) {
  try {
    const file=input.files[0];
    if (!file) return;
    if (file.size>5000000) throw new Error("备份文件过大");
    const data=JSON.parse(await file.text());
    if (data.schema!==1 || !Array.isArray(data.attempts) || !data.attempts.every(validBackup)) throw new Error("备份文件格式有误");
    const selections=data.selectedPapers??[];
    const resets=data.usageReset??{};
    if (!Array.isArray(selections)||!selections.every(p=>validPaper(p)&&(p.selectedAt===undefined||Number.isFinite(p.selectedAt)))||
        !resets||Array.isArray(resets)||typeof resets!=="object"||
        !Object.entries(resets).every(([id,t])=>idValid(id)&&Number.isFinite(t))) throw new Error("备份中的试卷使用记录有误。");
    let added=0;
    for (const a of data.attempts) {
      if (findAttempt(a.id)) continue;
      const bank=await getPack(a.paper,true);
      a.marks=Object.fromEntries(Object.entries(a.marks||{}).filter(([id,on])=>/^[1-9]\d{0,2}$/.test(id)&&on===true));
      a.current=Math.max(1,Math.min(a.current,itemList(bank,a.section).length));
      a.consent=false;
      a.inkDrafts={};
      a.photoDrafts={};
      delete a.recognizedAnswers;
      if (!hasManualScore(a)) delete a.manualScore;
      a.manualOnly=a.manualOnly===true&&a.submittedAt!==null&&hasManualScore(a);
      if (a.manualOnly || (a.section==="objective"&&a.paperWriting===true)) a.grade=null;
      else if (a.submittedAt!==null && a.section==="objective") a.grade=window.XiangExam.gradeObjective(bank,a.answers);
      else if (a.submittedAt!==null && a.section==="essay") {
        if (a.grade?.kind==="ai") {
          try {
            const transcriptions=a.grade.transcriptions;
            a.grade=normalizeGrade(a.grade,bank.essay.tasks);
            a.grade.transcriptions=Object.fromEntries(Object.entries(transcriptions||{})
              .filter(([id,value])=>bank.essay.tasks.some(task=>String(task.id)===id)&&typeof value==="string"&&value.length<=5000));
          } catch { a.grade=null; }
        } else if (Object.values(a.answers).every(x=>!x.trim())) {
          const closed=a.submittedAt;
          a.submittedAt=null;
          submit(a,bank,closed);
        } else a.grade=null;
      }
      attempts.push(a);
      added++;
    }
    const byId=new Map(readSelectedPapers().map(p=>[p.id,p]));
    for (const p of selections) {
      if (!byId.has(p.id)||(p.selectedAt||1)>(byId.get(p.id).selectedAt||1)) byId.set(p.id,p);
    }
    const mergedResets=read(usageKey,{});
    for (const [id,time] of Object.entries(resets)) mergedResets[id]=Math.max(mergedResets[id]||0,time);
    localStorage.setItem(usageKey,JSON.stringify(mergedResets));
    localStorage.setItem(selectedPapersKey,JSON.stringify([...byId.values()]));
    selectedPapers=[...byId.values()];
    if (save()) flash("已恢复考试记录。");
    await expiredAttempts();
    render();
  } catch (error) { flash(error.message); }
  finally { input.value=""; }
}

document.addEventListener("click",async event=>{
  if (event.target.closest('.desk a[href^="#study/errors/"]')) {event.preventDefault();return pickTask("errors");}
  const action=event.target.closest("[data-pick],[data-next],[data-begin]");
  if (action) {
    if (action.dataset.begin) return pickTask(action.dataset.begin,true);
    if (action.dataset.pick) return pickTask(action.dataset.pick);
    const desk=action.closest(".desk");
    if (desk.dataset.planDate===planDate()) {
      markStudyDone(desk.querySelector(".lesson-pane").dataset.pane);
      refreshPlanProgress();
    }
    return pickTask(action.dataset.next);
  }
  const watch=event.target.closest("[data-video]");
  if (watch&&watch.closest(".desk-content")&&app.querySelector(".inline-video")) return inlineVideo(watch,true);
  if (watch) return openCourse(watch.dataset.video,Number(watch.dataset.episode),Number(watch.dataset.offset)||0);
  const newsButton=event.target.closest("[data-news-day]");
  if (newsButton) return openNews(Number(newsButton.dataset.newsDay));
  const jump=event.target.closest("[data-jump-slot]");
  if (jump) {
    event.preventDefault();
    const slot=document.getElementById(jump.dataset.jumpSlot);
    slot?.focus({preventScroll:true});
    slot?.scrollIntoView({block:"start"});
    return;
  }
  const pdf=event.target.closest("a[data-print]");
  if (pdf && (standalone()||pdf.pathname.includes("/personal-"))) {
    event.preventDefault();
    return prepareSave(pdf.download,()=>pdfBlob(pdf.href),pdf.pathname.includes("/personal-")?"":pdf.href);
  }
  const button=event.target.closest("button");
  if (!button || button.disabled) return;
  if (button.dataset.rewriteAction) return processRewrite(button);
  if (button.hasAttribute("data-bank-submit")) return submitBankQuiz(button);
  if (button.dataset.bankMode) { bankState.mode=button.dataset.bankMode; return render(false); }
  if (button.dataset.bankPage) { bankState.page=Number(button.dataset.bankPage); return render(true); }
  if (button.hasAttribute("data-study-submit")) return submitStudy(button);
  if (button.dataset.planFinish) {
    const date=planDate();
    if (Number(button.dataset.planDay)===planDay(date)) {
      try { savePlanTask(date,button.dataset.planFinish,true); }
      catch { return flash("无法在当前浏览器保存计划进度。"); }
    }
    if (app.querySelector(".lesson-pane")) {refreshPlanProgress(); return pickTask("objective",true);}
    if (button.dataset.planFinish==="practice"&&Number(button.dataset.planDay)===planDay(date)) return (location.hash="#study/objective/"+button.dataset.planDay);
    location.hash=url("plan");
    return;
  }
  const {selectPaper:selection,start,id,download,restart,grade,bookPage,essayScroll}=button.dataset;
  if (button.hasAttribute("data-recycle-paper")||button.hasAttribute("data-restore-paper")) return setPaperRecycled(button);
  if (button.id==="refresh") return checkUpdates(button);
  if (button.hasAttribute("data-update") && updateReady) {
    button.disabled=true;
    try {
      const {screen,id:recordId}=route();
      await window.XiangPhotos.whenReady(screen==="interview"?interviewDraft(recordId):currentAttempt()?.id);
      await window.XiangInk.flushWrites();
      location.replace(new URL("./?refresh="+Date.now()+location.hash,location.href));
    } catch {
      flash("答卷暂未保存，请稍后再更新。");
      button.disabled=false;
    }
    return;
  }
  if (selection) {
    const paper=findPaper(selection);
    if (paper) {
      if (openingPapers.has(selection)) return;
      openingPapers.set(selection,{paper,label:"正在读取试卷…"});
      render();
      try {
        if (!await getPack(paper,true)) throw new Error("试卷尚未就绪，请重试。");
      }
      catch (error) {
        openingPapers.delete(selection);
        if (["hall","history"].includes(route().screen)) render();
        flash(error instanceof TypeError?"无法下载试卷，请检查网络后重试。":error.message);
        return;
      }
      openingPapers.delete(selection);
    }
    return selectPaper(selection);
  }
  if (button.dataset.deletePaperHistory) return removePaperHistory(button.dataset.deletePaperHistory);
  if (button.dataset.interviewGrade) return reviewInterview(button.dataset.interviewGrade);
  if (button.dataset.interviewRecognize) return reviewInterview(route().id,Number(button.dataset.interviewRecognize));
  if (button.dataset.deleteAttempt) return removeAttempt(button.dataset.deleteAttempt);
  if (button.dataset.manualPaper) return openScoreEntry(findPaper(button.dataset.manualPaper),button.dataset.manualSection);
  if (button.dataset.manualResult) {
    const attempt=findAttempt(button.dataset.manualResult);
    if (attempt&&attempt.submittedAt!==null) openScoreEntry(attempt.paper,attempt.section,attempt);
    return;
  }
  if (button.hasAttribute("data-export")) return downloadBackup();
  if (button.hasAttribute("data-import")) return app.querySelector("#backup-file").click();
  if (button.hasAttribute("data-sync-copy")) {
    const pairing=recordSync.pairingLink();
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing);
      flash("已复制私有配对链接，请只在自己的浏览器打开。");
    } catch {
      const input=document.createElement("input");
      input.readOnly=true;
      input.value=pairing;
      input.setAttribute("aria-label","私有配对链接");
      button.after(input);
      input.select();
    }
    return;
  }
  if (grade) {
    const a=findAttempt(grade);
    if (!a) return;
    if (!a.consent) {
      if (!await confirm("申论自动评分","将本卷申论作答发送给英伟达进行识别和估分。","同意并评分")) return;
      a.consent=true;
      save();
    }
    return offerGrade(a,true);
  }
  if (start || download || restart) {
    if (busy) return;
    const original=restart?findAttempt(restart):null;
    if (restart && !original) return;
    const section=original?.section||start;
    const paper=original?catalog.find(p=>p.id===original.paper.id)||original.paper:findPaper(id||download);
    if (!paper) return;
    busy=true;
    button.disabled=true;
    try {
      await getPack(paper,true,Boolean(download));
      if (download) {
        const print=paper.numberedPrint??paper.print;
        if (paper.printed) await pdfBlob(printedPdfPath(paper.id),true);
        if (print) await Promise.all(Object.values(print).map(path=>pdfBlob(path,true)));
        flash("整套试卷已下载。");
        return;
      }
      await expiredAttempts();
      const existing=otherAttempts(attempts,paper.id,section).find(a=>a.submittedAt===null);
      if (existing && !restart) return go("exam",existing.id);
      const isEssay=section==="essay";
      const message=(restart?"将新建一次考试。原记录仍可随备份导出。"+
        (paper.version!==original.paper.version?"新考试使用当前发布的 V"+paper.version+" 试卷。":""):"")+
        "时长 "+sections[section].minutes+" 分钟，切到后台也会继续计时。"+
        (isEssay?" 请用纸笔作答并扫描答卷。开始计时即同意交卷后（含到时自动交卷）将答卷扫描件和校对文字发给英伟达识别和评分。":" 请在纸上作答。");
      if (!await confirm((restart?"重新开始":"开始")+sections[section].short,message,"开始计时")) return;
      const a=makeAttempt(paper,section);
      a.consent=isEssay;
      attempts.unshift(a);
      if (!save()) { attempts.shift(); return; }
      go("exam",a.id);
    } catch(error) { flash(error.message); }
    finally { busy=false; button.disabled=false; }
    return;
  }
  const a=currentAttempt();
  if (!a) return;
  const bank=packs.get(keyOf(a.paper));
  if (!bank) return;
  if (a.submittedAt===null && Date.now()>=a.deadline) return finish(a,bank);
  if (essayScroll) {
    const heading=document.getElementById(essayScroll);
    heading?.focus({preventScroll:true});
    heading?.scrollIntoView({block:"start"});
    return;
  }
  if (bookPage) {
    const pages=objectivePages(a,examLayouts.get(bank)||bank);
    const page=Number(bookPage);
    if (page>=1&&page<=pages) {
      if (a.submittedAt!==null) {
        if (window.XiangPrintedReview?.[a.paper.id]) a.reviewSheet=page;
        else a.reviewPage=page;
      }
      else a.bookPage=page;
      save();await render();
      window.scrollTo(0,0);
    }
    return;
  }
  if (button.hasAttribute("data-recognize") && a.submittedAt===null) return previewInk(a,button);
  if (a.submittedAt!==null) return;
  if (Date.now()>=a.deadline) return finish(a,bank);
  if (button.hasAttribute("data-submit")) {
    if (window.XiangPhotos.whenReady(a.id)) return flash("正在保存答卷扫描件，请稍候。");
    const missing=itemList(bank,a.section).length-totalAnswered(a);
    const isEssay=a.section==="essay";
    const message=isEssay?(missing?"还有 "+missing+" 题未作答。":"全部题目已作答。")+
      " 联网后将答卷扫描件及校对文字发送给英伟达识别和评分。扫描件与成绩保存在本机。":
      "交卷后停止计时并打开答案解析。可对照纸上答案核分，再手动录入成绩。";
    if (!await confirm("确认交卷",message,isEssay?"交卷并评分":"确认交卷")) return;
    a.consent=isEssay;
    await finish(a,bank);
  }
});

app.addEventListener("input",event=>{
  const editor=event.target;
  if (editor.hasAttribute("data-interview-answer")) {
    const {id}=route();
    if (!activeInterview(id)||interviewRequests.has(id)) return;
    const record=interviewRecord(id);
    const answers={...record.answers,[editor.dataset.interviewAnswer]:editor.value};
    try {
      saveInterview(id,{answers,photoDrafts:record.photoDrafts});
      updateInterviewAfterEdit(id);
    } catch { flash("面试作答暂未保存，请检查本机存储。"); }
    return;
  }
  if (!editor.hasAttribute("data-essay-answer")) return;
  const a=currentAttempt();
  if (!a || a.submittedAt!==null || Date.now()>=a.deadline) return;
  const question=editor.closest("[data-essay-question]");
  const task=packs.get(keyOf(a.paper)).essay.tasks[Number(question.dataset.essayQuestion)-1];
  a.answers[task.id]=editor.value;
  const count=charCount(editor.value);
  const counter=question.querySelector("[data-word-count]");
  counter.textContent=wordCountLabel(count,task);
  counter.classList.toggle("over-limit",task.max>0 && count>task.max);
  updateProgress(a);
  save();
});
app.addEventListener("change",async event=>{
  const file=event.target;
  if (file.matches(".guide-review [data-step], .guide-review [data-guide-level]")) {
    const box=file.closest(".guide-review");
    const steps=[...box.querySelectorAll("[data-step]")];
    const done=steps.filter(s=>s.checked).length;
    const badge=box.querySelector("[data-guide-progress]");
    if (badge) badge.textContent="已完成 "+done+" / "+steps.length+" 步";
    const tip=box.querySelector("[data-guide-tip]");
    const level=box.querySelector("[data-guide-level]:checked")?.value||"";
    if (tip) tip.hidden=!level.includes("卡点");
    return;
  }
  if (file.matches("[data-error-reason]")) return recordError(file);
  if (file.id==="plan-course-start") {
    const lessons=window.XiangMarkCourse;
    const index=lessons.findIndex(lesson=>lesson.page===Number(file.value));
    if (index<0) return;
    app.querySelector("[data-plan-course-links]").innerHTML=planCourseLinks(lessons.slice(index,index+1));
    const selectedVideo=app.querySelector("[data-plan-course-links] [data-video]");
    if (selectedVideo&&app.querySelector(".inline-video")) inlineVideo(selectedVideo);
    try { localStorage.setItem(planCourseKey,JSON.stringify({date:planDate(),page:Number(file.value)})); }
    catch { flash("课程位置无法保存到本机。"); }
    return;
  }
  if (file.matches("[data-plan-task]")) {
    const date=planDate();
    if (file.closest("[data-plan-date]").dataset.planDate!==date) {
      await render();
      return flash("已进入新一天，请重新勾选今天的任务。");
    }
    try {
      savePlanTask(date,file.dataset.planTask,file.checked);
    } catch {
      file.checked=!file.checked;
      return flash("无法在当前浏览器保存计划进度。");
    }
    refreshPlanProgress();
    return;
  }
  if (file.id==="backup-file") return restore(file);
  if (file.hasAttribute("data-use-transcription")) {
    const a=currentAttempt();
    if (!a||a.submittedAt!==null) return;
    const id=file.closest("[data-essay-question]").dataset.essayQuestion;
    if (file.checked&&!a.answers[id]?.trim()) {
      file.checked=false; return flash("请先完成识别或输入校对文字。");
    }
    (a.textOverrides??={})[id]=file.checked;
    save();
    return;
  }
});
document.querySelector(".skip-link").addEventListener("click",event=>{event.preventDefault();app.focus();});
function handleRouteChange() {
  const {screen,id}=route();
  const map=app.querySelector(".roadmap");
  if (screen!=="roadmap"||!map) return render(true);
  const days=[...map.querySelectorAll(".map-days a")];
  const selected=days.find(day=>day.getAttribute("href")===url("roadmap",id));
  if (!selected) return render(false);

  // Keep the same week and its focused date in place while replacing the lesson.
  const template=document.createElement("template");
  template.innerHTML=roadmap(id);
  const article=map.querySelector(".map-body article");
  const next=template.content.querySelector(".map-body article");
  next.setAttribute("aria-live","polite");
  for (const day of days) {
    if (day===selected) day.setAttribute("aria-current","step");
    else day.removeAttribute("aria-current");
  }
  article.replaceWith(next);
}
window.addEventListener("hashchange",handleRouteChange);
window.addEventListener("online",()=>{
  tried.clear();
  attempts.forEach(a=>offerGrade(a));
  updateCatalog().then(refreshCatalogView);
});
window.addEventListener("storage",event=>{
  if (Object.values(syncGroups).includes(event.key)) recordSync?.schedule();
  if (event.key===planProgressKey) { if (route().screen==="roadmap") render(); else refreshPlanProgress(); }
  if (event.key===syncGroups.study&&route().screen==="plan") refreshPlanProgress();
  if (event.key===privateCatalogKey) { mergeCatalog(); if (["hall","recycle"].includes(route().screen)) render(); }
  if (event.key===recycledPapersKey&&["hall","recycle"].includes(route().screen)) render();
  if ([usageKey,deletedUsageKey].includes(event.key)&&["hall","history"].includes(route().screen)) render();
  if (event.key===selectedPapersKey) {
    selectedPapers=readSelectedPapers();
    if (["hall","history"].includes(route().screen)) render();
  }
  if (event.key===attemptsKey && !runningGrades.size) {
    attempts=read(attemptsKey,[]);
    render();
  }
});
document.addEventListener("visibilitychange",()=>{if(!document.hidden){timer();expiredAttempts();}});

async function initReviewWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    let controlled=!!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange",()=>{
      if (controlled) {
        softwareUpdateStatus().then(status=>{
          if (status==="available" && !document.querySelector("#refresh").disabled) {
            updateStatus.textContent="发现软件更新，请点「更新应用」。";
          }
        });
      }
      controlled=true;
    });
    await navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"});
  } catch {}
}

async function init() {
  try { localStorage.removeItem("xiang-exam-review-access-v1"); } catch {}
  try { migratePlanProgress(); } catch { flash("旧的计划进度暂时无法迁移。"); }
  if (location.hash.startsWith("#review=")) history.replaceState(history.state,"","#history");
  const address=new URL(location.href);
  if (address.searchParams.has("refresh")) {
    address.searchParams.delete("refresh");
    history.replaceState(history.state,"",address.href);
  }
  initReviewWorker();
  const activePaper=currentAttempt()?.paper;
  const missingLayout=activePaper && !catalog.some(p=>p.id===activePaper.id &&
    (p.version===activePaper.version && p.layoutFor!==undefined || p.layoutFor?.includes(activePaper.version)));
  const refreshNow=!essayByNumber.size || !catalog.length || missingLayout&&navigator.onLine;
  if (refreshNow) await updateCatalog();
  await expiredAttempts();
  await render();
  if (!refreshNow) updateCatalog().then(refreshCatalogView);
  recordSync?.start({snapshot:syncSnapshot,apply:applySyncedRecord,update:showSyncStatus,changed:syncedRecordsChanged});
  attempts.forEach(a=>offerGrade(a));
  setInterval(()=>{timer();expiredAttempts();updatePlanSlot();},1000);
}
init();
})();
