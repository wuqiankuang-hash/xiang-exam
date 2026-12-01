(() => {
"use strict";
function book(bank, section, page) {
  const all=bank.book?.[section]||[];
  return { total:all.length, image:all[Math.min(Math.max(page,1),all.length)-1] };
}
function bookView(bank, section, position) {
  const {total,image}=book(bank,section,position);
  if(!image) return "";
  const header='<div class="book-pager"><button class="button secondary" data-book-page="'+(position-1)+'" '+
    (position<=1?"disabled":"")+'>上一页</button><span>题本 '+position+' / '+total+' 页</span>'+
    '<button class="button secondary" data-book-page="'+(position+1)+'" '+(position>=total?"disabled":"")+'>下一页</button></div>';
  return header+'<figure class="paper-sheet book-sheet"><img src="'+image+'" alt="原版'+
    (section==="essay"?"申论":"行测")+'题本第 '+position+' 页"></figure>'+header;
}
function card(attempt,bank) {
  const questions=bank.questions;
  const groups=Array.from({length:4},(_,i)=>questions.slice(i*30,(i+1)*30));
  return '<section class="paper-sheet exam-answer-sheet"><header class="sheet-title"><h2>行政职业能力测验答题卡</h2>'+
    '<p>用笔点涂选项，每题限选一项。</p></header><div class="omr-grid">'+groups.map((group,i) => {
      if (!group.length) return "";
      return '<div class="omr-column" aria-label="第 '+group[0].id+' 至 '+group.at(-1).id+' 题">'+
        group.map(q=>'<div class="omr-line" role="group" aria-label="第 '+q.id+' 题"><span class="omr-index">'+q.id+
          '</span>'+Array.from("ABCD",letter=>{
            const selected=attempt.answers[q.id]===letter;
            return '<button type="button" class="bubble '+(selected?"bubble-filled":"")+
              '" aria-pressed="'+selected+'" aria-label="第 '+q.id+' 题 '+letter+
              '" data-card-id="'+q.id+'" data-letter="'+letter+'">'+letter+'</button>';
          }).join("")+'</div>').join("")+'</div>';
    }).join("")+'</div></section>';
}
window.XiangPaper={book,bookView,card};
})();