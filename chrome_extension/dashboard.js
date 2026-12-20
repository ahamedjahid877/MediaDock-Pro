"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const {send,icon}=MD;
  MD.decorate();
  const meta={
    queue:['Downloads','Manage your queue and download history.'],
    batch:['Batch download','YouTube, Instagram, Facebook and Pinterest'],
    settings:['Preferences','Choose how new downloads are processed and saved.'],
    features:['Feature guide','Explore supported sources, formats and controls.'],
    help:['Help & setup','Get started with MediaDock Pro.']
  };
  const active=['queued','downloading','converting','paused'];
  const statuses={queued:'Queued',downloading:'Downloading',converting:'Converting',paused:'Paused',complete:'Completed',error:'Failed',cancelled:'Cancelled'};
  const defaults={audio_bitrate:192,audio_channels:0,sample_rate:0,normalize:false,fade_in:false,fade_out:false,gain:0,clip_start:0,clip_end:0,max_fps:0,codec:'auto',filename_mode:'title_id',prefix:'',suffix:'',case:'normal',underscores:false,ascii:false,folder_group:'default',custom_folder:'',save_as:false,floating_button:true,scanner_button:true,ui_theme:'dark'};
  let allJobs=[],settings={...defaults},ready=false,online=false,tab='queue',timer,refreshing=false,again=false,busy=false;
  function notice(text,error=false) {
    clearTimeout(timer);
    $('notice').textContent=text;
    $('notice').hidden=!text;
    $('notice').classList.toggle('error',error);
    timer=setTimeout(()=>$('notice').hidden=true,error?7000:3600);
  }
  const run=fn=>async event=>{
    try {await fn(event);}catch(e){notice(e.message,true);}
  };
  function go() {
    tab=Object.hasOwn(meta,location.hash.slice(1))?location.hash.slice(1):'queue';
    $('heading').textContent=meta[tab][0];
    $('subhead').textContent=meta[tab][1];
    document.title=meta[tab][0]+' · MediaDock Pro';
    document.querySelectorAll('.nav[data-tab]').forEach(a=>{
      a.classList.toggle('active',a.dataset.tab===tab);
      if(a.dataset.tab===tab)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
    });
    document.querySelectorAll('.page').forEach(p=>p.hidden=p.id!=='page-'+tab);
    $('headtools').hidden=tab!=='queue';
    $('offline').hidden=online||!['queue','batch'].includes(tab)||!$('offlineMessage').textContent;
    setMenu(false);
    if(tab==='queue')refresh();
    if(tab==='features')renderFeatures();
    window.scrollTo(0,0);
  }
  function setMenu(open){
    $('menu').setAttribute('aria-expanded',String(open));
    $('navigation').classList.toggle('expanded',open);
  }
  function text(parent,tag,value,cls='') {
    const node=document.createElement(tag);
    node.textContent=value;node.className=cls;parent.append(node);return node;
  }
  function button(parent,label,fn,cls='',symbol=''){
    const b=text(parent,'button',label,cls);
    if(symbol){
      b.innerHTML=icon(symbol,16);b.title=label;b.setAttribute('aria-label',label);
    }
    b.onclick=run(fn);return b;
  }
  function matches(job,filter){
    const state=job.status;
    return filter==='all'||filter===state||(filter==='active'&&active.includes(state))||
      (filter==='issues'&&['error','cancelled'].includes(state));
  }
  function makeRow(job){
    const row=document.createElement('article');row.className='job';
    const f=String(job.format||'').toUpperCase();
    const type=['MP4','MKV','WEBM'].includes(f)?'video':f.startsWith('IMAGE')?'image':'audio';
    text(row,'div','','fileicon '+type).innerHTML=icon({video:'FileVideo',image:'FileImage',audio:'FileAudio'}[type],21);
    const body=text(row,'div','','jobmain'),top=text(body,'div','','jobtop');
    const name=job.filename||job.title||({youtube:'YouTube',instagram:'Instagram',facebook:'Facebook',pinterest:'Pinterest'}[job.platform]||'Media')+' · '+f;
    text(top,'strong',name).title=name;
    text(top,'span',statuses[job.status]||'Unknown','tag '+job.status);
    if(job.priority===2||job.priority===0)text(top,'span',job.priority?'High priority':'Low priority','tag');
    text(body,'div',job.url||'','joburl').title=job.url||'';
    const running=active.includes(job.status),percent=Math.min(100,Math.max(0,Math.round(Number(job.progress)||0)));
    if(running)text(text(body,'div','','bar'),'span','').style.width=percent+'%';
    const when=job.created?new Date(job.created*1000).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
    text(body,'div',[when,running&&percent+'%',job.filesize||job.downloaded,running&&job.speed].filter(Boolean).join('  ·  '),'jobmeta');
    if(job.error&&job.status==='error')text(body,'div',job.error,'jobmeta').style.color='var(--red)';
    const actions=text(row,'div','','jobbuttons');
    const jobId=job.job_id;
    const control=(label,operation,symbol='',danger=false)=>button(actions,label,async()=>{
      if(operation==='remove'&&!confirm('Remove this entry from history? Saved files will stay in Downloads.'))return;
      await send('control',{jobId,operation});
      await refresh();
    },(symbol?'ghost ':'')+(danger?'danger':''),symbol);
    if(['queued','downloading'].includes(job.status))control('Pause','pause','Pause');
    if(job.status==='paused')control('Resume','resume','Play');
    if(['queued','paused'].includes(job.status)){
      const p=text(actions,'select','','priority');p.setAttribute('aria-label','Queue priority');
      for(const value of ['low','normal','high'])p.add(new Option(value[0].toUpperCase()+value.slice(1),value));
      p.selectedIndex=job.priority??1;
      p.onchange=run(async()=>{await send('control',{jobId,operation:p.value});await refresh()});
    }
    if(running)control('Cancel','cancel','X',true);
    if(['error','cancelled'].includes(job.status)){
      if(job.can_retry===false){
        button(actions,'Use link',()=>{$('batchUrls').value=job.url;recount();location.hash='batch';});
      }else control('Retry','retry');
    }
    if(job.status==='complete')button(actions,'Save again',async()=>{
      await send('save',{jobId,force:true});notice('Sent to Chrome downloads.');
    });
    button(actions,'Copy link',async()=>{await navigator.clipboard.writeText(job.url);notice('Link copied.');},'ghost','Copy');
    if(!running)control('Remove from history','remove','Trash2',true);
    return row;
  }
  function render(){
    const filter=$('filter').value,term=$('query').value.trim().toLowerCase(),sort=$('sort').value;
    document.querySelectorAll('[data-view]').forEach(b=>{
      const count=allJobs.filter(j=>matches(j,b.dataset.view)).length;
      b.querySelector('strong').textContent=ready?count:'–';
      b.setAttribute('aria-pressed',String(filter===b.dataset.view));
      if(b.dataset.view==='active'){$('running').textContent=count;$('running').hidden=!count;}
    });
    const rows=allJobs.filter(j=>matches(j,filter)&&[j.url,j.platform,j.title,j.filename,j.format,j.status,statuses[j.status]].some(v=>String(v||'').toLowerCase().includes(term)));
    rows.sort((a,b)=>sort==='old'?a.created-b.created:sort==='platform'?String(a.platform).localeCompare(b.platform):sort==='status'?Number(matches(b,'active'))-Number(matches(a,'active')):b.created-a.created);
    const root=$('jobs');
    root.replaceChildren();
    $('results').textContent=ready?rows.length+' of '+allJobs.length+' downloads'+(online?'':' · Last update'):'Queue unavailable';
    if(rows.length){root.append(...rows.map(makeRow));return;}
    const box=text(root,'div','','empty');
    const art=text(box,'div','','art');
    for(const name of ['Image','Music2','Film'])text(art,'div','').innerHTML=icon(name,28);
    text(art,'b','').innerHTML=icon(!online?'WifiOff':allJobs.length?'SearchX':'ArrowDownToLine',18);
    if(!ready){
      text(box,'h2','Connect your engine');
      text(box,'p','Start the local engine to load downloads. You can still scan a page from the toolbar.');
      button(box,'View setup',()=>location.hash='help');
    }else if(allJobs.length){
      text(box,'h2','No matching downloads');text(box,'p','Try a different search or status.');
      button(box,'Reset filters',()=>{$('query').value='';$('filter').value='all';render();});
    }else{
      text(box,'h2','Your queue is empty');
      text(box,'p','Add a video or post link, or open MediaDock on a supported page to start a download.');
      button(box,'Add links',()=>location.hash='batch','primary').insertAdjacentHTML('afterbegin',icon('Plus',17));
    }
  }
  async function refresh(){
    if(refreshing){again=true;return;}
    refreshing=true;
    $('refresh').disabled=true;
    try{
      if(!online)await send('health');
      const {jobs}=await send('jobs');
      if(!Array.isArray(jobs))throw Error('Check the running MediaDock version.');
      const changed=!online||JSON.stringify(jobs)!==JSON.stringify(allJobs);
      online=ready=true;allJobs=jobs;
      $('engine').textContent='Engine online';$('dot').className='dot online';
      $('offline').hidden=true;
      if(changed)render();
    }catch(e){
      if(online||!$('offlineMessage').textContent){
        online=false;
        $('dot').className='dot offline';$('engine').textContent='Engine offline';
        $('offlineMessage').textContent=e.message;
        $('offline').hidden=!['queue','batch'].includes(tab);render();
      }
    }finally{
      refreshing=false;$('refresh').disabled=false;
      if(again){again=false;void refresh();}
    }
  }
  function parseLinks(raw){
    const words=raw.split(/[\s,;"]+/).filter(Boolean),valid=[],invalid=[];
    for(const word of words){
      if(!getPlatform(word))invalid.push(word);
      else if(!valid.includes(word))valid.push(word);
    }
    return {valid,invalid,duplicates:words.length-valid.length-invalid.length};
  }
  function recount(){
    const {valid,invalid,duplicates}=parseLinks($('batchUrls').value);
    $('urlCount').textContent=[valid.length+' / 20 links',invalid.length&&invalid.length+' unsupported',duplicates&&duplicates+(duplicates===1?' duplicate':' duplicates')].filter(Boolean).join(' · ');
    $('urlCount').style.color=invalid.length||valid.length>20?'var(--red)':'';
    $('submitBatch').disabled=busy||!valid.length||valid.length>20;
  }
  function formSettings(){
    const cfg={};
    for(const [key,value] of Object.entries(defaults)){
      const input=$('settingsForm').elements.namedItem(key);
      cfg[key]=typeof value==='boolean'?input.checked:typeof value==='number'?Number(input.value):input.value;
    }
    return cfg;
  }
  function theme(mode){
    document.body.classList.toggle('light',mode==='light');
    $('theme').innerHTML=icon(mode==='light'?'Moon':'Sun');
    $('ui_theme').value=mode;
  }
  function applySettings(cfg){
    const form=$('settingsForm');
    for(const [key,def] of Object.entries(defaults)){
      const input=form.elements.namedItem(key);
      const value=typeof cfg[key]===typeof def?cfg[key]:def;
      if(input.type==='checkbox')input.checked=value;
      else{
        input.value=String(value);
        if(!input.checkValidity()||input.selectedIndex===-1)input.value=String(def);
      }
    }
    theme($('ui_theme').value);
  }
  function saveBrowserFile(name,raw,type){
    const url=URL.createObjectURL(new Blob([raw],{type})),a=document.createElement('a');
    a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),8000);
  }
  function exportHistory(ext){
    if(ext==='json')return saveBrowserFile('MediaDock_history.json',JSON.stringify(allJobs,null,2),'application/json');
    const keys=['created','platform','format','status','filename','filesize','url','error'];
    const escape=v=>'"'+String(v??'').replace(/^([\s]*[=+@-])/,"'$1").replace(/"/g,'""')+'"';
    const rows=allJobs.map(j=>keys.map(k=>escape(j[k])).join(','));
    saveBrowserFile('MediaDock_history.csv','\ufeff'+[keys.join(','),...rows].join('\r\n'),'text/csv;charset=utf-8');
  }
  function historyMenu(open){
    $('historyMenu').hidden=!open;$('history').setAttribute('aria-expanded',String(open));
  }
  async function confirmClear(which){
    const label={completed:'completed',errors:'failed and cancelled',all_finished:'all finished'}[which];
    if(!confirm('Clear '+label+' downloads from history? Saved files will stay on disk.'))return;
    const result=await send('clearHistory',{which});
    notice(result.removed+' history entries removed.');await refresh();
  }
  function renderFeatures(){
    const search=$('featureSearch').value.toLowerCase().trim();
    const root=$('featureGroups');root.replaceChildren();
    let index=0,shown=0;
    for(const [category,items] of window.MediaDockFeatures){
      const matches=[];
      for(const name of items){
        index++;
        if((category+' '+name).toLowerCase().includes(search)){matches.push([index,name]);shown++;}
      }
      if(!matches.length)continue;
      const section=text(root,'div','','group');
      text(section,'h3',category+' ('+matches.length+')');
      const grid=text(section,'div','','features');
      for(const [num,caption] of matches){
        const line=text(grid,'div','','feature');
        text(line,'b',String(num).padStart(3,'0'));text(line,'span',caption);
      }
    }
    if(!shown)text(root,'div','No matching features. Try another term.','empty');
    $('featureCount').textContent=shown+' of '+index+' shown';
  }
  $('menu').onclick=()=>setMenu(!$('navigation').classList.contains('expanded'));
  $('tabs').onclick=()=>setMenu(false);
  $('newBatch').onclick=()=>location.hash='batch';
  $('refresh').onclick=$('reconnect').onclick=refresh;
  $('openDownloads').onclick=run(()=>send('openDownloads'));
  $('theme').onclick=run(async()=>{
    const mode=document.body.classList.contains('light')?'dark':'light';
    settings={...(await send('settingsGet')),ui_theme:mode};
    await send('settingsSet',{settings});theme(mode);
  });
  $('history').onclick=()=>historyMenu($('historyMenu').hidden);
  document.addEventListener('click',e=>{if(!e.target.closest('#history'))historyMenu(false);});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){historyMenu(false);setMenu(false);}});
  for(const id of ['query','filter','sort'])$(id).oninput=render;
  document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{$('filter').value=b.dataset.view;render();});
  $('exportCsv').onclick=()=>exportHistory('csv');
  $('exportJson').onclick=()=>exportHistory('json');
  $('clearDone').onclick=run(()=>confirmClear('completed'));
  $('clearErrors').onclick=run(()=>confirmClear('errors'));
  $('clearFinished').onclick=run(()=>confirmClear('all_finished'));
  for(const k of ['mp4','mkv','webm','mp3','wav','m4a','flac','opus','aac'])$('batchKind').add(new Option(k.toUpperCase(),k));
  $('batchKind').onchange=()=>$('batchQuality').disabled=!['mp4','mkv','webm'].includes($('batchKind').value);
  $('batchUrls').oninput=recount;
  $('cleanUrls').onclick=()=>{$('batchUrls').value=parseLinks($('batchUrls').value).valid.join('\n');recount();};
  $('clearUrls').onclick=()=>{$('batchUrls').value='';recount();};
  $('pasteUrls').onclick=run(async()=>{
    try{$('batchUrls').value+=(($('batchUrls').value?'\n':'')+await navigator.clipboard.readText());recount();}
    catch{notice('Use Ctrl+V to paste links into the box.',true);}
  });
  $('importBtn').onclick=()=>$('importTxt').click();
  $('importTxt').onchange=run(async e=>{
    const f=e.target.files[0];e.target.value='';if(!f)return;
    if(f.size>500000)throw Error('Select a TXT or CSV file under 500 KB.');
    $('batchUrls').value+=($('batchUrls').value?'\n':'')+await f.text();recount();
  });
  $('submitBatch').onclick=run(async()=>{
    const {valid:urls,invalid}=parseLinks($('batchUrls').value);
    if(busy||!urls.length||urls.length>20)return;
    busy=true;recount();$('submitBatch').querySelector('span').textContent='Adding…';
    try{
      const height=$('batchQuality').disabled?'best':$('batchQuality').value;
      const r=await send('batch',{urls,height,kind:$('batchKind').value});
      const rejected=invalid.concat(r.invalid||[]);
      $('batchUrls').value=rejected.join('\n');
      $('filter').value='all';$('query').value='';
      notice('Added '+r.queued+' to the queue.'+(rejected.length?' Unsupported entries remain in Batch download.':''));
      location.hash='queue';render();
    }finally{busy=false;recount();$('submitBatch').querySelector('span').textContent='Add to queue';}
  });
  $('ui_theme').onchange=e=>theme(e.target.value);
  $('settingsForm').onsubmit=run(async e=>{
    e.preventDefault();const cfg=formSettings();
    if(cfg.clip_end&&cfg.clip_end<=cfg.clip_start){$('clip_end').focus();throw Error('Set an end time after the start time, or use 0.');}
    await send('settingsSet',{settings:cfg});settings=cfg;theme(cfg.ui_theme);notice('Preferences saved for new downloads.');
  });
  $('resetSettings').onclick=()=>{applySettings(defaults);notice('Defaults loaded. Save preferences to apply them.');};
  $('exportSettings').onclick=()=>saveBrowserFile('MediaDock_settings.json',JSON.stringify(formSettings(),null,2),'application/json');
  $('settingsImportBtn').onclick=()=>$('importSettings').click();
  $('importSettings').onchange=run(async e=>{
    const f=e.target.files[0];e.target.value='';if(!f)return;
    if(f.size>30000)throw Error('Settings file too large.');
    const cfg=JSON.parse(await f.text());
    if(!cfg||typeof cfg!=='object'||!Object.keys(defaults).some(k=>Object.hasOwn(cfg,k)))throw Error('Choose a MediaDock settings file.');
    applySettings(cfg);notice('Imported. Save preferences to apply them.');
  });
  $('featureSearch').oninput=renderFeatures;
  $('copyEngine').onclick=run(async()=>{await navigator.clipboard.writeText('http://127.0.0.1:8765');notice('Address copied.');});
  $('updateInstructions').onclick=()=>{$('helpOutput').hidden=false;$('helpOutput').textContent='Close the engine, run UPDATE_ENGINE_WINDOWS.bat and restart the engine.';};
  send('settingsGet').then(cfg=>{settings={...defaults,...cfg};applySettings(settings)}).catch(e=>notice(e.message,true));
  window.addEventListener('hashchange',go);
  recount();go();if(tab!=='queue')refresh();
  setInterval(()=>{if(!document.hidden&&(tab==='queue'||!online))refresh()},4000);
})();
