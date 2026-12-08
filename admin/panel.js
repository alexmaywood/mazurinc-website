// Supply the existing project's public configuration at deployment.
import { projectURL, publishableKey } from './deployment.js';
const el = id => document.getElementById(id);
const form = el('editor'), list = el('campaigns');
let token = '', campaigns = [], upgraded = false, skipReports = false;
const testReports=[];
let stopTest=()=>{};
function signOut() {
  el('passwordEditor').reset(); el('passwordEditor').hidden=true;
  clearReport(); clearPreviewImages(); el('savedMedia').textContent=''; el('usageStatus').textContent='';
  stopTest(); testReports.length=0; token = ''; campaigns = []; list.replaceChildren(); form.reset();
  el('previewTitle').textContent = ''; el('previewText').textContent = '';
  el('panel').hidden = true; el('login').hidden = false;
}
async function api(path, method='GET', data) {
  const response = await fetch(new URL(path, projectURL), {method, cache:'no-store', credentials:'omit',
    headers:{apikey:publishableKey, ...(token ? {Authorization:'Bearer '+token} : {}),
      'Content-Type':'application/json'}, body:data===undefined ? undefined : JSON.stringify(data)});
  if (!response.ok) {
    if (response.status===401) signOut();
    throw Object.assign(Error('Request failed ('+response.status+'). Check your sign-in and try again.'),{status:response.status});
  }
  const raw=await response.text(); return raw ? JSON.parse(raw) : null;
}
function preview() {
  stopTest();
  const placement=form.elements.placement.value, size=form.elements.size.selectedIndex;
  const heights=placement==='side'?[56,72,96]:['card','popup'].includes(placement)?[88,132,176]:[56,88,120];
  const article=document.querySelector('.preview'), h=heights[size]||88;
  article.style.setProperty('--ah',h+'px'); article.style.setProperty('--aw',placement==='side'?h+'px':'100%');
  article.dataset.placement=placement;
  el('previewTitle').textContent=form.elements.title.value;
  el('previewText').textContent=form.elements.body.value;
}
function select() {
  form.reset();
  const row=campaigns.find(c=>c.id===list.value);
  if(row) for(const field of form.elements) {
    if(!field.name) continue;
    if(field.type==='checkbox') field.checked=Boolean(row[field.name]);
    else if(field.type==='datetime-local') {
      const d=new Date(row[field.name]); field.value=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
    } else field.value=row[field.name]??'';
  }
  if(row?.large_art)form.elements.size.value='large';
  el('savedMedia').textContent=row ? [row.image_id && 'Campaign media: '+row.image_id+(row.image_id[14]==='8'?'.mp4 + poster':'.png'),row.logo_id && 'Logo: '+row.logo_id+'.png',row.video_url].filter(Boolean).join(' · ') : '';
  el('archive').disabled=!row || !upgraded; el('archive').textContent=row?.archived?'Restore as draft':'Archive campaign';
  el('remove').disabled=!row; preview(); previewImages(row); externalPreview();
}
async function reload(id='') {
  campaigns=await api('/rest/v1/ad_campaigns?removed=eq.false&order=starts_at.desc');
  list.replaceChildren(new Option('New campaign',''),...campaigns.map(c=>new Option(c.advertiser+' — '+c.title+' · '+(c.archived?'Archived':c.test_only?'Test':!c.active?'Paused':Date.parse(c.ends_at)<=Date.now()?'Expired':Date.parse(c.starts_at)>Date.now()?'Scheduled':'Active'),c.id)));
  list.value=id; select();
}
function handle(node,event,fn) {
  node.addEventListener(event,async e=>{
    e.preventDefault(); el('message').textContent='';
    try {await fn()} catch(err){el('message').textContent=err.message}
  });
}
const pendingKey = 'truckstopbeer.advertising.pkce';
async function enterPanel(auth, passwordRecovery = false) {
  token = auth.access_token;
  try {
    if (!token || await api('/rest/v1/rpc/is_ad_owner','POST',{}) !== true) {
      throw Error('Owner access is required.');
    }
    if (passwordRecovery) {
      el('login').hidden=true;
      el('panel').hidden=true;
      el('passwordEditor').hidden=false;
      el('newPassword').focus();
      return;
    }
    const [settings] = await api('/rest/v1/ad_settings?select=enabled,popups_enabled');
    el('enabled').checked = settings.enabled;
    el('popups').checked = settings.popups_enabled;
    // Detect the additive columns with an authorized, zero-row read.
    try { await api('/rest/v1/ad_campaigns?select=large_art&limit=0'); upgraded=true }
    catch(error){ if(error.status!==400 && error.status!==404)throw error; upgraded=false }
    skipReports = upgraded;
    for(const field of [form.elements.video_url,form.elements.test_only,el('archive'),el('usage')]) field.disabled=!upgraded;
    form.elements.size.querySelector('option[value="large"],option:last-child').disabled=!upgraded;
    el('releaseStatus').hidden=upgraded;
    el('sample').value=upgraded?'live':'legacy';
    await reload();
    el('login').hidden = true;
    el('panel').hidden = false;
  } catch (error) {
    signOut();
    throw error;
  }
}
handle(el('login'),'submit',async()=>{
  const login = el('login');
  const input = Object.fromEntries(new FormData(login));
  login.reset();
  signOut();
  await enterPanel(await api('/auth/v1/token?grant_type=password','POST',input));
});
function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
async function requestEmail(purpose) {
  const email = el('login').elements.email;
  if (!email.reportValidity()) return;
  const recovery = purpose === 'password';
  if (recovery && email.value.trim().toLowerCase() !== 'contact@mazurinc.com') throw Error('Enter the advertising owner email.');
  const callback = new URL(location.pathname, location.origin);
  if (callback.protocol !== 'https:') throw Error('Open the secure hosted advertising panel to sign in.');
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  localStorage.setItem(pendingKey, JSON.stringify({verifier, purpose, requested:Date.now()}));
  await api((recovery ? '/auth/v1/recover' : '/auth/v1/otp')+'?redirect_to='+encodeURIComponent(callback.href),'POST',{
    email:email.value.trim(), ...(recovery ? {} : {create_user:false}), code_challenge:base64url(new Uint8Array(digest)),
    code_challenge_method:'s256'
  });
  el('message').textContent=recovery
    ? 'Open the newest password email in this browser to choose your password.'
    : 'Open the newest sign-in email in this browser.';
}
for (const [id,purpose] of [['emailLink','login'],['setupPassword','password'],['forgotPassword','password']]) {
  handle(el(id),'click',async()=>{
    const buttons=['emailLink','setupPassword','forgotPassword'].map(el);
    buttons.forEach(b=>b.disabled=true);
    try { await requestEmail(purpose) } finally { buttons.forEach(b=>b.disabled=false) }
  });
}
async function finishEmailSignIn() {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const error = url.searchParams.has('error') || new URLSearchParams(url.hash.slice(1)).has('error');
  if (!code && !error) return;
  history.replaceState(null,'',url.pathname);
  const pending = JSON.parse(localStorage.getItem(pendingKey) || 'null');
  localStorage.removeItem(pendingKey);
  if (error || !code || !pending?.verifier || Date.now()-pending.requested > 3600000) {
    throw Error('Request a new sign-in email and open it in this browser.');
  }
  const auth = await api('/auth/v1/token?grant_type=pkce','POST',{
    auth_code:code, code_verifier:pending.verifier
  });
  await enterPanel(auth, pending.purpose === 'password');
}
finishEmailSignIn().catch(error=>{signOut();el('message').textContent=error.message;});
handle(el('cancelPassword'),'click',async()=>{
  try { await api('/auth/v1/logout?scope=local','POST') } finally { signOut() }
});
handle(el('passwordEditor'),'submit',async()=>{
  const password=el('newPassword').value;
  if (password !== el('confirmPassword').value) throw Error('The passwords do not match.');
  if (!token || el('passwordEditor').hidden) throw Error('Open a new password email.');
  const save=el('passwordEditor').querySelector('[type=submit]');
  save.disabled=true;
  try {
    const user=await api('/auth/v1/user','PUT',{password});
    if (!user?.id) throw Error('Password update could not be verified.');
    try { await api('/auth/v1/logout?scope=global','POST') } finally {
      signOut();
      el('message').textContent='Password saved. Sign in with your email and new password.';
    }
  } finally { save.disabled=false }
});
handle(el('logout'),'click',async()=>{try{await api('/auth/v1/logout?scope=local','POST')}finally{signOut()}});
handle(el('settings'),'click',async()=>{
  await api('/rest/v1/ad_settings?singleton=eq.true','PATCH',{enabled:el('enabled').checked,popups_enabled:el('popups').checked});
  el('message').textContent='Settings saved.';
});
const localImages = new Map();
function clearPreviewImages() {
  stopTest();
  const clip=el('clip');
  clip.pause(); clip.removeAttribute('src'); clip.load(); clip.hidden=true;
  for (const url of localImages.values()) URL.revokeObjectURL(url);
  localImages.clear();
  for (const id of ['previewLogo','previewImage']) {
    el(id).hidden=true; el(id).removeAttribute('src');
  }
}
function previewImages(row) {
  clearPreviewImages();
  for (const [input, output, key] of [['imageUpload','previewImage','image_id'],['logoUpload','previewLogo','logo_id']]) {
    const file=el(input).files[0];
    const img=el(output);
    if (input==='imageUpload' && (file ? isVideo(file) : row?.image_id?.[14]==='8')) {
      const clip=el('clip');
      clip.src=file ? URL.createObjectURL(file) : new URL('/storage/v1/object/public/advertising-media/'+encodeURIComponent(row.image_id)+'.mp4',projectURL);
      if(file) localImages.set('clip',clip.src);
      clip.hidden=false; clip.muted=true;
      continue;
    }
    if (file && file.type==='image/png' && file.size<=2097152) {
      const url=URL.createObjectURL(file);
      localImages.set(output,url); img.src=url;
    } else if (!file && row?.[key]) {
      img.src=new URL('/storage/v1/object/public/advertising-media/'+encodeURIComponent(row[key])+'.png',projectURL);
    } else continue;
    img.hidden=false;
    img.onerror=()=>{img.hidden=true};
  }
}
function isVideo(file) {
  return file.type==='video/mp4' || (!file.type && /\.mp4$/i.test(file.name));
}
async function videoUpload(file) {
  const clip=el('clip');

  if (clip.readyState<2 || !clip.videoWidth) throw Error('Play the preview first. Use an H.264 MP4.');
  if (!Number.isFinite(clip.duration) || clip.duration<=0 || clip.duration>240) throw Error('Choose a video up to four minutes long.');
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,640/Math.max(clip.videoWidth,clip.videoHeight));
  canvas.width=Math.max(1,Math.round(clip.videoWidth*scale));
  canvas.height=Math.max(1,Math.round(clip.videoHeight*scale));
  canvas.getContext('2d').drawImage(clip,0,0,canvas.width,canvas.height);
  const poster=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if (!poster) throw Error('Unable to preview this video.');
  if(el('compressVideo').checked)file=await compressMP4(file);
  if(file.size>33554432)throw Error('Select compression or use an external HTTPS video URL for files over 32 MiB.');
  const length=new DataView(new ArrayBuffer(4));
  length.setUint32(0,poster.size);
  return new Blob([length.buffer,poster,file],{type:'application/octet-stream'});
}
list.onchange=select; form.oninput=preview;
for (const input of ['logoUpload','imageUpload']) {
  el(input).onchange=()=>{previewImages(campaigns.find(c=>c.id===list.value));externalPreview()};
}
handle(form,'submit',async()=>{
  const data=Object.fromEntries(new FormData(form));
  data.large_art=data.size==='large'; if(data.large_art)data.size='standard';
  data.test_only=form.elements.test_only.checked;
  if(data.test_only && form.elements.active.checked)throw Error('Test campaigns must stay paused.');
  data.video_url=(data.video_url||'').trim()||null;
  if(data.video_url){
    const u=new URL(data.video_url);
    if(u.protocol!=='https:' || u.username || u.password)throw Error('Use a public HTTPS video URL.');
    const clip=el('clip');
    if(clip.src!==u.href || !Number.isFinite(clip.duration) || clip.duration<=0 || clip.duration>240)throw Error('Preview a playable external video up to four minutes long before saving.');
    const existing=campaigns.find(c=>c.id===list.value);
    if(!el('imageUpload').files[0] && !existing?.image_id && !el('logoUpload').files[0] && !existing?.logo_id)throw Error('Choose a PNG poster or logo for the external video.');
    if(isVideo(el('imageUpload').files[0]||{}))throw Error('Choose a PNG poster when using external video.');
  }
  const url=new URL(data.destination); if(url.protocol!=='https:'||url.username||url.password) throw Error('Use an HTTPS advertiser URL.');
  data.region=data.region.trim().toUpperCase()||null; data.priority=Number(data.priority); data.active=form.elements.active.checked;
  for(const k of ['starts_at','ends_at']) data[k]=new Date(data[k]).toISOString();
  for (const [input,key] of [['imageUpload','image_id'],['logoUpload','logo_id']]) {
    const file=el(input).files[0];
    if(!file) continue;
    const video=input==='imageUpload' && isVideo(file);
    if(!video && (file.size>2097152 || file.type!=='image/png')) throw Error('Select a PNG image up to 2 MB.');
    const body=video ? await videoUpload(file) : file;
    data[key]=await uploadMedia(body);
  }
  if(!upgraded){delete data.video_url; delete data.large_art; delete data.test_only}
  const id=list.value||crypto.randomUUID();
  if(list.value) await api('/rest/v1/ad_campaigns?id=eq.'+id,'PATCH',data);
  else await api('/rest/v1/ad_campaigns','POST',{id,...data});
  await reload(id); el('message').textContent='Campaign saved.';
});
handle(el('remove'),'click',async()=>{
  if(!list.value||!confirm('Remove this campaign and stop serving it?'))return;
  await api('/rest/v1/ad_campaigns?id=eq.'+list.value,'PATCH',{removed:true,active:false});
  await reload(); el('message').textContent='Campaign removed.';
});
handle(el('archive'),'click',async()=>{
  const row=campaigns.find(c=>c.id===list.value);
  if(!row)return;
  await api('/rest/v1/ad_campaigns?id=eq.'+row.id,'PATCH',{archived:!row.archived,active:false});
  await reload(row.id); el('message').textContent=row.archived?'Restored as a paused draft.':'Campaign archived.';
});
let csvRows=[];
let reportGeneration=0;
function clearReport() {
  reportGeneration++; csvRows=[]; el('csv').disabled=true;
  el('reportBody').replaceChildren(); el('reportTable').hidden=true; el('reportStatus').textContent='';
}
const filters=el('reportFilters');
const isoDay=date=>date.toISOString().slice(0,10);
const today=new Date();
filters.elements.last_day.value=isoDay(today);
filters.elements.first_day.value=isoDay(new Date(today.getTime()-29*86400000));
handle(filters,'submit',async()=>{
  clearReport();
  const generation=reportGeneration;
  const request=Object.fromEntries(new FormData(filters));
  if(request.first_day>request.last_day) throw Error('Choose an end date on or after the start date.');
  const perPage=250;
  const body=document.createDocumentFragment();
  let count=0;
  el('reportStatus').textContent='Loading report…';
  try {
    const testing=el('sample').value==='test';
    while(true) {
      const rpc=skipReports?'ad_report_v3':upgraded?'ad_report_v2':'ad_report';
      const order=upgraded?'bucket.desc,advertiser,campaign,title,placement,platform,sample':'bucket.desc,advertiser,campaign,placement,platform';
      let rows;
      if(testing) rows=groupTests(request).slice(count,count+perPage);
      else {
        try { rows=await api('/rest/v1/rpc/'+rpc+'?limit='+perPage+'&offset='+count+'&order='+order,'POST',request) }
        catch(error) {
          if(skipReports && error.status===404){skipReports=false; continue}
          throw error;
        }
      }
      if(generation!==reportGeneration)return;
      for(const row of rows) {
        if((row.sample||(upgraded?'live':'legacy'))!==el('sample').value)continue;
        const tr=document.createElement('tr');
        const title=row.title||campaigns.find(c=>c.id===row.campaign)?.title || row.campaign;
        if(!row.advertiser.toLowerCase().includes(el('advertiserFilter').value.trim().toLowerCase()) || !title.toLowerCase().includes(el('campaignFilter').value.trim().toLowerCase()) || (el('slotFilter').value && row.placement!==el('slotFilter').value) || (el('platformFilter').value && row.platform!==el('platformFilter').value))continue;
        const values=[row.bucket,row.advertiser,title,row.placement,row.platform,row.impressions,row.clicks,row.ctr==null?'—':row.ctr+'%',row.starts??0,row.seconds??0,row.q25??0,row.q50??0,row.q75??0,row.q100??0,row.skips??0];
        csvRows.push(values);
        for(const value of values) {
          const td=document.createElement('td'); td.textContent=String(value); tr.append(td);
        }
        body.append(tr);
      }
      count+=rows.length;
      if(rows.length<perPage)break;
    }
    el('reportBody').replaceChildren(body); el('reportTable').hidden=csvRows.length===0; el('csv').disabled=!csvRows.length;
    el('reportStatus').textContent=csvRows.length===0?'No advertising activity in this period.':csvRows.length+' report rows';
  } catch(error) {
    if(generation===reportGeneration)el('reportStatus').textContent='Report unavailable. Try again.';
    throw error;
  }
});

