(() => {
"use strict";

const escape=text=>text.replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[char]);
const methods=[
  {title:"数量关系",method:[
    ["最值、整数与选项代入","先用奇偶、整除、余数或上下界排除。求最大值从最大的剩余选项验起，求最小值反过来。第一个通过全部条件的选项即可停算。"],
    ["工程与合作","把总工程量设成各单独工期的最小公倍数。单做分别要 12 天、18 天，就设总量为 36，效率是 3 和 2。一起做只需算 36÷5。"],
    ["同路程行程","若几段路程相同，可设每段为各速度的公倍数，再用总路程除总时间。等路程下的平均速度不能直接取两个速度的算术平均。"],
    ["至少一个与恰好一个","问至少一个，优先看是否用 1 − 一个也没有更短。问恰好一个，要分清哪一个发生，再把互斥情况相加。"]
  ]},
  {title:"资料分析",method:[
    ["先核口径，再估算","圈年份、范围、单位和分母。相邻累计值相减可得当月值，前提是同一口径。本期、基期和累计值别混用。"],
    ["选项代乘与分数比较","判断 37÷150 是否超过 25%，算 150×25%＝37.5 即可，37 更小。分母为正时都可这样反乘。问最接近哪个选项，就用相邻选项的中点作临界值。"],
    ["基期量与增长量","已知现期量和增长率 r，基期量＝现期量 ÷（1＋r），增长量＝现期量 − 基期量。现期量 110、增长 10%，就有基期量 100、增长量 10。"],
    ["两期比重与合并增长率","部分增速大于整体增速，比重上升。比重从 20% 到 23% 是上升 3 个百分点。合并同比增速以各部分的基期量为权重，不能直接把增速平均。"]
  ]}
];

function view(paperId) {
  const index=window.XiangQuickMathIndex?.[paperId]||[];
  const groups=methods.map(({title,method},i)=>{
    const rows=index.filter(([number])=>i===0?number<100:number>=100);
    const links=rows.length?'<details class="quick-math-index"><summary>'+title+'逐题速解（'+rows.length+' 题）</summary><ul>'+
      rows.map(([number,page,hint])=>'<li><button type="button" class="button secondary" data-book-page="'+page+'" aria-label="打开第 '+
        number+' 题解析">第 '+number+' 题</button><span>'+escape(hint)+'</span></li>').join('')+'</ul></details>':"";
    return '<section><h3>'+title+'</h3><dl>'+method.map(([name,instruction])=>'<div><dt>'+name+'</dt><dd>'+instruction+'</dd></div>').join('')+'</dl>'+links+'</section>';
  }).join('');
  return '<details class="quick-math" data-quick-math><summary>计算题速做技巧</summary><div class="quick-math-content">'+
    '<p>练习时先给自己约 45 秒找突破口。仍找不到有效列式就先跳过，第二轮再做。</p>'+groups+'</div></details>';
}

window.XiangQuickMath={view};
})();
