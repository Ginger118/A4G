import {useEffect,useRef,useState} from 'react';
import TerrainSection from './TerrainSection';
import './product-landing.css';

function LandingMark(){
 const mark=useRef<HTMLSpanElement>(null);
 useEffect(()=>{
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let animations:Animation[]=[];
  function play(){
   animations.forEach(animation=>animation.cancel());
   animations=[];
   if(motion.matches || !mark.current) return;
   const cycle=6000;
   Array.from(mark.current.children).forEach((bar,index)=>{
    const enter=140+index*130, exit=4150+(2-index)*125;
    const at=(ms:number,translate:string,opacity:number,easing='ease-out')=>({
     offset:ms/cycle,translate,opacity,easing
    });
    animations.push(bar.animate([
     at(0,'-27px -26px',0),
     at(enter,'-27px -26px',0,'cubic-bezier(.15,.68,.24,1)'),
     at(enter+255,'2px 3px',1),
     at(enter+380,'0 -1px',1),
     at(enter+465,'0 0',1),
     at(exit,'0 0',1,'ease-in'),
     at(exit+230,'-29px 24px',0),
     at(cycle,'-29px 24px',0)
    ],{duration:cycle,iterations:Infinity}));
   });
  }
  play();
  motion.addEventListener('change',play);
  return ()=>{motion.removeEventListener('change',play);animations.forEach(animation=>animation.cancel());};
 },[]);
 return <span ref={mark} className="brand-mark" aria-hidden="true"><span/><span/><span/></span>;
}

const cases=[
 {name:'分析线路负荷',detail:'用同一断面的有功功率和给定限值，找到需要复核的线路。'},
 {name:'追溯指标来源',detail:'从指标回到实体字段，沿输入、输出和接口映射核对计算依据。'},
 {name:'查阅项目资料',detail:'向本地知识库提问，依据检索到的片段返回原文核对。'},
];
const caseDetails=[
 {slug:'line-loading',steps:[['设定目标','在聊天中输入“用 KES 让 BOS 空间聚合的平均限值比达到 60%”，发送后核对范围和百分比。'],['取得观测','确认后，在三维图内跟随取数。每个返回字段进入已知集合 K，可以暂停查看对应的调用。'],['核对判定','打开本次的“记录与产物”，比较实算值和目标，展开查看初始数据与每次返回。']]},
 {slug:'field-tracing',steps:[['找到实体','进入 BOS 数据库的数据模型，切换“实体 → 分层”，在实体下展开固定参数或动态观测。'],['核对接口','在接口模型按业务查找动作，查看入参、出参以及已经建立的字段对应关系。'],['回到指标','在三维状态空间点选指标，沿上游连接检查来源。可将字段和接口与刚才的目录对照。']]},
 {slug:'knowledge',steps:[['导入资料','在知识库中选取本地文档，查看每份文件的导入结果。'],['提出问题','回到对话页，选择“资料问答”，就已导入的材料提出具体问题。'],['核对原文','在知识库检索术语并查看命中片段。定位原文核对数字、单位和上下文。']]},
];
const sections=[
 {id:'overview',label:'概览'},
 {id:'cases',label:'应用场景'},
 {id:'capabilities',label:'产品细节'},
];
const features=[
 ['BOS 数据库','用实体目录或分层目录查找模型字段。接口目录可查入参、出参和已建立的字段映射。'],
 ['三维状态空间','沿六层系统图查看数据流向。选择节点可查看来源、下游指标和相关字段，演示可暂停或逐步推进。'],
 ['本地知识库','批量导入支持的文档，检索已入库内容。其他文件可作为原件保存，再从资产库下载。'],
 ['记录与产物','同一任务里保留执行步骤、计算结果和已生成的图表或报告，便于复查与交接。'],
];

function CasePreview({active}:{active:number}){
 if(active===1)return <div className="survey-example"><header><span>字段溯源</span><strong>限值比的两个输入</strong></header>
  <div className="survey-contract">
   <div><small>断面状态</small><b>有功功率</b><code>active_power_mw</code></div>
   <div><small>固定参数</small><b>给定限值</b><code>limit_mw</code></div>
  </div><div className="survey-equation"><span>计算结果</span><strong>|有功功率| ÷ 给定限值 × 100%</strong></div>
  <footer>本机计算适配器 · 输入单位 MW</footer></div>;
 if(active===2)return <div className="survey-example"><header><span>资料问答</span><strong>从答案回到原文</strong></header>
  <div className="survey-document"><strong>如何判断线路是否超限？</strong><p>先核对功率与限值的单位，再比较有功功率的绝对值与对应限值。</p></div>
  <div className="survey-source"><span aria-hidden="true">▤</span><div><b>线路检查说明.md</b><small>示例片段 · 判定条件</small></div></div>
  <footer>知识库检索流程示意</footer></div>;
 const samples=[['L01',82],['L02',95],['L05',110]] as const;
 return <div className="survey-example"><header><span>断面分析</span><strong>线路有功限值比</strong></header>
  <div className="survey-chart" role="img" aria-label="合成示例。线路 L01 为 82%，L02 为 95%，L05 为 110% 超过限值">
   <div className="survey-chart-scale"><i/> <div><span>0%</span><span>100% 限值</span></div></div>
   {samples.map(([name,value])=><div className="survey-chart-row" key={name}><b>{name}</b><div><i style={{width:(value/120*100)+'%'}} data-over={value>100}/></div><strong>{value}%</strong></div>)}
  </div><footer>合成断面示例 · 以各线路的给定限值为基准</footer></div>;
}

type LandingProps={theme?:'dark'|'light';toggleTheme?:()=>void;onStart:()=>void};

