(() => {
"use strict";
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
function pageView(attempt,bank,position) {
  const {section}=attempt;
  const image=pages(bank,section)[position-1];
  if (!image) return "";
  const locations=section==="objective"?bank.optionAreas?.[position-1]||[]:[];
  const blanks=section==="objective" ? bank.choiceBlanks?.[position-1] || [] : [];
  const dropdowns=blanks.map(([id,x,y,w,h])=>{
    const geometry="left:"+x+"%;top:"+y+"%;width:"+w+"%;height:"+h+"%";
    const current=attempt.answers[id] || "";
    return '<label class="choice-blank '+(current?"answered":"")+'" style="'+geometry+'">'+
      '<span aria-hidden="true">（</span><select aria-label="第 '+id+' 题选项" data-blank-id="'+id+'">'+
      '<option value=""> </option>'+Array.from("ABCD",letter=>'<option value="'+letter+'"'+
        (current===letter?" selected":"")+'>'+letter+'</option>').join("")+
      '</select><span aria-hidden="true">）</span></label>';
  }).join("");
  const controls=locations.map(([id,letter,x,y,w,h])=>{
    const selected=attempt.answers[id]===letter;
    const geometry="left:"+Number(x)+"%;top:"+Number(y)+"%;width:"+Number(w)+"%;height:"+Number(h)+"%";
    return '<button type="button" class="inline-answer '+(selected?"chosen":"")+'" style="'+geometry+
      '" aria-label="第 '+id+' 题 '+letter+'" aria-pressed="'+selected+'" data-inline-id="'+id+'" data-letter="'+letter+'"></button>';
  }).join("");
  return '<figure class="paper-sheet book-sheet"><img src="'+image+'" alt="原版'+
    (section==="essay"?"申论":"行测")+'试卷第 '+position+' 页">'+controls+dropdowns+'</figure>';
}
window.XiangPaper={pages,pageForChoice,pager,pageView};
})();
