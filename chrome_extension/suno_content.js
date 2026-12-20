"use strict";
(() => {
  if(window.top!==window||window.__MediaDockSuno)return;
  window.__MediaDockSuno=true;
  const {icon,brand,send,panelStyle}=MD;
  const host=document.createElement('div');
  host.id='mediadock-suno-direct';
  host.style.cssText='all:initial;position:fixed;right:16px;bottom:82px;z-index:2147483646;pointer-events:auto';
  const shadow=host.attachShadow({mode:'open'});
  shadow.innerHTML=`<style>${panelStyle}
    .panel{position:absolute;bottom:46px;right:0;width:min(356px,calc(100vw - 32px));max-height:calc(100vh - 140px)}
    .seg{display:flex;gap:4px;background:var(--input);padding:4px;border-radius:10px;margin-bottom:16px}
    .seg button{flex:1;min-height:33px;border:none;background:none;color:var(--soft)}
    .seg button[aria-pressed=true]{background:var(--panel);box-shadow:0 1px 5px #0002;color:var(--accent)}
    .body .action{width:100%;margin-top:11px}
    .body label:not(:first-child){margin-top:13px}
    #recordBox{padding:15px;text-align:center;background:var(--panel);border-radius:12px}
    #elapsed{display:block;font-size:32px;letter-spacing:1px;font-weight:600;font-variant-numeric:tabular-nums;line-height:1.35}
    .live #elapsed,.live #recordTab{color:var(--danger)}
    .live #toggle,.live #rstop{color:white;background:#c6364c;border-color:#e16174}
    #rstatus{margin-top:5px}
    .foot{justify-content:space-around}
    #progress{margin-top:9px}
    .fineprint{font-size:11px;color:var(--soft);margin-top:14px}
    #official{width:100%;margin-top:10px}
  </style>
  <div class="md">
    <button type="button" class="trigger" id="toggle" aria-expanded="false">${icon('AudioLines',17)}<span id="toggleLabel">Suno audio</span>${icon('ChevronDown',14)}</button>
    <section class="panel" id="panel" role="dialog" aria-label="Suno audio" hidden>
      <div class="head"><div class="brand">${brand}</div><button class="ghost" id="close" aria-label="Close">${icon('X')}</button></div>
      <div class="body">
        <div class="seg"><button id="directTab" aria-pressed="true">${icon('Download',16)}Download</button>
          <button id="recordTab" aria-pressed="false">${icon('CircleDot',16)}Record</button></div>
        <div id="direct">
          <label for="song">Public Suno link</label>
          <div class="flex"><input id="song" type="url" placeholder="https://suno.com/song/…" spellcheck="false"><button id="scan">Find audio</button></div>
          <label for="format">Audio format</label>
          <select id="format"><option value="mp3">MP3 · 320 kbps</option><option value="wav">WAV · 44.1 kHz PCM</option><option value="original">Original M4A · No conversion</option></select>
          <button class="action primary" id="download" disabled>${icon('Download',16)}Download audio</button>
          <progress id="progress" value="0" max="100" hidden></progress>
          <div class="message" id="status" role="status">Choose Find audio to check this link.</div>
          <button class="ghost" id="official">${icon('Ellipsis',15)}Find Suno’s download menu</button>
        </div>
        <div id="record" hidden>
          <div id="recordBox"><strong id="elapsed">00:00</strong><div class="message" id="rstatus" role="status">Ready to record this tab</div></div>
          <label for="rformat">Recording format</label>
          <select id="rformat"><option value="mp3">MP3 · 256 kbps</option><option value="wav">WAV · 44.1 kHz PCM</option></select>
          <p class="message" id="how">Click the pinned MediaDock icon in Chrome to start. Wait for REC, then play the song from the beginning.</p>
          <button class="action primary" id="rstop" disabled>${icon('Square',14)}Stop &amp; save</button>
          <button class="action" id="rretry" hidden>${icon('RefreshCw',15)}Retry saving</button>
        </div>
        <div class="fineprint">Save only authorized audio. WAV conversion cannot restore lost detail.</div>
      </div>
      <div class="foot"><button class="ghost" id="dashboard">${icon('LayoutGrid',15)}Dashboard</button><button class="ghost" id="convert">${icon('AudioLines',16)}Audio converter</button></div>
    </section>
  </div>`;
  MD.watchTheme(shadow.querySelector('.md'));
  const $=id=>shadow.getElementById(id);
  const valid=url=>/^https:\/\/(?:www\.)?suno\.com\/(?:s|song|hook)\/[A-Za-z0-9_-]{5,100}\/?(?:[?#].*)?$/i.test(url||'');
  let readyUrl=null,busy=false,currentPage='';
  function mode(record){
    $('record').hidden=!record;$('direct').hidden=record;
    $('directTab').setAttribute('aria-pressed',String(!record));
    $('recordTab').setAttribute('aria-pressed',String(record));
  }
  $('directTab').onclick=()=>mode(false);
  $('recordTab').onclick=()=>mode(true);
  const msg=s=>$('status').textContent=s;
  function reset(){
    readyUrl=null;$('download').disabled=true;msg('Choose Find audio to check this link.');
  }
  function show(){
    $('panel').hidden=false;$('toggle').setAttribute('aria-expanded','true');
    const current=location.href.split(/[?#]/)[0];
    if(!busy&&currentPage!==current){currentPage=current;$('song').value=valid(current)?current:'';reset();}
  }
  function close(){$('panel').hidden=true;$('toggle').setAttribute('aria-expanded','false');}
  $('song').oninput=reset;
  function official(){
    mode(false);
    const selectors=['button[aria-label*="More Actions" i]','button[aria-label*="More options" i]','button[title*="More Actions" i]','[data-testid*="more-actions" i]'];
    const visible=[...new Set(selectors.flatMap(s=>[...document.querySelectorAll(s)]))].filter(el=>{const r=el.getBoundingClientRect();return r.width>4&&r.height>4&&r.top>=0&&r.bottom<=innerHeight;});
    if(visible.length===1){visible[0].click();msg('Suno menu opened. Select Download and the format allowed by your plan.');}
    else msg('Open your song in Suno Library/Workspace, click ⋯ → Download, then MP3 or WAV (if eligible).');
  }
  async function scan(){
    const url=$('song').value.trim();if(!valid(url)){msg('Open/paste a public Suno song link (/s/, /song/ or /hook/).');return;}
    if(busy)return;
    $('scan').disabled=true;$('download').disabled=true;readyUrl=null;msg('Loading public Suno song metadata…');
    try{const v=await send('sunoInfo',{url});
      if($('song').value.trim()!==url)return;
      readyUrl=url; $('download').disabled=false;
      msg(`${v.title||'Public song'}\n${v.video_source?'Public MP4 found: extracting its audio track.':'Public audio playback found.'} Choose Original, MP3 or WAV.`);
    }catch(e){if($('song').value.trim()===url)msg(`${e.message}\nIf the audio source is restricted, use Suno’s own Download menu.`);}finally{$('scan').disabled=false;}
  }
  async function download(){
    if(busy||!readyUrl)return;
    busy=true;$('song').disabled=$('format').disabled=true; $('download').disabled=true;$('scan').disabled=true;$('progress').hidden=false;$('progress').value=0;
    try{
      const v=await send('sunoStart',{url:readyUrl,kind:$('format').value});
      let finished=false;
      for(let i=0;i<180;i++){
        const status=await send('sunoStatus',{jobId:v.job_id});
        $('progress').value=Number(status.progress)||0;
        msg(status.status==='complete'?'Saving in Chrome Downloads…':`${status.status} • ${Math.round(status.progress||0)}%`);
        if(status.status==='error')throw new Error(status.error||'This audio could not be downloaded.');
        if(status.status==='complete'){
          await send('sunoSave',{jobId:v.job_id});msg('Sent to Chrome downloads · MediaDock/Suno');finished=true;break;
        }
        await new Promise(r=>setTimeout(r,900));
      }
      if(!finished)throw new Error('Download timed out. Check the local backend window.');
    }catch(e){msg(`Download failed: ${e.message}`);}
    finally{busy=false;$('song').disabled=$('format').disabled=false;$('scan').disabled=false;$('download').disabled=!readyUrl;$('progress').hidden=true;}
  }
  $('toggle').onclick=()=>$('panel').hidden?show():close();
  $('close').onclick=close;
  shadow.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
  $('scan').onclick=scan;$('download').onclick=download;
  $('official').onclick=official;
  $('convert').onclick=()=>send('openSunoConverter').catch(e=>msg(e.message));
  $('dashboard').onclick=()=>send('dashboard').catch(e=>msg(e.message));
  let timer;
  function update(st){
    const live=st.status==='recording',saving=st.status==='saving';
    const started=st.time||Date.now();
    shadow.querySelector('.md').classList.toggle('live',live);
    $('toggleLabel').textContent=live?'REC · Suno':saving?'Saving…':'Suno audio';
    clearInterval(timer);
    if(live){
      const tick=()=>{
        const t=Math.max(0,Math.floor((Date.now()-started)/1000));
        $('elapsed').textContent=String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');
      };
      tick();timer=setInterval(tick,1000);
      $('rstatus').textContent='Recording this tab';
    }else{
      $('rstatus').textContent=st.message||'Ready to record this tab';
      if(st.status==='idle')$('elapsed').textContent='00:00';
    }
    $('how').textContent=live?'Play the song now. Stop when it ends to save the recording.':saving?'Keep the local engine and Chrome open.':'Click the pinned MediaDock icon in Chrome to start. Wait for REC, then play the song from the beginning.';
    $('rstop').disabled=!live;
    $('rretry').hidden=st.status!=='error'||!st.retryable;
    $('rformat').disabled=live||saving;
    if(live||saving||st.status==='error'||st.status==='complete')mode(true);
  }
  $('rformat').onchange=e=>send('mdRecorderFormat',{format:e.target.value}).catch(e=>$('rstatus').textContent=e.message);
  $('rstop').onclick=async()=>{
    $('rstop').disabled=true;
    try{await send('mdRecorderStop');}catch(e){$('rstatus').textContent=e.message;$('rstop').disabled=false;}
  };
  $('rretry').onclick=async()=>{
    $('rretry').hidden=true;
    try{await send('mdRecorderRetry');}catch(e){$('rstatus').textContent=e.message;$('rretry').hidden=false;}
  };
  chrome.storage.local.get('mdRecorderFormat').then(d=>{if(d.mdRecorderFormat==='wav')$('rformat').value='wav';});
  send('mdRecorderState').then(update).catch(()=>{});
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if(m?.action==='mdSunoFind'){show();official();}
    else if(m?.action==='mdSunoShow')show();
    else if(m?.action==='mdRecorderUI'){update(m);if(['recording','error'].includes(m.status))show();}
    else return false;
    reply({ok:true});return false;
  });
  document.body.appendChild(host);
})();
