"use strict";
(async () => {
  const root=document.getElementById('popup-app');
  let tab, snapshot;
  try {
    [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    if(tab?.id && getPlatform(tab.url)){
      snapshot=await chrome.tabs.sendMessage(tab.id,{action:'snapshot'});
    }
  } catch { /* A page opened before installation may need to be refreshed. */ }
  const url=snapshot?.url||tab?.url||'';
  const initialUrl=getPlatform(url)?url:'';
  let host='';
  try{if(/^https?:/.test(tab.url))host=new URL(tab.url).hostname.replace(/^www\./,'');}catch{}
  MediaDockUI.mount(root,{
    mode:'popup',host,initialUrl,
    getImages:link=>link===initialUrl?snapshot?.images||[]:[],
    getVideo:link=>link===initialUrl?snapshot?.video||null:null,
    scan:async()=>{
      if(!tab?.id||!host)throw Error('Open a website to scan its images and videos.');
      try{
        const r=await chrome.tabs.sendMessage(tab.id,{action:'mdUniversalOpen'});
        if(!r?.ok)throw Error(r?.error||'Scan unavailable.');
        window.close();
      }catch(e){
        if(/receiving end|connection/i.test(e.message))throw Error('Refresh this page and retry. Chrome restricts scanning on some pages.');
        throw e;
      }
    }
  });
})();
