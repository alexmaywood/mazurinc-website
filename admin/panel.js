// Supply the existing project's public configuration at deployment.
import { projectURL, publishableKey } from './deployment.js';
const el = id => document.getElementById(id);
const form = el('editor'), list = el('campaigns');
let token = '', campaigns = [];
function signOut() {
  el('passwordEditor').reset(); el('passwordEditor').hidden=true;
  clearReport(); clearPreviewImages();
  token = ''; campaigns = []; list.replaceChildren(); form.reset();
  el('previewTitle').textContent = ''; el('previewText').textContent = '';
  el('panel').hidden = true; el('login').hidden = false;
}
async function api(path, method='GET', data) {
  const response = await fetch(new URL(path, projectURL), {method, cache:'no-store', credentials:'omit',
    headers:{apikey:publishableKey, ...(token ? {Authorization:'Bearer '+token} : {}),
      'Content-Type':'application/json'}, body:data===undefined ? undefined : JSON.stringify(data)});
  if (!response.ok) {
    if (response.status===401) signOut();
    throw Error('Request failed ('+response.status+'). Check your sign-in and try again.');
  }
  const raw=await response.text(); return raw ? JSON.parse(raw) : null;
}
function preview() {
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
  el('remove').disabled=!row; preview(); previewImages(row);
}
async function reload(id='') {
  campaigns=await api('/rest/v1/ad_campaigns?removed=eq.false&order=starts_at.desc');
  list.replaceChildren(new Option('New campaign',''),...campaigns.map(c=>new Option(c.advertiser+' — '+c.title,c.id)));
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
      if (file && file.size>10485760) { el('message').textContent='Choose a video up to 10 MB.'; continue; }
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
  if (file.size>10485760) throw Error('Choose an MP4 up to 10 MB.');
  if (clip.readyState<2 || !clip.videoWidth) throw Error('Play the preview first. Use an H.264 MP4.');
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,640/Math.max(clip.videoWidth,clip.videoHeight));
  canvas.width=Math.max(1,Math.round(clip.videoWidth*scale));
  canvas.height=Math.max(1,Math.round(clip.videoHeight*scale));
  canvas.getContext('2d').drawImage(clip,0,0,canvas.width,canvas.height);
  const poster=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if (!poster) throw Error('Unable to preview this video.');
  const length=new DataView(new ArrayBuffer(4));
  length.setUint32(0,poster.size);
  return new Blob([length.buffer,poster,file],{type:'application/octet-stream'});
}
list.onchange=select; form.oninput=preview;
for (const input of ['logoUpload','imageUpload']) {
  el(input).onchange=()=>previewImages(campaigns.find(c=>c.id===list.value));
}
handle(form,'submit',async()=>{
  const data=Object.fromEntries(new FormData(form));
  const url=new URL(data.destination); if(url.protocol!=='https:'||url.username||url.password) throw Error('Use an HTTPS advertiser URL.');
  data.region=data.region.trim().toUpperCase()||null; data.priority=Number(data.priority); data.active=form.elements.active.checked;
  for(const k of ['starts_at','ends_at']) data[k]=new Date(data[k]).toISOString();
  for (const [input,key] of [['imageUpload','image_id'],['logoUpload','logo_id']]) {
    const file=el(input).files[0];
    if(!file) continue;
    const video=input==='imageUpload' && isVideo(file);
    if(!video && (file.size>2097152 || file.type!=='image/png')) throw Error('Select a PNG image up to 2 MB.');
    const body=video ? await videoUpload(file) : file;
    const response=await fetch(new URL('/functions/v1/advertising-media',projectURL),{
      method:'POST',credentials:'omit',headers:{Authorization:'Bearer '+token,apikey:publishableKey,'Content-Type':body.type},body});
    if(!response.ok) throw Error((await response.json().catch(()=>({}))).error || 'Media upload failed.');
    data[key]=(await response.json()).id;
  }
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
let reportGeneration=0;
function clearReport() {
  reportGeneration++;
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
    while(true) {
      const rows=await api('/rest/v1/rpc/ad_report?limit='+perPage+'&offset='+count+'&order=bucket.desc,advertiser,campaign,placement,platform','POST',request);
      if(generation!==reportGeneration)return;
      for(const row of rows) {
        const tr=document.createElement('tr');
        const title=campaigns.find(c=>c.id===row.campaign)?.title || row.campaign;
        for(const value of [row.bucket,row.advertiser,title,row.placement,row.platform,row.impressions,row.clicks,row.ctr==null?'—':row.ctr+'%']) {
          const td=document.createElement('td'); td.textContent=String(value); tr.append(td);
        }
        body.append(tr);
      }
      count+=rows.length;
      if(rows.length<perPage)break;
    }
    el('reportBody').replaceChildren(body); el('reportTable').hidden=count===0;
    el('reportStatus').textContent=count===0?'No advertising activity in this period.':count+' report rows';
  } catch(error) {
    if(generation===reportGeneration)el('reportStatus').textContent='Report unavailable. Try again.';
    throw error;
  }
});
