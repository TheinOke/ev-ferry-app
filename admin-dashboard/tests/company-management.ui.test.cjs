const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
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
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'ev-companies-ui-'));
  const processHandle=spawn(browserPath,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--window-size=1440,1000','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
  let page;
  try{
    const port=await until(async()=>Number((await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]),'browser debugging port');
    const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    page=await connect(targets.find(target=>target.type==='page').webSocketDebuggerUrl);
    await page.command('Page.navigate',{url:base+'/#/companies'});
    const exists=selector=>until(()=>page.evaluate(s=>Boolean(document.querySelector(s)),selector),selector);
    const text=expected=>until(()=>page.evaluate(t=>Array.from(document.querySelectorAll('h1,h2,h3,p,td,dd')).some(e=>e.textContent.trim()===t),expected),expected);
    async function fill(selector,value){
      await exists(selector);
      await page.evaluate((s,v)=>{
        const input=document.querySelector(s);
        const proto=input instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;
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
    await signIn('+12025550121');
    await click('Add company');
    const code='UI-'+randomUUID().slice(0,8);
    await fill('#company-code',code);await fill('#company-name','UI Test Company');await click('Create company');
    await text(code+' created.');
    await fill('#company-search',code);await click('Search');
    await click('View '+code,true);await text('No current agreement');
    await click('Manage HR users',false,'a');await text('Users & Roles');
    await click('Companies',false,'a');
    await fill('#company-search',code);await click('Search');
    await click('Edit '+code,true);await fill('#company-name','UI Renamed Company');await click('Save changes');
    await text(code+' updated.');await text('UI Renamed Company');
    await click('Retire '+code,true);await click('Retire company');await text(code+' retired.');
    await fill('#company-status','retired');
    await until(()=>page.evaluate(value=>Boolean(document.querySelector('button[aria-label="'+value+'"]')),'View '+code),'retired company view');
    assert.equal(await page.evaluate(value=>Boolean(document.querySelector('button[aria-label="'+value+'"]')),'Edit '+code),false);

    await click('Sign out');await exists('#signin-phone');
    await signIn('+12025550122');await exists('#dashboard-company');
    assert.equal(await page.evaluate(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Add company')),false);
    const assigned=await page.evaluate(()=>document.querySelector('#dashboard-company').innerText);
    assert.ok(assigned.includes('Test HR company'));assert.ok(!assigned.includes('Test other company'));
    console.log('PASS: browser create, view, HR navigation, edit, retirement and HR isolation');
  }finally{
    if(page)page.close();
    processHandle.kill();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
