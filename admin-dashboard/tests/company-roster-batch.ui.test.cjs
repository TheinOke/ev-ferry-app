const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function until(check,label) {
  const deadline=Date.now()+30_000;
  while(Date.now()<deadline){
    try { const value=await check(); if(value)return value; } catch {}
    await pause(100);
  }
  throw new Error('Timed out: '+label);
}

async function connect(url) {
  const socket=new WebSocket(url);
  await new Promise((resolve,reject)=>{
    socket.addEventListener('open',resolve,{once:true});
    socket.addEventListener('error',reject,{once:true});
  });
  let id=0;
  const pending=new Map();
  socket.addEventListener('message',event=>{
    const message=JSON.parse(event.data);
    if(!pending.has(message.id))return;
    const {resolve,reject}=pending.get(message.id);pending.delete(message.id);
    if(message.error)reject(new Error(message.error.message));else resolve(message.result);
  });
  function command(method,params={}){
    return new Promise((resolve,reject)=>{
      const current=++id;pending.set(current,{resolve,reject});
      socket.send(JSON.stringify({id:current,method,params}));
    });
  }
  async function evaluate(fn,...args){
    const expression='('+fn.toString()+')(...'+JSON.stringify(args)+')';
    const result=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(result.exceptionDetails)throw new Error(result.exceptionDetails.text);
    return result.result.value;
  }
  return {command,evaluate,close:()=>socket.close()};
}

(async()=>{
  const base=process.env.EV_FERRY_TEST_UI_URL;
  const browserPath=process.env.EV_FERRY_BROWSER;
  if(!base||!browserPath)throw new Error('Set the isolated UI URL and a Chromium browser executable');
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'ev-roster-batch-ui-'));
  const processHandle=spawn(browserPath,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--window-size=1440,1000','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
  let page;
  try{
    const port=await until(async()=>Number((await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]),'browser debugging port');
    const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    page=await connect(targets.find(target=>target.type==='page').webSocketDebuggerUrl);
    await page.command('Page.navigate',{url:base+'/#/rider-roster?company=34000000-0000-4000-8000-000000000001'});
    const exists=selector=>until(()=>page.evaluate(s=>Boolean(document.querySelector(s)),selector),selector);
    const text=expected=>until(()=>page.evaluate(t=>Array.from(document.querySelectorAll('h1,h2,h3,p,td,dd')).some(e=>e.textContent.trim()===t),expected),expected);
    async function fill(selector,value){
      await exists(selector);
      await page.evaluate((s,v)=>{
        const input=document.querySelector(s);
        const proto=input instanceof HTMLSelectElement?HTMLSelectElement.prototype:input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto,'value').set.call(input,v);
        input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));
      },selector,value);
    }
    async function click(label,byAria=false,tag='button'){
      await until(()=>page.evaluate((value,aria,elementTag)=>{
        const element=Array.from(document.querySelectorAll(elementTag)).find(item=>
          (aria?item.getAttribute('aria-label'):item.textContent.trim())===value&&!item.disabled);
        if(!element)return false;element.click();return true;
      },label,byAria,tag),label);
    }
    async function signIn(phone){
      await fill('#signin-phone',phone);await click('Request code');await exists('#signin-otp');
      const code=await page.evaluate(()=>document.querySelector('.form-notice strong').textContent.trim());
      await fill('#signin-otp',code);await click('Verify and sign in');await text('EV Ferry Admin Dashboard');
    }
    await signIn('+12025550622');await text('Rider Roster');
    await click('Register employee');await exists('.roster-end-date-check input');
    const checkbox=await page.evaluate(()=>{
      const label=document.querySelector('.roster-end-date-check'),input=label.querySelector('input'),span=label.querySelector('span');
      const size=input.getBoundingClientRect(),text=span.getBoundingClientRect(),style=getComputedStyle(label);
      return {width:size.width,height:size.height,gap:text.left-size.right,display:style.display,checked:input.checked};
    });
    assert.ok(checkbox.width>=14&&checkbox.width<=20&&checkbox.height>=14&&checkbox.height<=20,JSON.stringify(checkbox));
    assert.ok(checkbox.display==='flex'&&checkbox.gap>=4&&checkbox.gap<=12&&checkbox.checked,JSON.stringify(checkbox));
    await click('Cancel');await click('Import Excel');await text('Batch register employees');
    const template=await page.evaluate(async()=>({status:(await fetch('/roster-import-template.xlsx')).status}));assert.equal(template.status,200);
    await exists('#roster-workbook');
    const {root}=await page.command('DOM.getDocument');
    const {nodeId}=await page.command('DOM.querySelector',{nodeId:root.nodeId,selector:'#roster-workbook'});
    await page.command('DOM.setFileInputFiles',{nodeId,files:[path.resolve(__dirname,'fixtures/company-roster-batch.xlsx')]});
    await text('Excel Browser One');await text('Excel Browser Two');await text('Excel Invalid');
    await text('+959123456742');
    await click('Import 2 employees');
    await text('2 registered or already present. 0 rejected by the server. Successful employees now appear in the company roster.');
    await click('Close');await text('Excel Browser One');await text('Excel Browser Two');
    assert.equal(await page.evaluate(()=>Array.from(document.querySelectorAll('section[aria-label="Company rider roster"] tbody td')).some(c=>c.textContent==='Excel Invalid')),false);
    console.log('PASS: aligned checkbox, real Excel upload, Myanmar phone normalization, preview validation and batch registration');
  }finally{
    if(page)page.close();
    processHandle.kill();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
