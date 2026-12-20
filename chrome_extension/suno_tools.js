"use strict";
(()=>{
 const $=id=>document.getElementById(id),file=$('file'),drop=$('drop');
 MD.decorate();
 MD.watchTheme(document.body);
 let selected=null,busy=false;
 function checkEngine(){
   MD.send('health').then(()=>{$('engine').textContent='Engine online';$('dot').className='dot online';})
    .catch(e=>{$('engine').textContent='Engine offline';$('dot').className='dot offline';if(!busy&&!selected)message(e.message);});
 }
 checkEngine();
 drop.onclick=()=>file.click();
 function setFile(f){
   if(!f||busy)return;
   selected=null;$('convert').disabled=true;$('filename').textContent='Choose an audio file';
   $('fileInfo').textContent='Up to 90 MB';file.value='';
   if(!/\.(mp3|wav|m4a|flac|ogg|opus|aac|webm)$/i.test(f.name)){message('Choose an audio file in a supported format.');return;}
   if(!f.size || f.size > 90*1024*1024){message('File is empty or larger than 90 MB.');return;}
   selected=f;$('filename').textContent=f.name;$('fileInfo').textContent=(f.size/1048576).toFixed(2)+' MB · Choose a different file';$('convert').disabled=busy;
   message('Ready for local conversion.');
 }
 function message(s){$('message').textContent=s;}
 file.addEventListener('change',()=>setFile(file.files?.[0]));
 drop.addEventListener('dragover',ev=>{ev.preventDefault();drop.classList.add('drag');});
 drop.addEventListener('dragleave',()=>drop.classList.remove('drag'));
 drop.addEventListener('drop',ev=>{ev.preventDefault();drop.classList.remove('drag');setFile(ev.dataTransfer?.files?.[0]);});
 $('kind').addEventListener('change',()=>$('bitrateWrap').hidden=$('kind').value!=='mp3');
 $('convert').addEventListener('click',()=>{
   if(!selected||busy)return;
   busy=true;checkEngine();for(const id of ['convert','drop','kind','bitrate'])$(id).disabled=true;
   const progress=$('progress');progress.hidden=false;progress.value=0;message('Uploading file to the local MediaDock engine…');
   const data=new FormData();data.append('audio',selected,selected.name);data.append('format',$('kind').value);data.append('bitrate',$('bitrate').value);
   const xhr=new XMLHttpRequest();xhr.open('POST','http://127.0.0.1:8765/api/local-audio/convert',true);xhr.timeout=240000;
   xhr.upload.onprogress=event=>{if(event.lengthComputable){progress.value=Math.min(90,Math.round(event.loaded/event.total*90));message(`Sending to local converter… ${progress.value}% (conversion follows upload)`);}};
   const done=()=>{busy=false;progress.hidden=true;for(const id of ['convert','drop','kind','bitrate'])$(id).disabled=false;};
   xhr.onload=async()=>{
     let result={};try{result=JSON.parse(xhr.responseText||'{}');}catch(_){/* invalid engine response */}
     if(xhr.status!==200||!result.ok){message(result.error||`Converter returned HTTP ${xhr.status}. Check START_MEDIADOCK_WINDOWS.bat.`);done();return;}
     if(!/^\/api\/local-audio\/file\/[a-f0-9]{32}$/.test(result.download_url||'')){message('Invalid download response from engine.');done();return;}
     progress.value=100;message('Converted! Saving via Chrome Downloads…');
     try{
       const out=await chrome.downloads.download({url:'http://127.0.0.1:8765'+result.download_url,filename:'MediaDock/Suno/'+(result.filename||'music.mp3').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,140),conflictAction:'uniquify',saveAs:true});
       if(!Number.isInteger(out))throw Error('Chrome did not start the download.');
       message('Conversion complete. Check Chrome downloads for your file.');
     }catch(err){message('Converted, but download failed: '+err.message);}
     done();
   };
   xhr.onerror=()=>{message('Cannot connect to MediaDock engine. Start START_MEDIADOCK_WINDOWS.bat and retry.');done();};
   xhr.ontimeout=()=>{message('Audio conversion timed out. Try a shorter file.');done();};
   xhr.send(data);
 });
})();
