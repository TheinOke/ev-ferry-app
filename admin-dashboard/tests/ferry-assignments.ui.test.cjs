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
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'ev-assignment-ui-'));
  const processHandle=spawn(browserPath,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--window-size=1440,1000','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
  let page;
  try{
    const port=await until(async()=>Number((await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]),'browser debugging port');
    const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    page=await connect(targets.find(target=>target.type==='page').webSocketDebuggerUrl);
    await page.command('Page.navigate',{url:base+'/#/assignments?company=38000000-0000-4000-8000-000000000011'});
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
    async function selectOption(index,option=1){
      const selector='.line-form-fields label:nth-of-type('+index+') select';
      await exists(selector);
      const value=await until(()=>page.evaluate((s,n)=>document.querySelector(s)?.options[n]?.value,selector,option),'service selection');
      await fill(selector,value);
    }
    await signIn('+12025550522');await text('Ferry Assignments');await exists('a[aria-label="Assign morning for Browser Assignment Employee"]');
    await click('Assign morning for Browser Assignment Employee',true,'a');await text('Assign morning ferry');
    await selectOption(1);await selectOption(2);await selectOption(4);await selectOption(5);
    await text('Compatible versions: 1');await click('Assign');await text('Ferry assignment created.');
    await text('Morning service');await click('Replace morning');await text('Replace morning ferry');
    const tomorrow=new Date(Date.parse(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Yangon',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())+'T00:00:00Z')+86400000).toISOString().slice(0,10);
    await fill('.line-form-fields input[type=date]',tomorrow);await selectOption(5,2);await fill('.line-form textarea','Browser relocation');
    await click('Preview replacement');await text('No historical ride or other scheduled period found.');await click('Confirm replacement');await text('Ferry assignment replaced.');
    await click('Assign evening');await text('Assign evening ferry');await selectOption(1);await selectOption(2);await selectOption(4);await selectOption(5);await click('Assign');await text('Ferry assignment created.');
    await click('End evening');await text('End assignment');await fill('.line-form select','immediate');await fill('.line-form textarea','No evening commute');await click('Preview end');await text('No historical ride conflict.');await click('Confirm end');await text('Assignment end saved.');
    await click('History');await text('Morning · Test Line changes');
    await page.evaluate(()=>{location.hash='/assignments?company=38000000-0000-4000-8000-000000000012'});await text('Access denied');
    console.log('PASS: assignment directory, ordered stop selection, replacement, end, history and company access');
  }finally{
    if(page)page.close();
    processHandle.kill();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
