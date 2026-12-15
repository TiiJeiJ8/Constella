const assert = require('node:assert/strict')
const { until, sleep } = require('./common.cjs')

// Only trusted CDP input mutates the UI. Runtime reads resolve current visible DOM.
function input(c) {
  const note = action => c.actions?.push(action)
  const codes = { Enter:13, Escape:27, Tab:9, Backspace:8, Delete:46, Home:36, End:35, ArrowLeft:37, ArrowUp:38, ArrowRight:39, ArrowDown:40, F10:121, ' ':32 }
  const event = (key, modifiers=0) => ({ key, code:key===' '?'Space':key.length===1?'Key'+key.toUpperCase():key, modifiers, windowsVirtualKeyCode:codes[key]||(key.length===1?key.toUpperCase().charCodeAt(0):0) })
  const key = async (key, modifiers=0) => { note({action:'trusted-key',key,modifiers}); await c.call('Page.bringToFront'); const p=event(key,modifiers); await c.call('Input.dispatchKeyEvent',{type:'keyDown',...p}); await c.call('Input.dispatchKeyEvent',{type:'keyUp',...p}) }
  const hold = async (key, down, modifiers=0) => { note({action:down?'key-down':'key-up',key,modifiers}); await c.call('Input.dispatchKeyEvent',{type:down?'keyDown':'keyUp',...event(key,modifiers)}) }
  const pointer = async (x,y,modifiers=0,button='left',count=1) => { note({action:'trusted-pointer',x,y,modifiers,button,count}); await c.call('Page.bringToFront'); await c.move(x,y); await c.call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button,clickCount:count,modifiers}); await c.call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button,clickCount:count,modifiers}) }
  const drag = async (x,y,dx,dy,{modifiers=0,button='left',holdMs=0}={}) => { note({action:'trusted-drag',x,y,dx,dy,modifiers,button,holdMs}); await c.call('Page.bringToFront'); await c.move(x,y); await c.call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button,clickCount:1,modifiers}); if(holdMs)await sleep(holdMs); for(let i=1;i<=16;i++){await c.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:x+dx*i/16,y:y+dy*i/16,button,buttons:button==='left'?1:2,modifiers});await sleep(20)} await c.call('Input.dispatchMouseEvent',{type:'mouseReleased',x:x+dx,y:y+dy,button,clickCount:1,modifiers}) }
  const visible = (selector,hit=false) => c.eval(`(()=>{for(const e of document.querySelectorAll(${JSON.stringify(selector)})){const r=e.getBoundingClientRect();if(!r.width||!r.height||r.bottom<=0||r.right<=0||r.top>=innerHeight||r.left>=innerWidth)continue;let ok=true;for(let a=e;a;a=a.parentElement){const s=getComputedStyle(a);if(s.display==='none'||s.visibility==='hidden'||Number(s.opacity)===0){ok=false;break}}if(!ok)continue;const x=r.x+r.width/2,y=r.y+r.height/2;if(${hit}&&!e.contains(document.elementFromPoint(x,y)))continue;const parts=[];for(let a=e;a&&a!==document.body;a=a.parentElement)parts.unshift(a.tagName.toLowerCase()+':nth-child('+([...a.parentElement.children].indexOf(a)+1)+')');return {selector:'body > '+parts.join(' > '),x,y,left:r.x,top:r.y,width:r.width,height:r.height}}return null})()`)
  const click = async selector => { const p=await until(()=>visible(selector,true),'visible hit '+selector,6000); await pointer(p.x,p.y); return p }
  const double = async selector => { const p=await until(()=>visible(selector,true),'visible double-click '+selector,6000); await pointer(p.x,p.y); await sleep(75); await pointer(p.x,p.y,0,'left',2) }
  const paragraph = async selector => { const p=await until(()=>visible(selector),'paragraph '+selector,6000); const x=p.left+Math.min(12,p.width/2),y=p.y; const hit=await c.eval(`document.querySelector(${JSON.stringify(p.selector)}).contains(document.elementFromPoint(${x},${y}))`);assert(hit,'Paragraph point covered');await pointer(x,y) }
  return { key,hold,pointer,drag,visible,click,double,paragraph,note }
}
module.exports = { input }
