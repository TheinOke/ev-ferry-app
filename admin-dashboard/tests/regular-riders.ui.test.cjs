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
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),'ev-riders-ui-'));
  const processHandle=spawn(browserPath,['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--window-size=1440,1000','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore',windowsHide:true});
  let page;
  try{
    const port=await until(async()=>Number((await fs.readFile(path.join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]),'browser debugging port');
    const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    page=await connect(targets.find(target=>target.type==='page').webSocketDebuggerUrl);
    await page.command('Page.navigate',{url:base+'/#/customer-service/riders'});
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
    await signIn('+12025550702');
    await text('Browser Regular Rider');
    assert.equal(await page.evaluate(()=>document.body.innerText.includes('Hidden Company Rider')),false);
    await fill('section[aria-label="Regular riders"] label:last-of-type input[type=date]','2000-01-01');
    await text('No riders match the current filters.');
    await click('Clear');await text('Browser Regular Rider');
    await click('View Browser Regular Rider',true,'a');
    await text('Profile');await text('Restriction history');
    await click('Edit name');await fill('.line-form input','Browser Updated Rider');await click('Save name');
    await text('Browser Updated Rider');
    await click('Restrict booking access');await fill('.line-form textarea','Browser restriction');await fill('.line-form select','indefinite');await click('Restrict');
    await text('Booking access restricted.');await text('Browser restriction');
    await click('Lift restriction');await fill('.line-form textarea','Browser review complete');
    await page.evaluate(()=>document.querySelector('.line-form button.primary-button').click());
    await text('Booking access restored.');
    await until(()=>page.evaluate(()=>Array.from(document.querySelectorAll('td')).some(cell=>cell.textContent.includes('Browser review complete')&&cell.textContent.includes('Rider HTTP Support'))),'restriction resolution history');
    await click('Change phone');await fill('.line-form input[type=tel]','+12025550710');await click('Send verification');
    await text('Phone verification requested.');await text('Verification pending');
    await page.evaluate(()=>location.hash='/customer-service/riders');await text('Browser Updated Rider');
    await click('Register rider');await fill('.line-form input[required]:not([type=tel])','Browser Assisted');
    await fill('.line-form input[type=tel]','+12025550711');await click('Send verification');
    await text('Verification pending');await text('Browser Assisted');
    await fill('input[type=search]','Hidden Company');await click('Search');await text('No riders match the current filters.');
    await click('Sign out');await exists('#signin-phone');
    await signIn('+12025550703');await text('Access denied');
    console.log('PASS: rider directory, scoped detail, profile edit, restriction and lift, assisted and phone verification requests, dispatcher denial');
  }finally{
    if(page)page.close();
    processHandle.kill();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