function externalPreview() {
  const raw=form.elements.video_url.value.trim();
  if(!raw)return;
  try {
    const url=new URL(raw);
    if(url.protocol!=='https:' || url.username || url.password)return;
    const clip=el('clip');clip.src=url.href;clip.hidden=false;clip.muted=true;
  }catch{}
}
form.elements.video_url.onchange=()=>{previewImages(campaigns.find(c=>c.id===list.value));externalPreview()};
function uploadMedia(body) {
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest(), progress=el('progress');
    progress.hidden=false;progress.value=0;
    xhr.open('POST',new URL('/functions/v1/advertising-media',projectURL));
    xhr.setRequestHeader('Authorization','Bearer '+token);xhr.setRequestHeader('apikey',publishableKey);xhr.setRequestHeader('Content-Type',body.type);
    xhr.upload.onprogress=e=>{if(e.lengthComputable)progress.value=Math.round(100*e.loaded/e.total)};
    xhr.onloadend=()=>{progress.hidden=true};
    xhr.onerror=()=>reject(Error('Upload interrupted. The campaign was not saved.'));
    xhr.onload=()=>{let result={};try{result=JSON.parse(xhr.responseText)}catch{}
      if(xhr.status>=200 && xhr.status<300 && result.id)resolve(result.id);else reject(Error(result.error||'Media upload failed.'))};
    xhr.send(body);
  });
}
function compressMP4(file) {
  return new Promise((resolve,reject)=>{
    const frame=document.createElement('iframe');frame.hidden=true;frame.sandbox='allow-scripts';frame.src='./compress.html';
    const timer=setTimeout(()=>finish(null,'Compression timed out. Try a smaller file or use external hosting.'),15*60000);
    function finish(blob,error){clearTimeout(timer);window.removeEventListener('message',receive);frame.remove();if(error)reject(Error(error));else resolve(blob)}
    function receive(e){
      if(e.source!==frame.contentWindow || e.origin!=='null')return;
      if(e.data?.ready)frame.contentWindow.postMessage({file},'*');
      else if(e.data?.blob instanceof Blob)finish(e.data.blob);
      else if(e.data?.error)finish(null,e.data.error);
    }
    window.addEventListener('message',receive);document.body.append(frame);
    el('message').textContent='Compressing on this device. Keep this tab open.';
  });
}
el('sample').onchange=clearReport;
el('csv').onclick=()=>{
  const fields=['Period','Advertiser','Campaign','Placement','Platform','Impressions','Clicks','CTR','Starts','Seconds','25%','50%','75%','100%','Skips'];
  const escape=v=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
  const text=[fields,...csvRows].map(row=>row.map(escape).join(',')).join('\r\n');
  const link=document.createElement('a');link.href=URL.createObjectURL(new Blob(['\ufeff'+text],{type:'text/csv'}));
  link.download='truckstopbeer-'+el('sample').value+'-ads.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
handle(el('usage'),'click',async()=>{
  const stats=await api('/rest/v1/rpc/ad_usage','POST',{});
  const gb=Number(stats.storage_bytes)/1e9;
  const transfer=Number(stats.hosted_seconds)*1000000/8/1e9;
  el('usageStatus').textContent=gb.toFixed(3)+' GB of ad storage. Estimated hosted video transfer this month: '+transfer.toFixed(2)+' GB at 1 Mbps. '+(gb>=0.8||transfer>=4?'Approaching a free-plan allowance. ':'')+'Actual billed egress includes other traffic. Check Supabase organization usage for metered totals.';
});

function groupTests(request) {
  const groups=new Map();
  for(const row of testReports.filter(r=>r.bucket>=request.first_day && r.bucket<=request.last_day)){
    const day=new Date(row.bucket+'T00:00:00Z');
    if(request.period==='week')day.setUTCDate(day.getUTCDate()-(day.getUTCDay()+6)%7);
    if(request.period==='month')day.setUTCDate(1);
    const bucket=isoDay(day), key=JSON.stringify([bucket,row.campaign,row.title,row.advertiser,row.placement]);
    let out=groups.get(key);
    if(!out){out={...row,bucket};groups.set(key,out)}else{
      for(const field of ['impressions','clicks','starts','seconds','q25','q50','q75','q100'])out[field]+=row[field];
    }
    out.ctr=out.impressions?Math.round(10000*out.clicks/out.impressions)/100:null;
  }
  return Array.from(groups.values());
}
handle(el('testPreview'),'click',async()=>{
  stopTest();
  if(!form.elements.title.value.trim() || !form.elements.advertiser.value.trim())throw Error('Enter the advertiser and campaign title first.');
  const clip=el('clip'),preview=document.querySelector('.preview');
  const node=[clip,el('previewImage'),el('previewLogo')].find(n=>!n.hidden);
  const expectedMedia=Boolean(form.elements.video_url.value || el('imageUpload').files.length || el('logoUpload').files.length || [clip,el('previewImage'),el('previewLogo')].some(n=>n.hasAttribute('src')));
  const eligible=()=>!document.hidden && (!expectedMedia || (node && !node.hidden)) && (!node || (node===clip ? clip.readyState>=2 : node.complete && node.naturalWidth>0));
  const row={bucket:isoDay(new Date()),sample:'test',platform:'browser',title:form.elements.title.value,advertiser:form.elements.advertiser.value,
    campaign:list.value||'draft',placement:form.elements.placement.value,impressions:0,clicks:0,starts:0,seconds:0,q25:0,q50:0,q75:0,q100:0};
  let ratio=0,since=0,last=0;
  const observer=new IntersectionObserver(entries=>{ratio=entries[0].intersectionRatio;if(ratio<0.5)since=0},{threshold:[0,0.5,1]});
  observer.observe(node||preview);
  el('testStatus').textContent='Measuring this preview in this browser session.';
  const ended=()=>{if(row.starts && eligible() && ratio>=0.5 && row.seconds>=clip.duration-1){row.seconds=Math.ceil(clip.duration);row.q100=1}};
  clip.addEventListener('ended',ended);
  const timer=setInterval(()=>{
    if(!eligible()||ratio<0.5){since=0;last=0;return}
    const now=performance.now();
    if(!since)since=now;
    if(!row.impressions && now-since>=1000){
      row.impressions=1;testReports.push(row);el('testClick').hidden=false;
      el('testStatus').textContent='Test impression recorded. Advertising remains off unless independently enabled.';
    }
    if(node===clip && row.impressions && !clip.paused && !clip.seeking && Number.isFinite(clip.duration)){
      row.starts=1;
      if(last)row.seconds=Math.min(clip.duration,row.seconds+Math.min((now-last)/1000,0.5));
      last=now;
      for(const q of [25,50,75,100])if(row.seconds>=clip.duration*q/100)row['q'+q]=1;
    }else last=0;
  },250);
  const click=()=>{
    const u=new URL(form.elements.destination.value);
    if(!row.impressions || !eligible() || ratio<0.5 || u.protocol!=='https:' || u.username || u.password)return;
    row.clicks=1;window.open(u.href,'_blank','noopener,noreferrer');
  };
  el('testClick').onclick=click;
  stopTest=()=>{observer.disconnect();clip.removeEventListener('ended',ended);clearInterval(timer);row.seconds=Math.round(row.seconds);el('testClick').hidden=true;el('testClick').onclick=null;el('testStatus').textContent='';stopTest=()=>{}};
});
