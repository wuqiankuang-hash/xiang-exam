(() => {
"use strict";
const html=s=>String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const chapterNumbers=["一","二","三","四","五","六","七","八"];
function pages(bank, section) {
  return bank.book?.[section]||[];
}
function pageForChoice(bank,id) {
  if (id<=1) return 1;
  const anchors=bank.choiceBlanks||bank.optionAreas||[];
  const index=anchors.findIndex(page=>page.some(([question])=>question===id));
  return index<0?1:index+1;
}
function pager(position,total) {
  return '<div class="book-pager"><button class="button secondary" data-book-page="'+(position-1)+'" '+
    (position<=1?"disabled":"")+'>上一页</button><span>试卷 '+position+' / '+total+' 页</span>'+
    '<button class="button secondary" data-book-page="'+(position+1)+'" '+(position>=total?"disabled":"")+'>下一页</button></div>';
}
function dropdown(attempt,id) {
  const current=attempt.answers[id]||"";
  return '<label class="choice-blank '+(current?"answered":"")+'">'+
    '<span aria-hidden="true">（</span><select aria-label="第 '+id+' 题选项" data-blank-id="'+id+'">'+
    '<option value=""> </option>'+Array.from("ABCD",letter=>'<option value="'+letter+'"'+
      (current===letter?" selected":"")+'>'+letter+'</option>').join("")+
    '</select><span aria-hidden="true">）</span></label>';
}
function answerReview(attempt,q) {
  return '<p class="book-response">你的作答 '+(html(attempt.answers[q.id])||"未作答")+'</p>'+
    '<section class="book-analysis"><h4>正确答案 '+html(q.answer)+'</h4><h4>答案解析</h4><dl>'+
    Object.entries(q.analysis).map(([title,detail])=>'<div><dt>'+html(title)+'</dt><dd>'+html(detail)+'</dd></div>').join("")+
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
      (q.optionImages?'<img src="'+q.optionImages[letter]+'" alt="选项 '+letter+' 图形">':html(value))+'</li>').join("");
    const material=id>=101&&(id-101)%5===0?materialView(id):
      id>101&&index===0?'<details class="book-repeat"><summary>查看本组资料</summary>'+materialView(id)+'</details>':"";
    return heading+material+'<section class="book-question" aria-label="第 '+id+' 题">'+
      '<span class="book-number" aria-hidden="true">'+id+'.</span><div class="book-question-body">'+
      '<p class="book-stem">'+html(q.stem)+(review?"":" "+dropdown(attempt,id))+'</p>'+diagram+
      '<ul class="book-options'+optionStyle+'">'+optionsList+'</ul>'+
      (review?answerReview(attempt,q):"")+'</div></section>';
  }).join("");
  return '<article class="paper-sheet readable-sheet" aria-label="行测试卷第 '+position+' 页">'+
    (position===1?'<header class="paper-title"><h2>行政职业能力测验</h2><p>'+bank.questions.length+
      ' 题'+(review?"":"　按题干括号选择 A–D")+'</p></header>':"")+items+'</article>';
}
function essayText(bank,position) {
  const groups=[[0,2],[2,4],[4,5]];
  const [start,end]=groups[position-1];
  const entries=bank.essay.materials.slice(start,end);
  return '<article class="paper-sheet readable-sheet essay-material-sheet" aria-label="申论试卷第 '+position+' 页">'+
    (position===1?'<header class="paper-title"><h2>给定资料</h2><p>阅读资料后，翻到作答页手写</p></header>':"")+
    entries.map(m=>'<section class="book-material"><h3>资料 '+m.id+'</h3>'+
      m.text.split("\n").map(t=>'<p>'+html(t)+'</p>').join("")+'</section>').join("")+'</article>';
}
function pageView(attempt,bank,position,materialView) {
  const {section}=attempt;
  const image=pages(bank,section)[position-1];
  if (!image) return "";
  const locations=section==="objective"?bank.optionAreas?.[position-1]||[]:[];
  const blanks=section==="objective" ? bank.choiceBlanks?.[position-1] || [] : [];
  if (section==="essay" && bank.book.essay.length===3 && bank.essay.materials.length===5) return essayText(bank,position);
  if (blanks.length||locations.length) return objectiveText(attempt,bank,position,blanks.length?blanks:locations,materialView);
  return '<figure class="paper-sheet book-sheet"><img src="'+image+'" alt="原版'+
    (section==="essay"?"申论":"行测")+'试卷第 '+position+' 页"></figure>';
}
window.XiangPaper={pages,pageForChoice,pager,pageView};
})();
