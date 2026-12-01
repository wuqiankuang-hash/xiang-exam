(() => {
"use strict";
function pages(bank, section) {
  return bank.book?.[section]||[];
}
function pager(position,total) {
  return '<div class="book-pager"><button class="button secondary" data-book-page="'+(position-1)+'" '+
    (position<=1?"disabled":"")+'>上一页</button><span>试卷 '+position+' / '+total+' 页</span>'+
    '<button class="button secondary" data-book-page="'+(position+1)+'" '+(position>=total?"disabled":"")+'>下一页</button></div>';
}
function pageView(attempt,bank,position) {
  const {section}=attempt;
  const image=pages(bank,section)[position-1];
  if (!image) return "";
  const locations=section==="objective"?bank.optionAreas?.[position-1]||[]:[];
  const controls=locations.map(([id,letter,x,y,w,h])=>{
    const selected=attempt.answers[id]===letter;
    const geometry="left:"+Number(x)+"%;top:"+Number(y)+"%;width:"+Number(w)+"%;height:"+Number(h)+"%";
    return '<button type="button" class="inline-answer '+(selected?"chosen":"")+'" style="'+geometry+
      '" aria-label="第 '+id+' 题 '+letter+'" aria-pressed="'+selected+'" data-inline-id="'+id+'" data-letter="'+letter+'"></button>';
  }).join("");
  return '<figure class="paper-sheet book-sheet"><img src="'+image+'" alt="原版'+
    (section==="essay"?"申论":"行测")+'试卷第 '+position+' 页">'+controls+'</figure>';
}
window.XiangPaper={pages,pager,pageView};
})();