"use strict";
const SERVER = "http://127.0.0.1:8765";
const ID = /^[a-f0-9]{32}$/;
const PENDING_KEY = "pendingMediaJobs";

importScripts("links.js");

// Validate public Suno song links for direct local download.
function normalizeSunoSongUrl(link) {
  if (typeof link !== "string" || link.length > 2048) return null;
  try {
    const u = new URL(link.trim());
    if (u.protocol !== "https:" || u.username || u.password || u.port ||
        !["suno.com","www.suno.com"].includes(u.hostname.toLowerCase()) ||
        !/^\/(s|song|hook)\/[a-zA-Z0-9_-]{5,100}\/?$/.test(u.pathname)) return null;
    return "https://suno.com" + u.pathname.replace(/\/$/, "");
  } catch (_) { return null; }
}

async function request(path, data, ms = 65000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const response = await fetch(SERVER + path, {
      method: data === undefined ? "GET" : "POST",
      headers: data === undefined ? {} : {"Content-Type": "application/json"},
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: controller.signal, cache: "no-store"
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(json.error || `Engine returned HTTP ${response.status}`);
    return json;
  } catch (err) {
    if (err.name === "AbortError") throw new Error("Media server timed out. Refresh or update the engine.");
    if (err instanceof TypeError) throw new Error("Engine offline. Run START_MEDIADOCK_WINDOWS.bat first.");
    throw err;
  } finally { clearTimeout(timer); }
}

async function getJobs() {
  const obj = await chrome.storage.local.get(PENDING_KEY);
  return Array.isArray(obj[PENDING_KEY]) ? obj[PENDING_KEY] : [];
}
// Serialize read-modify-write cycles across popup, dashboard and alarm tasks.
let writes=Promise.resolve();
function editJobs(fn) {
  const next=writes.then(async()=>{
    const rows=await getJobs();
    const value=fn(rows);
    await chrome.storage.local.set({[PENDING_KEY]:rows.slice(0,150)});
    return value;
  });
  writes=next.catch(()=>{});
  return next;
}
function updateJob(jobId,props){
  return editJobs(rows=>{
    const entry=rows.find(j=>j.jobId===jobId);
    if(entry)Object.assign(entry,props);
  });
}
function removeJobs(ids){
  const remove=new Set(ids);
  return editJobs(rows=>{
    for(let i=rows.length-1;i>=0;i--)if(remove.has(rows[i].jobId))rows.splice(i,1);
  });
}
const saving=new Map();
async function saveJob(jobId, force=false) {
  if (!ID.test(jobId)) throw Error('Invalid download ID.');
  if(saving.has(jobId))return saving.get(jobId);
  const pending=(async()=>{
    const status=await request('/api/status/'+jobId,undefined,12000);
    if(status.status!=='complete')throw Error('This file is not ready.');
    const current=(await getJobs()).find(j=>j.jobId===jobId);
    if(!current&&!force)throw Error('This download is no longer in the queue.');
    if(current?.saveRequested&&!force)return {alreadyStarted:true};
    const entry=current||{kind:status.format,mediaUrl:status.url};
    await updateJob(jobId,{saveRequested:true});
    try {
      const downloadId=await chrome.downloads.download({
        url:SERVER+'/api/file/'+jobId,filename:downloadPath(entry,status),
        saveAs:!!entry.options?.save_as,conflictAction:'uniquify'
      });
      if(!Number.isInteger(downloadId))throw Error('Chrome could not start the download.');
      await updateJob(jobId,{chromeDownloadId:downloadId,failed:false});
      return {downloadId};
    }catch(error){
      await updateJob(jobId,{saveRequested:false,failed:true});
      throw error;
    }
  })();
  saving.set(jobId,pending);
  try{return await pending;}finally{saving.delete(jobId);}
}

function downloadPath(entry, status) {
  const name = (status.filename || `media.${entry.kind||'mp4'}`).replace(/[<>:"/\\|?*\x00-\x1f]/g,"_").replace(/^\.+/, "_").slice(0,160);
  const opts=entry.options||{};
  const p=entry.mediaUrl||"";
  const platform = getPlatform(p) || "other";
  const type = ["mp3","wav","m4a","flac","opus","aac"].includes(entry.kind) ? "Audio" :
    ["image","images_zip"].includes(entry.kind) ? "Images" : "Videos";
  const date = new Date(entry.createdAt||Date.now()).toISOString().slice(0,10);
  let group = "";
  switch (opts.folder_group) {
    case "platform": group=platform; break;
    case "type": group=type;break;
    case "date": group=date;break;
    case "platform_type":group=`${platform}/${type}`;break;
    case "custom":group=(opts.custom_folder||"MediaDock").replace(/[^A-Za-z0-9_ -]/g,"").slice(0,45) || "MediaDock";break;
  }
  return ["MediaDock",group,name].filter(Boolean).join("/");
}

async function scheduleChecks(){
  const name='mediadock-jobs';
  if(chrome.alarms.get && await chrome.alarms.get(name))return;
  try{await chrome.alarms.create(name,{delayInMinutes:0.5,periodInMinutes:0.5});}
  catch{await chrome.alarms.create(name,{delayInMinutes:1,periodInMinutes:1});}
}
async function trackJobs(ids,urls,kind,options){
  await editJobs(rows=>{
    ids.forEach((jobId,i)=>{
      if(!ID.test(jobId))return;
      const idx=rows.findIndex(j=>j.jobId===jobId);
      const prev=idx===-1?null:rows.splice(idx,1)[0];
      rows.unshift({jobId,mediaUrl:urls[i]||prev?.mediaUrl||'',kind:kind||prev?.kind,
        options:options||prev?.options||{},saveRequested:false,failed:false,createdAt:Date.now()});
    });
  });
  await scheduleChecks();
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.target === "md-offscreen" || (typeof message?.action === "string" && message.action.startsWith("mdRecorder"))) return false;
  if (sender.id !== chrome.runtime.id || !message || typeof message !== "object") return false;
  const go = async () => {
    if (message.action === "sunoInfo") {
      const url = normalizeSunoSongUrl(message.url);
      if (!url) throw new Error("Open a public Suno /s/, /song/ or /hook/ link.");
      return request("/api/suno/info", {url, hint:message.hint||null}, 22000);
    }
    if (message.action === "sunoStart") {
      const url = normalizeSunoSongUrl(message.url);
      if (!url) throw new Error("Invalid public Suno song link.");
      if (!['mp3','wav','original'].includes(message.kind)) throw new Error("Choose MP3, WAV, or original.");
      const task = await request("/api/suno/start", {url, kind:message.kind, hint:message.hint||null}, 20000);
      if (!ID.test(task.job_id || '')) throw new Error('The engine returned an invalid download ID.');
      return task;
    }
    if (message.action === "sunoStatus") {
      if (!ID.test(message.jobId || '')) throw new Error('Invalid download ID.');
      return request(`/api/suno/status/${message.jobId}`, undefined, 10000);
    }
    if (message.action === "sunoSave") {
      if (!ID.test(message.jobId || '')) throw new Error('Invalid download ID.');
      const info = await request(`/api/suno/status/${message.jobId}`, undefined, 10000);
      if (info.status !== 'complete') throw new Error('Audio is not ready.');
      const name = String(info.filename||'song.mp3').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,135);
      const downloadId=await chrome.downloads.download({url:`${SERVER}/api/suno/file/${message.jobId}`, filename:`MediaDock/Suno/${name}`,saveAs:false,conflictAction:'uniquify'});
      return {downloadId};
    }
    if (message.action === "openSunoConverter") {
      await chrome.tabs.create({url:chrome.runtime.getURL("suno_tools.html")});
      return {opened:true};
    }
    if (message.action === "openUniversalGallery") {
      if (!sender.tab?.id || !sender.tab.url?.startsWith("http")) throw new Error("Open this on a normal web page.");
      const media = Array.isArray(message.media) ? message.media.slice(0,700) : [];
      const entries = media.filter(x => x && ["image","video"].includes(x.type) &&
        typeof x.url === "string" && /^https?:\/\//i.test(x.url) && x.url.length < 5000)
        .map(x => ({type:x.type,url:x.url, width:Number(x.width)||0,height:Number(x.height)||0}));
      const key = `scan_${sender.tab.id}_${Date.now()}`;
      const entriesInSession=await chrome.storage.session.get(null);
      const stale=Object.keys(entriesInSession).filter(k=>/^scan_\d/.test(k))
        .sort((a,b)=>entriesInSession[b].time-entriesInSession[a].time).slice(4);
      if(stale.length)await chrome.storage.session.remove(stale);
      await chrome.storage.session.set({[key]:{entries,source:sender.tab.url.slice(0,2048),title:String(message.title||"").slice(0,180),time:Date.now()}});
      await chrome.tabs.create({url:chrome.runtime.getURL(`gallery.html?key=${key}`)});
      return {opened:true,count:entries.length};
    }
    if (message.action === "scanFromPopup") {
      if (!Number.isInteger(message.tabId))throw new Error("Invalid tab.");
      const reply=await chrome.tabs.sendMessage(message.tabId,{action:"mdUniversalOpen"});
      return reply;
    }
    if (message.action === "health") {
      const value=await request("/api/health", undefined, 4000);
      if(value.app!=="MediaDock" || value.version!=="6.0.0")
        throw new Error("Engine version mismatch. Close the old engine and run START_MEDIADOCK_WINDOWS.bat from the v6 folder.");
      return value;
    }
    if (message.action === "info") {
      if (!getPlatform(message.url)) throw new Error("Open a YouTube, Instagram, Pinterest or Facebook media URL.");
      return request("/api/info", {url: message.url, images: message.images || [], video: message.video || null});
    }
    if (message.action === "start") {
      if (!getPlatform(message.url)) throw new Error("Invalid media URL.");
      const height = message.height;
      if (height !== "best" && !(Number.isInteger(height) && height >= 100 && height <= 10000)) throw new Error("Invalid resolution.");
      if (!["mp4","mkv","webm","mp3","wav","m4a","flac","opus","aac","image","images_zip"].includes(message.kind)) throw new Error("Invalid format.");
      const {md_settings={}} = await chrome.storage.local.get("md_settings");
      const options = {...md_settings, ...(message.options||{})};
      const task = await request("/api/download", {url: message.url, kind: message.kind, height, images: message.images || [], video: message.video || null, title: message.title||"", uploader:message.uploader||"", options});
      if (!ID.test(task.job_id || "")) throw new Error("Engine returned an invalid ID.");
      await trackJobs([task.job_id],[message.url],message.kind,options);
      return task;
    }
    if (message.action === "status") {
      if (!ID.test(message.jobId || "")) throw new Error("Invalid job ID.");
      return request(`/api/status/${message.jobId}`, undefined, 14000);
    }
    if (message.action === "save") return saveJob(message.jobId, !!message.force);
    if (message.action === "recent") {
      const list = await getJobs();
      return list.find(j => j.mediaUrl === message.url) || null;
    }
    if (message.action === "batch") {
      const {md_settings={}}=await chrome.storage.local.get("md_settings");
      const options={...md_settings,...(message.options||{})};
      const kind = message.kind || "mp4";
      if (!["mp4","mkv","webm","mp3","wav","m4a","flac","opus","aac","image","images_zip"].includes(kind)) throw new Error("Invalid format.");
      const urls=Array.isArray(message.urls)?message.urls.slice(0,20):[];
      const height=message.height??'best';
      const result=await request("/api/batch",{urls,kind,height,options});
      await trackJobs(result.job_ids||[],result.urls||urls,kind,options);
      return result;
    }
    if (message.action === "jobs") {
      const status=await request("/api/jobs",undefined,14000);
      const complete=new Set(status.jobs.filter(x=>x.status==='complete').map(x=>x.job_id));
      for(const job of await getJobs())if(!job.failed&&!job.saveRequested&&complete.has(job.jobId))
        void saveJob(job.jobId).catch(()=>{});
      return status;
    }
    if (message.action === "stats") return request("/api/stats",undefined,14000);
    if (message.action === "control") {
      if (!ID.test(message.jobId||"")) throw new Error("Invalid job ID.");
      if (!["pause","resume","cancel","retry","remove","high","normal","low"].includes(message.operation)) throw new Error("Invalid operation.");
      const result=await request(`/api/jobs/${message.jobId}/control`,{action:message.operation});
      if(message.operation==='remove')await removeJobs([message.jobId]);
      if(message.operation==='retry'){
        const st=await request('/api/status/'+message.jobId,undefined,10000);
        await trackJobs([message.jobId],[st.url],st.format);
      }
      return result;
    }
    if (message.action === "clearHistory") {
      if (!["completed","errors","all_finished"].includes(message.which))throw new Error("Invalid history filter.");
      const result=await request("/api/history/clear",{which:message.which});
      if(Array.isArray(result.removed_ids))await removeJobs(result.removed_ids);
      return result;
    }
    if (message.action === "settingsGet") return (await chrome.storage.local.get("md_settings")).md_settings||{};
    if (message.action === "settingsSet") {
      if(!message.settings || typeof message.settings!=="object" || Array.isArray(message.settings))throw new Error("Invalid settings.");
      await chrome.storage.local.set({md_settings:message.settings});
      return {saved:true};
    }
    if (message.action === "dashboard") {
      await chrome.tabs.create({url:chrome.runtime.getURL("dashboard.html")});return {opened:true};
    }
    if (message.action === "openDownloads") {
      await chrome.tabs.create({url: "chrome://downloads/"});
      return {opened: true};
    }
    throw new Error("Unknown action.");
  };
  go().then(data => respond({ok:true,data})).catch(error => respond({ok:false,error:error.message||"Unexpected error."}));
  return true;
});

async function pollPendingJobs() {
  const jobs = await getJobs();
  let found = false;
  for (const item of jobs) {
    if (item.saveRequested || item.failed) continue;
    found = true;
    try {
      const info = await request(`/api/status/${item.jobId}`, undefined, 14000);
      if (info.status === "complete") await saveJob(item.jobId);
      if (["error","cancelled"].includes(info.status)) await updateJob(item.jobId, {failed: true});
    } catch (err) {
      // A server restart clears its in-memory jobs: do not poll forever.
      if (/HTTP 404/.test(err.message)) await updateJob(item.jobId, {failed:true});
    }
  }
  if (!found) await chrome.alarms.clear("mediadock-jobs");
}
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === "mediadock-jobs") void pollPendingJobs(); });
chrome.runtime.onStartup.addListener(async () => {
  if ((await getJobs()).some(j => !j.saveRequested && !j.failed))
    await scheduleChecks();
});

chrome.commands.onCommand.addListener(async command=>{
  if(command==='open-dashboard') await chrome.tabs.create({url:chrome.runtime.getURL('dashboard.html')});
});

// Suno tab audio capture (official Chrome tabCapture + offscreen document).
importScripts("recorder_background.js");
