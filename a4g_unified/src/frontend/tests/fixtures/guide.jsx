import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import Guide from '../../src/components/GuideOverlay';
import Kes from '../../src/components/KesConfirmation';
function App(){
  const [mode,setMode] = useState('welcome');
  const [kes,setKes] = useState(false);
  window.fixture = {setMode, openKes:()=>{setMode('kes');setKes(true)}};
  const target = mode==='kes' ? '.kes-confirmation footer .primary' :
    mode==='missing' ? '#absent' : '[data-anchor]';
  return <>
    <main>
      <button hidden data-anchor>隐藏控件</button>
      <div id="scroll" style={{position:'absolute',left:20,top:100,width:180,height:180,overflow:'auto'}}>
        <div style={{height:400,paddingTop:84,boxSizing:'border-box'}}>
          <button data-anchor aria-describedby="original" onClick={()=>window.targetHits++}>实际目标</button>
        </div>
      </div>
    </main>
    {kes && <Kes proposal={{text:'计算空间聚合',target:'space',axis:null,op:null,threshold:null,issue:null}}
      onCancel={()=>{window.cancelled++;setKes(false);setMode('main')}}
      onConfirm={()=>{window.confirmed++;setKes(false);setMode('main')}}/>}
    {mode!=='off' && <Guide modal={mode==='welcome'} target={target} step="步骤"
      title={mode==='welcome'?'欢迎使用':'点击目标'} body="按提示操作。"
      actions={mode==='welcome'?<button onClick={()=>setMode('main')}>开始引导</button>:undefined}
      onExit={()=>setMode('off')}/>}
  </>;
}
window.targetHits=0;window.cancelled=0;window.confirmed=0;
createRoot(document.getElementById('root')).render(<App/>);
