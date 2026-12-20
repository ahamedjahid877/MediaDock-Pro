"use strict";
(()=>{
 if(window.top!==window||window.__mdUniversalScanner)return;
 window.__mdUniversalScanner=true;
 const MAX=650, seen=new Map();
 function valid(input){if(typeof input!=='string'||!input.trim()||input.trim().startsWith('#'))return null;try{const u=new URL(input,location.href);return (u.protocol==="https:"||u.protocol==="http:")&&!u.username&&!u.password&&u.href!==location.href&&u.href.length<5000?u.href:null;}catch(_){return null;}}
 function add(input,type,width=0,height=0){const url=valid(input);if(!url||seen.has(url)||seen.size>=MAX)return;seen.set(url,{url,type,width:Math.round(width)||0,height:Math.round(height)||0});}
 function bestSrcset(srcset){let best='',score=-1;for(const item of (srcset||'').split(',')){const m=item.trim().match(/^(\S+)\s+(\d+(?:\.\d+)?)(w|x)$/);if(m){const n=parseFloat(m[2])*(m[3]==='x'?1000:1);if(n>score){best=m[1];score=n;}}}return best;}
 function scan(){seen.clear();
  for(const el of document.querySelectorAll('img,picture source')){
   if(el.tagName==='SOURCE'){if(el.closest('picture'))add(bestSrcset(el.srcset)||el.srcset.split(/[\s,]/)[0], 'image');continue;}
   const src=bestSrcset(el.getAttribute('srcset'))||el.currentSrc||el.getAttribute('data-src')||el.getAttribute('data-original')||el.getAttribute('data-lazy-src')||el.src;
   add(src,'image',el.naturalWidth||el.width,el.naturalHeight||el.height);
   for(const attr of ['data-src','data-original','data-zoom-image','data-large-image','data-full','data-highres','data-srcset']){let v=el.getAttribute(attr);if(v)add(attr==='data-srcset'?bestSrcset(v):v,'image',el.naturalWidth,el.naturalHeight);}
   const anchor=el.closest('a[href]');if(anchor&&/\.(png|jpe?g|webp|gif|avif|bmp|tiff?)(?:$|[?#])/i.test(anchor.href)) add(anchor.href,'image');
  }
  for(const el of document.querySelectorAll('video,video source')){const v=el.closest('video')||el;add(el.currentSrc||el.src||el.getAttribute('src'),'video',v.videoWidth,v.videoHeight);if(el.tagName==='VIDEO')for(const src of el.querySelectorAll('source[src]'))add(src.src,'video',v.videoWidth,v.videoHeight);if(el.poster)add(el.poster,'image');}
  for(const el of document.querySelectorAll('a[href]')){if(/\.(?:mp4|webm|mov|m4v|ogv|png|jpe?g|webp|gif|avif)(?:$|[?#])/i.test(el.href))add(el.href,/\.(?:mp4|webm|mov|m4v|ogv)(?:$|[?#])/i.test(el.href)?'video':'image');}
  for(const el of document.querySelectorAll('[style*="background"], [data-bg], [data-background]')){
   const bg=getComputedStyle(el).backgroundImage||'';for(const match of bg.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g))add(match[1],'image');
   add(el.getAttribute('data-bg')||el.getAttribute('data-background'),'image');
  }
  const meta=document.querySelector('meta[property="og:image"]')?.content;if(meta)add(meta,'image');
  const videoMeta=document.querySelector('meta[property="og:video"]')?.content;if(videoMeta)add(videoMeta,'video');
  // blob:, data:, MSE, protected streams and inaccessible media are outside the scanner's remit.
  return [...seen.values()];
 }
 async function open(){const media=scan();const result=await chrome.runtime.sendMessage({action:'openUniversalGallery',media,title:document.title});if(!result?.ok)throw Error(result?.error||'Could not open gallery');return {ok:true,count:media.length};}
 chrome.runtime.onMessage.addListener((m,_sender,reply)=>{if(m?.action==='mdUniversalOpen'){open().then(reply).catch(e=>reply({ok:false,error:e.message}));return true;}});
 window.__mdOpenScan=open;
 const container=document.createElement('div');
 container.id='mediadock-scanner';
 container.style.cssText='all:initial;position:fixed;right:16px;bottom:18px;z-index:2147483645';
 const root=container.attachShadow({mode:'closed'});
 root.innerHTML=`<style>
 button{cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;height:38px;color:#e7fff8;background:#152521;border:1px solid #386455;box-shadow:0 5px 20px #0003;border-radius:12px;font:600 12px "Segoe UI",system-ui,sans-serif;padding:0 10px}
 button:hover,button:focus-visible{border-color:#66ebc4}
 svg{color:#64eac1}
 button:not(:hover,:focus-visible) span{display:none}
 p{position:absolute;bottom:45px;right:0;background:#19201e;color:#fff;border-radius:10px;font:13px/1.5 system-ui;padding:10px 12px;width:200px}
 </style>
 <button title="Scan images and videos" aria-label="Open MediaDock page scanner">
 <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
 <path d="M3 7V5q0-2 2-2h2m10 0h2q2 0 2 2v2m0 10v2q0 2-2 2h-2M7 21H5q-2 0-2-2v-2M3 12h18"/><path d="M8 8h8m-8 8h8"/></svg>
 <span>Scan page</span></button><p hidden role="status"></p>`;
 const button=root.querySelector('button'),status=root.querySelector('p');
 let timeout;
 button.onclick=async()=>{
   button.disabled=true;
   try{await open();}
   catch(e){status.hidden=false;status.textContent=e.message;clearTimeout(timeout);timeout=setTimeout(()=>status.hidden=true,5000);}
   finally{button.disabled=false;}
 };
 function show(settings){
   if(settings?.scanner_button===false)container.remove();
   else if(document.body&&!container.isConnected)document.body.append(container);
 }
 chrome.storage.local.get('md_settings').then(d=>show(d.md_settings));
 chrome.storage.onChanged.addListener((edits,area)=>{if(area==='local'&&edits.md_settings)show(edits.md_settings.newValue);});
})();
