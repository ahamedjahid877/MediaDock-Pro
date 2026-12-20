/* Chrome offscreen page: records tab-audio with MediaRecorder, keeps the tab
   audible, and posts only to the user's own localhost conversion backend. */
(() => {
  'use strict';
  const SERVER='http://127.0.0.1:8765';
  let current=null;
  let pendingUpload=null;

  const safeError = e=>String(e?.message||e||'Unknown recording error').slice(0,220);
  async function notify(status,message,extra={}) {
    if (!current) return;
    return chrome.runtime.sendMessage({action:'mdRecorderEvent',status,message,tabId:current.tabId,...extra});
  }
  function releaseMedia() {
    if (!current) return;
    current.stream.getTracks().forEach(t=>t.stop());
    current.audioContext?.close().catch(()=>{});
  }

  async function upload(blob) {
    if (!current) throw new Error('Recording session was lost.');
    const form=new FormData();
    form.append('audio',blob,'suno-tab-capture.webm');
    form.append('format',current.format);
    form.append('title',current.title);
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),320000);
    try {
      const response=await fetch(SERVER+'/api/suno/recording',{method:'POST',body:form,signal:controller.signal,cache:'no-store'});
      const result=await response.json().catch(()=>({}));
      if (!response.ok || !result.ok) throw new Error(result.error||`Conversion server responded ${response.status}`);
      const saved=await notify('complete','Converted audio', {token:result.token,filename:result.filename});
      if(saved?.ok&&!saved.data?.error)pendingUpload=null;
    } catch(e) {
      pendingUpload=blob; // Keep the recorded audio for a manual retry if backend was offline.
      await notify('error',`Could not convert: ${safeError(e)}. Start the local engine and retry saving.`,{retryable:true});
    } finally {clearTimeout(timeout);}
  }

  let starting=false,converting=false;
  async function saveCapture(blob,info){
    if(converting)return;
    converting=true;
    try{await notify('saving',info);await upload(blob);}
    finally{converting=false;}
  }
  async function begin(msg) {
    if(converting)throw new Error('Wait for the current recording to finish saving.');
    if (current?.recording) throw new Error('A recording is already active. Stop it first.');
    // Discard previous saved session only when explicitly starting another one.
    pendingUpload=null;
    const constraints={mandatory:{chromeMediaSource:'tab',chromeMediaSourceId:msg.streamId}};
    let stream;
    try {
      stream=await navigator.mediaDevices.getUserMedia({audio:constraints,video:false});
    } catch(firstError) {
      // Chrome's example includes both tab audio and video constraints.
      stream=await navigator.mediaDevices.getUserMedia({audio:constraints,video:constraints});
    }
    const audioTracks=stream.getAudioTracks();
    if (!audioTracks.length) {stream.getTracks().forEach(t=>t.stop());throw new Error('No audio track in the captured Suno tab.');}
    const audioStream=new MediaStream(audioTracks);
    const type=['audio/webm;codecs=opus','audio/webm'].find(t=>MediaRecorder.isTypeSupported(t));
    if (!type) {stream.getTracks().forEach(t=>t.stop());throw new Error('Chrome cannot record WebM audio on this computer.');}
    const context=new AudioContext();
    const source=context.createMediaStreamSource(audioStream);
    source.connect(context.destination); // Tab stays audible while capturing.
    void context.resume().catch(()=>{}); // do not stall recording if Chrome suspends monitoring
    const chunks=[];
    const recorder=new MediaRecorder(audioStream,{mimeType:type,audioBitsPerSecond:192000});
    current={tabId:msg.tabId,title:msg.title||'Suno Recording',format:msg.format||'mp3',stream,audioContext:context,
             recorder,chunks,recording:true};
    recorder.ondataavailable=e=>{if (e.data?.size) chunks.push(e.data);};
    recorder.onerror=e=>{void notify('error','Recorder error: '+safeError(e.error||e));};
    recorder.onstop=()=>{
      current.recording=false;
      releaseMedia();
      const blob=new Blob(chunks,{type:'audio/webm'});
      chunks.length=0;
      if(blob.size < 150) { void notify('error','No usable audio captured. Restart the song and record while it plays.');return; }
      pendingUpload=blob;
      void saveCapture(blob,'Converting '+(blob.size/1024/1024).toFixed(1)+' MB of audio locally…');
    };
    stream.getAudioTracks().forEach(track=>{
      track.onended=()=>{ if (recorder.state!=='inactive') recorder.stop(); };
    });
    recorder.start(1500);
    await notify('recording','Recording Suno tab audio. Play your song from the beginning, then press Stop and Save.');
    return {ok:true};
  }

  chrome.runtime.onMessage.addListener((msg,_sender,reply)=>{
    if (msg?.target!=='md-offscreen') return false;
    (async()=>{
      if(msg.type==='STATE')return {ok:true,recording:!!current?.recording,tabId:current?.tabId};
      if(msg.type==='START'){
        if(starting)throw Error('A recording is already starting.');
        starting=true;
        try{return await begin(msg);}finally{starting=false;}
      }
      if(msg.type==='STOP') {
        if(!current?.recording || current.recorder.state==='inactive') throw new Error('No recording to stop.');
        current.recorder.stop();return {ok:true};
      }
      if(msg.type==='RETRY') {
        if (!pendingUpload || !current || current.recording) throw new Error('No saved recording is waiting for a retry.');
        void saveCapture(pendingUpload,'Trying the local converter again…');
        return {ok:true};
      }
      throw new Error('Unknown recorder request.');
    })().then(result=>reply(result)).catch(e=>reply({ok:false,error:safeError(e)}));
    return true;
  });
})();