export default function ProductLanding({theme='dark',toggleTheme,onStart}:LandingProps){
 const detailIndex=caseDetails.findIndex(item=>item.slug===new URLSearchParams(location.search).get('detail'));
 const detailView=detailIndex>=0;
 const overviewHref=(sectionId:string)=>(detailView?'?view=product':'')+'#'+sectionId;
 const [activeCase,setActiveCase]=useState(0);
 const [section,setSection]=useState('overview');
 const page=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const root=page.current;
  if(!root||!('IntersectionObserver' in window))return;
  const stages=Array.from(root.querySelectorAll<HTMLElement>('[data-stage]'));
  const reveal=new IntersectionObserver(entries=>{entries.forEach(e=>{
   if(e.isIntersecting){e.target.classList.add('survey-in');reveal.unobserve(e.target)}
  })},{threshold:.04});
  stages.forEach(el=>reveal.observe(el));
  const watch=new IntersectionObserver(entries=>{entries.forEach(e=>{
   if(e.isIntersecting)setSection((e.target as HTMLElement).dataset.nav||'overview');
  })},{rootMargin:'-12% 0px -50% 0px',threshold:0});
  root.querySelectorAll('[data-nav]').forEach(el=>watch.observe(el));
  return ()=>{reveal.disconnect();watch.disconnect()};
 },[]);
 return <div className="survey-landing" data-palette={theme} ref={page}>
  <a className="survey-skip" href={overviewHref('overview')}>跳到产品概览</a>
  <header className="survey-nav"><div className="survey-width">
   <a className="survey-wordmark" href={overviewHref('overview')} aria-label="序流 A4G 首页"><LandingMark/><strong>序流</strong><small>A4G</small></a>
   <nav aria-label="产品页导航">{sections.map(item=><a href={overviewHref(item.id)} key={item.id} aria-current={(detailView?'cases':section)===item.id?'location':undefined}>{item.label}</a>)}</nav>
   <div className="survey-nav-actions">{toggleTheme&&<button type="button" className="survey-theme" onClick={toggleTheme} aria-label={'切换至'+(theme==='dark'?'瓷石蓝':'地形黄')+'主题'}><i aria-hidden="true"/><span>{theme==='dark'?'地形黄':'瓷石蓝'}</span></button>}
    <button type="button" onClick={onStart} className="survey-nav-start">开始使用 <span aria-hidden="true">↗</span></button></div>
  </div></header>
  <main>
   {detailView?<article className="survey-case-detail survey-width">
    <p className="survey-kicker"><i aria-hidden="true"/>应用场景</p><h1>{cases[detailIndex].name}</h1>
    <p className="survey-intro">{cases[detailIndex].detail}</p>
    <div className="survey-detail-grid"><div className="survey-detail-preview"><CasePreview active={detailIndex}/></div>
     <ol className="survey-detail-steps">{caseDetails[detailIndex].steps.map(([title,body])=><li key={title}><div><strong>{title}</strong>{body}</div></li>)}</ol></div>
    <div className="survey-hero-actions"><button className="survey-primary" onClick={onStart}>进入工作台 <span aria-hidden="true">↗</span></button><a href={overviewHref('cases')}>返回应用场景</a></div>
   </article>:<><section id="overview" data-nav="overview" className="survey-hero survey-width">
    <div className="survey-hero-copy"><p className="survey-kicker"><i aria-hidden="true"/>BOS 电力业务工作台</p>
     <h1>电力业务的<br/><em>三维状态空间</em></h1>
     <p className="survey-intro">用一句话提出目标，在一张系统图里看清还缺哪些数据、下一步要调用哪个接口，以及最终指标从哪里来。</p>
     <div className="survey-hero-actions"><button className="survey-primary" type="button" onClick={onStart}>进入工作台 <span aria-hidden="true">↗</span></button><a href="#cases">浏览应用场景 <span aria-hidden="true">↓</span></a></div>
    </div>
    <TerrainSection theme={theme}/>
   </section>
   <section id="cases" data-nav="cases" className="survey-cases">
    <div className="survey-width survey-section-inner" data-stage>
     <div className="survey-section-copy"><p className="survey-kicker"><i aria-hidden="true"/>应用场景</p><h2>从一个具体的<br/>业务问题开始。</h2>
      <div className="survey-case-options" role="group" aria-label="选择应用场景">{cases.map((c,i)=><button type="button" key={c.name} aria-pressed={i===activeCase} onClick={()=>setActiveCase(i)}>
       <span>{c.name}<b aria-hidden="true">{i===activeCase?'↗':'＋'}</b></span>{i===activeCase&&<small>{c.detail}</small>}
      </button>)}</div>
     </div>
     <div className="survey-preview" aria-live="polite" aria-atomic="true"><CasePreview key={activeCase} active={activeCase}/><a className="survey-case-link" href={'?view=product&detail='+caseDetails[activeCase].slug}>查看场景详情 <span aria-hidden="true">↗</span></a></div>
    </div>
   </section>
   <section id="capabilities" data-nav="capabilities" className="survey-width survey-capabilities survey-section-inner" data-stage>
    <div className="survey-section-copy"><p className="survey-kicker"><i aria-hidden="true"/>产品细节</p><h2>工作台里<br/>有哪些工具？</h2></div>
    <div className="survey-features">{features.map(([name,description],i)=><details key={name} open={i===0}>
     <summary>{name}<span aria-hidden="true"/></summary><p>{description}</p>
    </details>)}</div>
   </section>
   </>}
  </main>
  <footer className="survey-footer"><div className="survey-width"><strong>序流 <small>A4G</small></strong><button onClick={onStart}>开始使用 <span aria-hidden="true">↗</span></button><a href={overviewHref('overview')}>返回顶部 ↑</a></div></footer>
 </div>;
}
