/* MediaDock Suno tab-audio fallback — Chrome Manifest V3.
   Recording starts ONLY after the user clicks the Extension toolbar action.
   No third-party downloader, Suno authorization bypass, or hidden capture. */
(() => {
  'use strict';
  const SERVER = 'http://127.0.0.1:8765';
  const DOC = 'recorder_offscreen.html';
  const STATE_KEY = 'mdRecorderState';
  let activeTabId = null;
  let creatingOffscreen = null;
  // Restore the toolbar's stop action when Chrome wakes a suspended worker.
  void chrome.storage.session.get(STATE_KEY).then(async data=>{
    const previous=data[STATE_KEY];
    if(previous?.status!=='recording')return;
    const status=await chrome.runtime.sendMessage({target:'md-offscreen',type:'STATE'}).catch(()=>null);
    if(status?.recording&&status.tabId===previous.tabId)activeTabId=previous.tabId;
  });

  const isSuno = url => { try { const u=new URL(url);return u.protocol==='https:'&&['suno.com','www.suno.com'].includes(u.hostname.toLowerCase()); } catch { return false; } };
  const safeMsg = error => String(error?.message || error || 'Unknown error').slice(0,220);

  async function recordState(value) {
    await chrome.storage.session.set({[STATE_KEY]:value});
    if (Number.isInteger(value.tabId)) {
      chrome.tabs.sendMessage(value.tabId, {action:'mdRecorderUI',...value}).catch(()=>{});
      const color = value.status==='recording' ? '#e43f5a' : value.status==='complete' ? '#159b78' : '#f59e0b';
      await chrome.action.setTitle({tabId:value.tabId,title:value.status==='recording'?'Click to stop recording and save':'Click to record Suno audio. Click again to stop.'}).catch(()=>{});
      await chrome.action.setBadgeBackgroundColor({tabId:value.tabId,color}).catch(()=>{});
      const badge = value.status==='recording'?'REC':value.status==='complete'?'✓':value.status==='error'?'ERR':value.status==='saving'?'SAVE':'';
      await chrome.action.setBadgeText({tabId:value.tabId,text:badge}).catch(()=>{});
    }
  }
  async function currentState() { return (await chrome.storage.session.get(STATE_KEY))[STATE_KEY] || {status:'idle'}; }

  async function ensureOffscreen() {
    if (creatingOffscreen) return creatingOffscreen;
    creatingOffscreen = (async () => {
      const contexts = await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']});
      if (!contexts.some(ctx => ctx.documentUrl === chrome.runtime.getURL(DOC))) {
        await chrome.offscreen.createDocument({url:DOC,reasons:['USER_MEDIA'],justification:'Record only the audio of the Suno tab after explicit user action.'});
      }
    })();
    try { await creatingOffscreen; } finally { creatingOffscreen=null; }
  }
  function primeForSuno(tabId, url) {
    if (!Number.isInteger(tabId)) return;
    void chrome.action.setPopup({tabId,popup:isSuno(url)?'':'popup.html'}).catch(()=>{});
    void chrome.action.setTitle({tabId,title:isSuno(url)?'Click to record Suno audio. Click again to stop.':'MediaDock Pro downloader'}).catch(()=>{});
    // Preload offscreen while browsing Suno: single-use stream IDs expire quickly.
    if (isSuno(url)) void ensureOffscreen().catch(()=>{});
  }

  chrome.tabs.onUpdated.addListener((tabId,change,tab)=>{
    if(change.url && activeTabId===tabId && !isSuno(change.url)){
      void chrome.runtime.sendMessage({target:'md-offscreen',type:'STOP'}).catch(()=>{});
    }
    if (change.url || change.status==='complete') primeForSuno(tabId,change.url||tab.url);
  });
  chrome.tabs.onActivated.addListener(async ({tabId})=>{
    try {const tab=await chrome.tabs.get(tabId);primeForSuno(tabId,tab.url);} catch {}
  });
  chrome.runtime.onInstalled.addListener(async ()=>{
    for (const tab of await chrome.tabs.query({})) primeForSuno(tab.id,tab.url);
  });
  chrome.runtime.onStartup.addListener(async ()=>{
    for (const tab of await chrome.tabs.query({})) primeForSuno(tab.id,tab.url);
  });

  chrome.action.onClicked.addListener(tab=>{
    if (!tab || !Number.isInteger(tab.id)) return;
    if (!isSuno(tab.url)) { void chrome.tabs.create({url:chrome.runtime.getURL('dashboard.html')}); return; }
    if (Number.isInteger(activeTabId) && activeTabId !== tab.id) {
      void chrome.tabs.update(activeTabId,{active:true}).catch(()=>{activeTabId=null;});
      return;
    }
    if (activeTabId === tab.id) {
      void chrome.runtime.sendMessage({target:'md-offscreen',type:'STOP'}).catch(()=>{});
      return;
    }
    // IMPORTANT: request capture *immediately* in the user's action gesture.
    // Awaiting storage, tab queries or offscreen creation first loses user activation.
    const streamPromise = chrome.tabCapture.getMediaStreamId({targetTabId:tab.id});
    activeTabId = tab.id;
    void (async()=>{
      try {
        const streamId=await streamPromise;
        await ensureOffscreen();
        const opt=await chrome.storage.local.get('mdRecorderFormat');
        const format=['mp3','wav'].includes(opt.mdRecorderFormat)?opt.mdRecorderFormat:'mp3';
        const result=await chrome.runtime.sendMessage({target:'md-offscreen',type:'START',streamId,tabId:tab.id,
          title:String(tab.title||'Suno Recording').replace(/\s*[|–-]\s*Suno\b.*$/i,'').slice(0,100),format});
        if (!result?.ok) throw new Error(result?.error||'Could not start tab audio recording.');
      } catch (error) {
        activeTabId=null;
        await recordState({status:'error',tabId:tab.id,message:safeMsg(error),time:Date.now()});
      }
    })();
  });

  chrome.runtime.onMessage.addListener((msg,sender,sendResponse)=>{
    if (sender.id!==chrome.runtime.id || !msg || typeof msg.action!=='string' || !msg.action.startsWith('mdRecorder')) return false;
    const go = async()=>{
      if (msg.action==='mdRecorderState') {
        const state=await currentState();
        return sender.tab && state.tabId!==sender.tab.id ? {status:'idle'} : state;
      }
      if (msg.action==='mdRecorderFormat') {
        if (!['mp3','wav'].includes(msg.format)) throw new Error('Choose MP3 or WAV.');
        await chrome.storage.local.set({mdRecorderFormat:msg.format}); return {format:msg.format};
      }
      if (msg.action==='mdRecorderStop') {
        const state=await currentState();
        if (state.status!=='recording') throw new Error('No active recording.');
        if (sender.tab && sender.tab.id!==state.tabId) throw new Error('Stop this recording from its original tab.');
        const reply=await chrome.runtime.sendMessage({target:'md-offscreen',type:'STOP'});
        if (!reply?.ok) throw new Error(reply?.error||'Stop failed.');
        return {stopping:true};
      }
      if (msg.action==='mdRecorderRetry') {
        const reply=await chrome.runtime.sendMessage({target:'md-offscreen',type:'RETRY'});
        if (!reply?.ok) throw new Error(reply?.error||'Nothing to retry.');
        return {retrying:true};
      }
      if (msg.action==='mdRecorderEvent') {
        if (sender.url!==chrome.runtime.getURL(DOC)) throw new Error('Unexpected recorder event source.');
        const tabId=Number(msg.tabId);
        if (!Number.isInteger(tabId)) throw new Error('Missing tab ID.');
        const status=msg.status;
        if (!['recording','saving','complete','error'].includes(status)) throw new Error('Unknown recorder state.');
        if (status==='recording') activeTabId=tabId;
        if (status!=='recording') activeTabId=null;
        let message=String(msg.message||'').slice(0,230);
        if (status==='complete') {
          if (!/^[a-f0-9]{32}$/.test(msg.token||'')) throw new Error('Recording returned an invalid file ID.');
          const filename=String(msg.filename||'Suno Recording.mp3').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,145);
          try {
            await chrome.downloads.download({url:SERVER+'/api/suno/recording/file/'+msg.token,
              filename:'MediaDock/Suno_Recordings/'+filename,saveAs:false,conflictAction:'uniquify'});
            message='Sent to Chrome downloads · MediaDock/Suno_Recordings';
          } catch(e) {
            await recordState({status:'error',tabId,retryable:true,message:'Conversion succeeded, but Chrome could not save: '+safeMsg(e),time:Date.now()});
            return {error:true};
          }
        }
        await recordState({status,tabId,message,retryable:!!msg.retryable,time:Date.now()});
        return {updated:true};
      }
      throw new Error('Unknown recorder action.');
    };
    go().then(data=>sendResponse({ok:true,data})).catch(error=>sendResponse({ok:false,error:safeMsg(error)}));
    return true;
  });
})();
