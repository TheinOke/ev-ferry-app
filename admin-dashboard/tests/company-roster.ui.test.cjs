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
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'ev-roster-ui-'));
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
    const companyA='34000000-0000-4000-8000-000000000001';
    await signIn('+12025550622');await text('Rider Roster');
    await exists('section[aria-label="Company rider roster"]');
    await click('Register employee');
    await fill('.line-form input[required]:not([type=tel]):not([type=date])','Browser Employee');
    await fill('.line-form input[type=tel]','+12025550630');await click('Register');
    await text('Employee registered. Awaiting rider verification.');await text('Browser Employee');
    await click('View Browser Employee',true,'a');await text('Enrollment history');
    await click('Edit employee');await fill('.line-form input[required]:not([type=date])','Browser Updated Employee');await click('Save employee');
    await text('Employee updated.');await text('Browser Updated Employee');
    await click('Correct registered phone');await fill('.line-form input[type=tel]','+12025550631');await fill('.line-form textarea','Correct typo');await click('Correct phone');
    await text('Registration phone corrected.');await text('+12025550631');
    await page.evaluate(async()=>{
      const issue=await fetch('/api/auth/rider-registration',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fullName:'Rider account',phone:'+12025550631'})});
      const data=await issue.json();if(!issue.ok)throw Error(JSON.stringify(data));
      const verification=await fetch('/api/auth/rider-registration/'+data.id+'/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({otp:data.otp})});
      if(!verification.ok)throw Error(await verification.text());
    });
    await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));});
    await until(()=>page.evaluate(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Request verified change')),'linked employee');
    await click('Request verified change');await fill('.line-form input[type=tel]','+12025550632');await click('Send verification');
    await text('Phone verification requested.');await text('Verification pending');
    await click('End enrollment');await fill('.line-form select','immediate');await fill('.line-form textarea','Employment ended');await click('Preview affected services');
    await text('0 ferry assignments will be shortened or cancelled.');await click('Confirm end');await text('Enrollment end saved.');
    await page.evaluate(id=>{location.hash='/rider-roster?company='+id},companyA);await text('Browser Updated Employee');
    await fill('input[type=search]','Browser Updated');await click('Search');await text('Browser Updated Employee');
    await page.evaluate(()=>{location.hash='/rider-roster?company=34000000-0000-4000-8000-000000000002'});await text('Access denied');
    await click('Sign out');await exists('#signin-phone');
    await signIn('+12025550621');await text('Rider Roster');
    await page.evaluate(()=>{location.hash='/rider-roster?company=34000000-0000-4000-8000-000000000003'});
    await text('Retired company · historical roster');
    assert.equal(await page.evaluate(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Register employee')),false);
    console.log('PASS: HR roster registration, edit, pending phone, verified linkage, phone request, end preview, company denial and root history');
  }finally{
    if(page)page.close();
    processHandle.kill();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
