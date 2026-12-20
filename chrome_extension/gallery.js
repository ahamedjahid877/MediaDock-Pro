"use strict";
(async()=>{
 const $=id=>document.getElementById(id), state={items:[],selected:new Set(),filter:'all',query:'',minWidth:0,sort:'default',busy:false};
 MD.decorate();MD.watchTheme(document.body);
 const key=new URLSearchParams(location.search).get('key')||'';
 if(!/^scan_\d+(?:_\d+)?$/.test(key)){ $('summary').textContent='Invalid gallery session.';return;}
 const stored=(await chrome.storage.session.get(key))[key];
 if(!stored){$('summary').textContent='Gallery session has expired. Reopen it from the website.';return;}
 $('source').textContent=`${new URL(stored.source).hostname} · ${stored.title||'Page scan'}`;
 const allowed=entry=>entry&&['image','video'].includes(entry.type)&&typeof entry.url==='string'&&/^https?:\/\//i.test(entry.url);
 state.items=(stored.entries||[]).filter(allowed).map((x,i)=>({...x,id:i}));
 $('countAll').textContent=state.items.length;$('countImages').textContent=state.items.filter(x=>x.type==='image').length;$('countVideos').textContent=state.items.filter(x=>x.type==='video').length;
 function fileLabel(item){try{return decodeURIComponent(new URL(item.url).pathname.split('/').pop()||item.type).slice(0,90);}catch(_){return item.type;}}
 function shown(){let a=state.items.filter(x=>(state.filter==='all'||x.type===state.filter)&&x.width>=state.minWidth&&(!state.query||(x.url+' '+x.type).toLowerCase().includes(state.query)));if(state.sort==='size')a.sort((a,b)=>(b.width*b.height)-(a.width*a.height));if(state.sort==='name')a.sort((a,b)=>fileLabel(a).localeCompare(fileLabel(b)));return a;}
 function stat(){
   const count=state.selected.size,visible=shown().length;
   const photos=selected().filter(x=>x.type==='image').length;
   $('summary').textContent=`${count} selected · ${visible} visible · ${state.items.length} found`;
   $('zipLabel').textContent=state.busy?'Building ZIP…':photos?`Save ${photos} image${photos===1?'':'s'} as ZIP`:'Save images as ZIP';
   $('zip').disabled=state.busy||!photos;
   $('selectAll').disabled=!visible;
   for(const id of ['downloadIndividual','copyLinks','clearAll'])$(id).disabled=!count;
 }
 function render(){const grid=$('grid');grid.replaceChildren();const visible=shown();
  if(!visible.length){
    const empty=document.createElement('div');empty.className='empty';
    empty.textContent=state.items.length?'No matches. Try changing the filters.':'No direct media found. Scroll to load the page, then scan again.';
    grid.append(empty);
  }
  for(const item of visible){
  const tile=document.createElement('article');tile.className='tile'+(state.selected.has(item.id)?' selected':'');
  const thumb=document.createElement('div');thumb.className='thumb';const img=document.createElement('img');img.loading='lazy';img.referrerPolicy='no-referrer';img.alt='Media preview';img.src=item.type==='video'?'':item.url;if(item.type==='video'){
   img.removeAttribute('src');const label=document.createElement('span');label.className='videoBadge';label.innerHTML=MD.icon('Film',24)+'Direct video';thumb.append(label);
  }else {
    img.onerror=()=>{img.remove();const el=document.createElement('span');el.innerHTML=MD.icon('ImageOff',18)+' Preview unavailable';thumb.append(el);};
    thumb.append(img);
  }
  const check=document.createElement('input');check.type='checkbox';check.className='pick';check.checked=state.selected.has(item.id);check.title='Select this media';check.addEventListener('change',()=>{check.checked?state.selected.add(item.id):state.selected.delete(item.id);tile.classList.toggle('selected',check.checked);stat();});thumb.append(check);
  check.setAttribute('aria-label','Select '+fileLabel(item));
  thumb.onclick=e=>{if(e.target!==check)check.click();};
  const meta=document.createElement('div');meta.className='meta';const name=document.createElement('div');name.className='filename';name.title=item.url;name.textContent=fileLabel(item);const sub=document.createElement('div');sub.className='sub';sub.textContent=`${item.type.toUpperCase()} · ${item.width&&item.height?item.width+' × '+item.height:'dimensions unknown'}`;
  const buttons=document.createElement('div');buttons.className='tileActions';const dl=document.createElement('button');dl.textContent='Download';dl.addEventListener('click',()=>single(item));const open=document.createElement('a');open.href=item.url;open.target='_blank';open.rel='noopener noreferrer';open.textContent='Open source';buttons.append(dl,open);meta.append(name,sub,buttons);tile.append(thumb,meta);grid.append(tile);
 }stat();}
 let toastTimer;
 function status(s){
   clearTimeout(toastTimer);$('status').textContent=s;$('status').hidden=!s;
   toastTimer=setTimeout(()=>$('status').hidden=true,5200);
 }
 async function single(item){try{await chrome.downloads.download({url:item.url,filename:'MediaDock/'+safeName(fileLabel(item),item.type),conflictAction:'uniquify',saveAs:false});status(`Download requested: ${fileLabel(item)}`);}catch(e){status(`Could not download: ${e.message}`);}}
 function safeName(s,type){let n=(s||'').split(/[?#]/)[0].replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/^\.+/,'_').slice(0,100);if(!/\.(?:jpg|jpeg|webp|gif|png|avif|tiff?|bmp|mp4|m4v|mov|webm|ogv|svg)$/i.test(n))n+='.'+(type==='video'?'mp4':'jpg');return n;}
 function uniqueNames(items){const count=new Map();return items.map(x=>{let n=safeName(fileLabel(x),x.type),i=(count.get(n)||0)+1;count.set(n,i);if(i>1){const dot=n.lastIndexOf('.');n=n.slice(0,dot)+'_'+i+n.slice(dot);}return {item:x,name:n};});}
 $('search').addEventListener('input',e=>{state.query=e.target.value.trim().toLowerCase();render();});
 $('minWidth').addEventListener('change',e=>{state.minWidth=Number(e.target.value);render();});$('sort').addEventListener('change',e=>{state.sort=e.target.value;render();});
 document.querySelectorAll('.chip').forEach(b=>b.addEventListener('click',()=>{state.filter=b.dataset.filter;document.querySelectorAll('.chip').forEach(c=>{c.classList.toggle('active',c===b);c.setAttribute('aria-pressed',String(c===b))});render();}));
 $('selectAll').addEventListener('click',()=>{for(const x of shown())state.selected.add(x.id);render();});
 $('clearAll').addEventListener('click',()=>{state.selected.clear();render();});
 $('copyLinks').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(selected().map(x=>x.url).join('\n'));status('Copied selected media links.');}catch{status('Chrome blocked clipboard access.');}});
 function selected(){return state.items.filter(x=>state.selected.has(x.id));}
 $('downloadIndividual').addEventListener('click',async()=>{const list=selected();if(!list.length){status('Select media first.');return;}if(list.length>30){status('For more than 30 files use ZIP to avoid browser download prompts.');return;}for(const item of list)await single(item);});
 // ZIP writer: standard ZIP32, STORE mode. No third-party dependencies or upload; all work stays local in Chrome.
 const enc=new TextEncoder();const crcTable=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;crcTable[n]=c>>>0;}
 function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return(c^0xffffffff)>>>0;}
 const u16=(v,a,o)=>{a[o]=v&255;a[o+1]=(v>>>8)&255;},u32=(v,a,o)=>{u16(v,a,o);u16(v>>>16,a,o+2);};
 function createZip(files){const parts=[],central=[];let offset=0;const date=new Date(),dt=((date.getHours()&31)<<11)|((date.getMinutes()&63)<<5)|((date.getSeconds()/2)&31),dd=(((date.getFullYear()-1980)&127)<<9)|(((date.getMonth()+1)&15)<<5)|(date.getDate()&31);
 for(const f of files){const name=enc.encode('MediaDock/'+f.name);const size=f.bytes.length,crc=crc32(f.bytes),local=new Uint8Array(30+name.length);u32(0x04034b50,local,0);u16(20,local,4);u16(0x800,local,6);u16(0,local,8);u16(dt,local,10);u16(dd,local,12);u32(crc,local,14);u32(size,local,18);u32(size,local,22);u16(name.length,local,26);local.set(name,30);parts.push(local,f.bytes);
 const cent=new Uint8Array(46+name.length);u32(0x02014b50,cent,0);u16(20,cent,4);u16(20,cent,6);u16(0x800,cent,8);u16(0,cent,10);u16(dt,cent,12);u16(dd,cent,14);u32(crc,cent,16);u32(size,cent,20);u32(size,cent,24);u16(name.length,cent,28);u32(offset,cent,42);cent.set(name,46);central.push(cent);offset+=local.length+size;}
 const centSize=central.reduce((a,b)=>a+b.length,0),end=new Uint8Array(22);u32(0x06054b50,end,0);u16(files.length,end,8);u16(files.length,end,10);u32(centSize,end,12);u32(offset,end,16);return new Blob([...parts,...central,end],{type:'application/zip'});}
 $('zip').addEventListener('click',async()=>{if(state.busy)return;const images=selected().filter(x=>x.type==='image');if(!images.length){status('Select one or more images. ZIP is currently for images only; use Download for direct videos.');return;}if(images.length>150){status('Maximum 150 images per ZIP. Reduce selection and retry.');return;}
 state.busy=true;stat();try{const saved=[],failed=[];let size=0;
 for(const [idx,{item,name}] of uniqueNames(images).entries()){
  status(`Downloading images for ZIP: ${idx+1}/${images.length} · ${saved.length} ready · ${failed.length} unavailable`);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),18000);
  try{
   const response=await fetch(item.url,{credentials:'omit',redirect:'follow',signal:controller.signal});
   if(!response.ok)throw Error(`HTTP ${response.status}`);
   const type=response.headers.get('content-type')||'';if(type && !type.startsWith('image/') && !type.includes('octet-stream'))throw Error('Not an image');
   const headerSize=Number(response.headers.get('content-length')||0);if(headerSize>30*1024*1024)throw Error('Image exceeds 30MB');
   const reader=response.body.getReader(),chunks=[];let received=0;
   while(true){
     const {value,done}=await reader.read();if(done)break;
     received+=value.length;
     if(received>30*1024*1024||size+received>250*1024*1024){
       await reader.cancel();throw Error('Size limit reached.');
     }
     chunks.push(value);
   }
   const bytes=new Uint8Array(await new Blob(chunks).arrayBuffer());if(!bytes.length||bytes.length>30*1024*1024)throw Error('Invalid image size');size+=bytes.length;if(size>250*1024*1024)throw Error('ZIP limit 250MB');saved.push({name,bytes});
  }catch(e){failed.push(`${name}: ${e.message}`);if(size>250*1024*1024)break;}finally{clearTimeout(timer);}
 }
 if(saved.length){status(`Building ZIP for ${saved.length} image(s)…`);const zip=createZip(saved);const blob=URL.createObjectURL(zip);const a=document.createElement('a');a.href=blob;a.download='MediaDock_Catalogue_'+new Date().toISOString().slice(0,10)+'.zip';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(blob),90000);}
 status(`ZIP ${saved.length?'created':'could not be created'}. Saved ${saved.length}/${images.length} images.${failed.length?' '+failed.length+' skipped (unavailable, hotlink blocked, or not a direct image).':''}`);
 }catch(err){status('Could not build ZIP. '+err.message);}finally{state.busy=false;stat();}
 });
 render();
})();
