(() => {
"use strict";
const html=s=>String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const chapterNumbers=["一","二","三","四","五","六","七","八"];
function pages(bank, section) {
  if (section==="objective") {
    const anchors=bank.choiceBlanks||bank.optionAreas;
    if (anchors?.flat().length) return anchors.filter(page=>page.length);
    return Array.from({length:Math.ceil(bank.questions.length/5)},(_,index)=>
      bank.questions.slice(index*5,index*5+5).map(question=>[question.id]));
  }
  return bank.book?.[section]||[];
}
function pageForChoice(bank,id) {
  if (id<=1) return 1;
  const anchors=bank.choiceBlanks||bank.optionAreas||[];
  const index=anchors.findIndex(page=>page.some(([question])=>question===id));
  return index<0?1:index+1;
}
function pager(position,total,label="试卷") {
  return '<div class="book-pager"><button class="button secondary" data-book-page="'+(position-1)+'" '+
    (position<=1?"disabled":"")+'>上一页</button><span>'+label+' '+position+' / '+total+' 页</span>'+
    '<button class="button secondary" data-book-page="'+(position+1)+'" '+(position>=total?"disabled":"")+'>下一页</button></div>';
}
function sourceLine(item) {
  const s=item.source;
  if (!s || typeof s.label!=="string" || typeof s.url!=="string" || !s.url.startsWith("https://")) return "";
  return '<p class="question-source">题源　<a href="'+html(s.url)+'" target="_blank" rel="noopener noreferrer">'+html(s.label)+'</a>　'+html(s.locator)+'</p>';
}
function answerReview(q) {
  return '<section class="book-analysis"><h4 class="review-answer">正确答案 '+html(q.answer)+'</h4><dl>'+
    Object.entries(q.analysis||{}).map(([title,detail])=>{
      const style=/易错|误选|错误/.test(title)?"mistake":/通法|通用|速解|快速/.test(title)?"method":"detail";
      return '<div class="review-'+style+'"><dt>'+html(title)+'</dt><dd>'+html(detail)+'</dd></div>';
    }).join("")+
    '</dl></section>';
}
function objectiveText(attempt,bank,position,anchors,materialView) {
  const review=attempt.submittedAt!==null;
  const ids=[...new Set(anchors.map(([id])=>id))];
  const items=ids.map((id,index)=>{
    const q=bank.questions[id-1];
    const moduleIndex=bank.modules.findIndex(m=>m.from===id);
    const chapter=bank.modules[moduleIndex];
    const heading=chapter?'<h3 class="book-chapter">第'+chapterNumbers[moduleIndex]+'部分　'+html(chapter.name)+
      ' <span>'+chapter.from+'—'+chapter.to+'题</span></h3>':"";
    const options=Object.entries(q.options);
    const optionStyle=q.optionImages?" diagrams":options.some(([,value])=>value.length>12||value.includes("\n"))?" long-options":"";
    const diagram=q.image?'<img class="book-diagram" src="'+q.image+'" alt="第 '+id+' 题图形">':"";
    const optionsList=options.map(([letter,value])=>'<li><b>'+letter+'.</b> '+
      (q.optionImages?'<img src="'+q.optionImages[letter]+'" alt="选项 '+letter+' 图形">'+html(value):html(value))+'</li>').join("");
    const material=id>=101&&(id-101)%5===0?materialView(id):
      id>101&&index===0?'<details class="book-repeat"><summary>查看本组资料</summary>'+materialView(id)+'</details>':"";
    return heading+material+'<section class="book-question" aria-label="第 '+id+' 题">'+
      '<span class="book-number" aria-hidden="true">'+id+'.</span><div class="book-question-body">'+
      '<p class="book-stem">'+html(q.stem)+'</p>'+diagram+
      '<ul class="book-options'+optionStyle+'">'+optionsList+'</ul>'+sourceLine(q)+
      (review?answerReview(q):"")+'</div></section>';
  }).join("");
  return '<article class="paper-sheet readable-sheet" aria-label="行测试卷第 '+position+' 页">'+
    (position===1?'<header class="paper-title"><h2>行政职业能力测验</h2><p>'+bank.questions.length+
      ' 题</p></header>':"")+items+'</article>';
}
function pageView(attempt,bank,position,materialView) {
  const {section}=attempt;
  const image=pages(bank,section)[position-1];
  if (!image) return "";
  if (section==="objective") return objectiveText(attempt,bank,position,image,materialView);
  return '<figure class="paper-sheet book-sheet"><img src="'+image+'" alt="原版'+
    (section==="essay"?"申论":"行测")+'试卷第 '+position+' 页"></figure>';
}
window.XiangPaper={pages,pageForChoice,pager,pageView,sourceLine};
})();
