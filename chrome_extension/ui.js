"use strict";
window.MediaDockUI=(()=>{
  const {icon,send,brand,panelStyle}=MD;
  const styles=panelStyle+`
.page .trigger,.page .panel{position:fixed;right:18px;top:80px}
.page .panel{max-height:min(640px,calc(100vh - 18px))}
#engine{font-size:11px;display:flex;align-items:center;gap:7px;color:var(--soft)}
#engine:before{content:'';display:block;width:7px;height:7px;border-radius:50%;background:var(--soft)}
#engine.online:before{background:var(--accent)}#engine.offline:before{background:var(--danger)}
#scan{display:flex;justify-content:space-between;text-align:left;padding:14px 14px 14px 16px;position:relative;isolation:isolate;overflow:hidden;width:100%;background:linear-gradient(110deg,#193b36,#16302e 67%,#1d3740);color:#f3fffb;border:1px solid #2d5950;border-radius:13px;min-height:95px;margin-bottom:17px}
#scan:hover:not(:disabled){border-color:#55dfb6}
#scan strong{display:flex;align-items:center;gap:7px;font-size:16px;letter-spacing:-.03em}
#scan span{display:block;max-width:213px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#b5d2cb;font-weight:400;margin-top:6px;font-size:11.5px}
#scan .pics{position:absolute;right:12px;width:108px;height:92px;background:radial-gradient(ellipse,#3f70694d,transparent 70%)}
#scan .pics i{display:grid;place-items:center;position:absolute;box-shadow:0 6px 14px #06171544}
#scan .pics i:first-child{top:16px;left:6px;width:59px;height:54px;border-radius:11px;background:linear-gradient(135deg,#a6bdff,#8879eb);transform:rotate(-14deg);color:#302e61}
#scan .pics i:last-child{top:27px;left:36px;width:63px;height:52px;border-radius:11px;background:linear-gradient(135deg,#9ff7d5,#3bc39d);transform:rotate(12deg);color:#0d5141}
#source{font-size:11px;color:var(--accent)}
.labelrow{margin-bottom:8px}.labelrow label{margin:0}
.link{position:relative;flex:1;min-width:0}.link input{padding-left:33px}.link svg{position:absolute;left:10px;top:12px;color:var(--soft)}
#analyze{width:auto;padding:0 15px;min-height:39px}
#hint{margin-top:9px}
#warning{font-size:11.5px;background:var(--dangerbg);border-radius:8px;padding:10px 11px;margin-top:11px;overflow-wrap:anywhere;color:var(--danger)}
#media{margin-bottom:14px;display:flex;gap:11px;align-items:center}
#thumb{width:74px;height:48px;object-fit:cover;border-radius:8px;background:var(--panel)}
#title{font-size:13px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
#uploader{margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#options{margin-top:14px}
#formats{display:grid;grid-template-columns:1fr 1.2fr;gap:10px}
#formats:has([hidden]){grid-template-columns:1fr}
#download{margin-top:14px}
#progress{margin-top:14px}
#save{margin-top:10px}
#pageTools button{flex:1}
#pageTools{margin-top:12px}
#privacy{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--soft);margin-top:14px}
`;
  const names={youtube:'YouTube',instagram:'Instagram',facebook:'Facebook',pinterest:'Pinterest'};
  function mount(container,opts){
    const popup=opts.mode==='popup';
    const root=container.attachShadow({mode:'open'});
    root.innerHTML=`<style>${styles}</style>
    <div class="md ${popup?'popup':'page'}">
      <button class="trigger" id="trigger" aria-expanded="false" ${popup?'hidden':''}>${icon('Download',16)} Download media</button>
      <section id="panel" class="panel" role="dialog" aria-label="MediaDock" ${popup?'':'hidden'}>
        <div class="head">
          <div class="brand">${brand}</div>
          <div class="flex"><span id="engine">Checking</span>
          <button class="ghost" id="close" aria-label="Close" ${popup?'hidden':''}>${icon('X')}</button></div>
        </div>
        <div class="body">
          <button id="scan" ${popup?'':'hidden'}>
            <div><strong>Scan this page ${icon('ArrowUpRight',17)}</strong><span id="host"></span><span>Images &amp; videos · No engine needed</span></div>
            <div class="pics"><i>${icon('Play',25)}</i><i>${icon('Image',29)}</i></div>
          </button>
          <div class="row labelrow"><label for="url">${popup?'Media link':'Current media'}</label><span id="source"></span></div>
          <div class="flex" ${popup?'':'hidden'}>
            <div class="link">${icon('Link2',15)}<input type="url" id="url" placeholder="Paste a video or post link" autocomplete="off" spellcheck="false"></div>
            <button class="primary" id="analyze">Analyze</button>
          </div>
          <p class="hint" id="hint">YouTube, Instagram, Facebook and Pinterest</p>
          <div id="warning" hidden>Run <b>START_MEDIADOCK_WINDOWS.bat</b> to download or convert media.</div>
          <div id="options" hidden>
            <div id="media"><img id="thumb" alt="" referrerpolicy="no-referrer" hidden><div style="min-width:0"><strong id="title"></strong><div class="small" id="uploader"></div></div></div>
            <div id="formats">
              <div><label for="format">Format</label><select id="format"></select></div>
              <div id="qualityWrap"><label for="quality">Video quality</label><select id="quality"></select></div>
            </div>
            <button class="primary" id="download" disabled></button>
          </div>
          <div id="progress" hidden><div class="row small"><span id="progressLabel"></span><strong id="percent"></strong></div><progress max="100" value="0" id="meter"></progress></div>
          <div class="message" id="message" role="status"></div>
          <button id="save" hidden>${icon('Download',15)}Save again</button>
          <div id="pageTools" class="flex" ${popup?'hidden':''}><button id="refresh">${icon('RefreshCw',15)}Refresh</button><button id="pageScan">${icon('ScanLine',16)}Scan page</button></div>
          <div id="privacy">${icon('ShieldCheck',14)}Only save media you have permission to use.</div>
        </div>
        <div class="foot">
          <button class="ghost" id="dashboard">${icon('LayoutGrid',15)}Dashboard</button>
          <button class="ghost" id="converter">${icon('AudioLines',16)}Converter</button>
          <button class="ghost" id="downloads">${icon('FolderOpen',16)}Downloads</button>
        </div>
      </section>
    </div>`;
    MD.watchTheme(root.querySelector('.md'));
    const $=id=>root.getElementById(id),trigger=$('trigger'),panel=$('panel');
    const link=()=>popup?$('url').value.trim():opts.getUrl();
    let info=null,revision=0,job=null,pollTimer,loading=false;
    const say=(msg='',state='')=>{$('message').textContent=msg;$('message').className='message '+state;};
    const setOnline=online=>{
      $('engine').className=online?'online':'offline';
      $('engine').textContent=online?'Engine online':'Engine offline';
      $('warning').hidden=online;
    };
    function reset(){
      revision++;info=null;job=null;loading=false;clearTimeout(pollTimer);
      $('source').textContent=names[getPlatform(link())]||'';
      $('hint').hidden=!popup;
      for(const id of ['options','save','progress'])$(id).hidden=true;
      $('analyze').disabled=!link();$('refresh').disabled=false;say();
    }
    function updateFormat(){
      const kind=$('format').value;
      $('qualityWrap').hidden=!['mp4','mkv','webm'].includes(kind);
      $('download').innerHTML=icon('Download',17)+'Download '+({image:'image',images_zip:'images as ZIP'}[kind]||kind.toUpperCase());
    }
    function present(item){
      const format=$('format'),quality=$('quality');
      format.replaceChildren();quality.replaceChildren(new Option('Best available','best'));
      for(const q of item.resolutions||[])quality.add(new Option(q.label+(q.note?' · '+q.note:''),String(q.height)));
      if(item.has_video){
        for(const [label,kinds] of [['Video',['mp4','mkv','webm']],['Audio',['mp3','wav','m4a','flac','opus','aac']]]){
          const g=document.createElement('optgroup');g.label=label;
          for(const k of kinds)g.append(new Option(k.toUpperCase(),k));
          format.append(g);
        }
      }
      if(item.image_count)format.add(new Option('Image','image'));
      if(item.image_count>1)format.add(new Option('Images · ZIP','images_zip'));
      if(!format.options.length)throw Error('No supported media found on this page.');
      $('title').textContent=item.title||'Media';
      $('uploader').textContent=item.uploader||item.platform||'';
      $('thumb').hidden=!/^https:\/\//i.test(item.thumbnail||'');
      if(!$('thumb').hidden)$('thumb').src=item.thumbnail;
      $('thumb').onerror=()=>$('thumb').hidden=true;
      $('options').hidden=false;$('hint').hidden=true;
      updateFormat();lock(false);
    }
    function lock(running){
      for(const id of ['format','quality','download','analyze','refresh'])$(id).disabled=running;
    }
    async function analyze(){
      if(loading)return;
      reset();
      const url=link(),seq=revision;
      if(!getPlatform(url)){say('Use a video or post link from a supported site.','error');return;}
      $('analyze').disabled=$('refresh').disabled=loading=true;
      say('Checking available formats…');
      try{
        await send('health');setOnline(true);
        const item=await send('info',{url,images:opts.getImages(url),video:opts.getVideo(url)});
        if(seq!==revision||url!==link())return;
        present(item);info=item;say(item.warning||'');
        const recent=await send('recent',{url}).catch(()=>null);
        if(recent&&!recent.failed&&!recent.saveRequested&&seq===revision&&!job){
          job=recent.jobId;lock(true);void poll(seq);
        }
      }catch(e){
        if(seq!==revision)return;
        if(/offline|engine version/i.test(e.message))setOnline(false);
        say(/Engine offline/.test(e.message)?'':e.message,'error');
      }finally{if(seq===revision){loading=false;$('analyze').disabled=$('refresh').disabled=!!job;}}
    }
    function progress(label,n){
      const p=Math.max(0,Math.min(100,Math.round(n||0)));
      $('progress').hidden=false;$('progressLabel').textContent=label;
      $('percent').textContent=p+'%';$('meter').value=p;
    }
    async function poll(seq){
      const jobId=job;
      try{
        const st=await send('status',{jobId});
        if(seq!==revision)return;
        const names={queued:'Queued',downloading:'Downloading',paused:'Paused',converting:'Converting',complete:'Ready',cancelled:'Cancelled',error:'Failed'};
        progress(names[st.status]||'Preparing',st.progress);
        if(['error','cancelled'].includes(st.status))throw Error(st.error||names[st.status]);
        if(st.status==='complete'){
          lock(false);$('save').hidden=false;
          const result=await send('save',{jobId});
          if(seq===revision)say((st.filename||'File')+' · '+(result.alreadyStarted?'Already sent to Chrome.':'Sent to Chrome downloads.'),'success');
          return;
        }
        say([st.downloaded,st.speed].filter(Boolean).join(' · '));
        pollTimer=setTimeout(()=>poll(seq),1300);
      }catch(e){if(seq===revision){lock(false);say(e.message,'error');}}
    }
    $('download').onclick=async()=>{
      if(!info||$('download').disabled)return;
      const seq=revision,url=link();
      lock(true);$('save').hidden=true;say('');progress('Queuing',0);
      try{
        const r=await send('start',{url,kind:$('format').value,height:$('qualityWrap').hidden?'best':Number($('quality').value)||'best',images:info.images||[],video:info.direct_video||opts.getVideo(url),title:info.title||'',uploader:info.uploader||''});
        if(seq===revision){job=r.job_id;void poll(seq);}
      }catch(e){if(seq===revision){$('progress').hidden=true;lock(false);say(e.message,'error');}}
    };
    $('save').onclick=async()=>{
      try{await send('save',{jobId:job,force:true});say('Sent to Chrome downloads.','success');}
      catch(e){say(e.message,'error');}
    };
    const open=show=>{
      if(popup)return;
      panel.hidden=!show;trigger.setAttribute('aria-expanded',String(show));
      if(show&&!info&&!loading)void analyze();
    };
    $('close').onclick=()=>open(false);
    trigger.onclick=()=>open(panel.hidden);
    $('url').oninput=reset;
    $('url').onkeydown=e=>{if(e.key==='Enter'&&!$('analyze').disabled)analyze();};
    $('format').onchange=updateFormat;
    $('analyze').onclick=$('refresh').onclick=analyze;
    $('scan').onclick=$('pageScan').onclick=async e=>{
      const b=e.currentTarget;b.disabled=true;
      try{if(popup)await opts.scan();else await window.__mdOpenScan();}
      catch(err){say(err.message,'error');}finally{b.disabled=false;}
    };
    for(const [id,op] of Object.entries({dashboard:'dashboard',converter:'openSunoConverter',downloads:'openDownloads'}))$(id).onclick=()=>send(op).catch(e=>say(e.message,'error'));
    if(popup){
      $('host').textContent=opts.host||'Open a website to scan';
      $('scan').disabled=!opts.host;$('url').value=opts.initialUrl;
      reset();
      if(link())void analyze();else send('health').then(()=>setOnline(true)).catch(()=>setOnline(false));
    }
    return {
      setPosition(x,y){
        trigger.style.left=Math.round(x)+'px';trigger.style.top=Math.round(y)+'px';trigger.style.right='auto';
        const w=Math.min(368,innerWidth-16),h=Math.min(640,innerHeight-18);
        panel.style.left=Math.round(Math.max(8,Math.min(innerWidth-w-8,x+150-w)))+'px';
        panel.style.top=Math.round(Math.max(8,Math.min(innerHeight-h-8,y+44)))+'px';panel.style.right='auto';
      },
      onUrlChanged(){reset();if(!link())open(false);else if(!panel.hidden)void analyze();},
      isOpen:()=>!panel.hidden,close:()=>open(false),toggle:()=>open(panel.hidden)
    };
  }
  return {mount};
})();
