"use strict";
(() => {
  if (window.top !== window || document.getElementById("mediadock-root")) return;
  const root=document.createElement("div");
  root.id="mediadock-root";
  root.style.cssText="position:fixed;inset:0;z-index:2147483646;pointer-events:none;";

  function mediaUrl() {
    let u;
    try{u=new URL(location.href);}catch(_){return "";}
    const h=u.hostname.toLowerCase(),p=u.pathname;
    if(h.includes("youtube.com")) {
      if(p==="/watch") {const id=u.searchParams.get("v")||"";return /^[\w-]{11}$/.test(id)?`https://www.youtube.com/watch?v=${id}`:"";}
      const match=p.match(/^\/(shorts|live|embed)\/([\w-]{11})(?:\/|$)/);
      return match?`https://www.youtube.com/${match[1]}/${match[2]}`:"";
    }
    if(h.includes("instagram.com")) {
      const m=p.match(/^\/(p|reel|reels|tv)\/([\w-]+)\/?$/);
      return m?`https://www.instagram.com/${m[1]}/${m[2]}/`:"";
    }
    if(h.includes("pinterest.com")) {
      const m=p.match(/^\/pin\/((?:[\w-]+--)?\d+)\/?$/);
      return m?`https://www.pinterest.com/pin/${m[1]}/`:"";
    }
    if(h==="fb.watch" || h==="www.fb.watch") {
      return /^\/[A-Za-z0-9_-]{4,60}\/?$/.test(p)?u.origin+p:"";
    }
    if(["facebook.com","www.facebook.com","m.facebook.com","web.facebook.com","mobile.facebook.com","mbasic.facebook.com"].includes(h)) {
      if(/^\/(reel|reels|videos)\/\d+\/?$/.test(p) || /^\/(?:[^/]+\/)?videos\/(?:[^/]+\/)?\d+\/?$/.test(p))return "https://www.facebook.com"+p;
      if(/^\/share\/(r|v|p|reel)\/[A-Za-z0-9_-]{4,100}\/?$/.test(p))return "https://www.facebook.com"+p;
      if(/^\/watch\/?$/.test(p) && /^\d{5,25}$/.test(u.searchParams.get("v")||""))return `https://www.facebook.com/watch/?v=${u.searchParams.get("v")}`;
      if(/^\/(story|permalink)\.php$/.test(p) && /^\d{5,25}$/.test(u.searchParams.get("story_fbid")||""))return `https://www.facebook.com${p}?story_fbid=${u.searchParams.get("story_fbid")}`;
      if(/^\/photo(?:\.php)?\/?$/.test(p) && /^\d{5,25}$/.test(u.searchParams.get("fbid")||""))return `https://www.facebook.com${p}?fbid=${u.searchParams.get("fbid")}`;
      if(/^\/(?:[^/]+\/)?posts\/[A-Za-z0-9_-]+\/?$/.test(p) || /^\/(?:[^/]+\/)?photos\/(?:a\.\d+\/)?\d+\/?$/.test(p))return "https://www.facebook.com"+p;
      if(/^\/groups\/[A-Za-z0-9_.-]+\/(?:posts|permalink)\/\d+\/?$/.test(p))return "https://www.facebook.com"+p;
    }
    return "";
  }
  const isValidPhotoUrl = link => {
    try {
      const u=new URL(link),h=u.hostname.toLowerCase();
      return u.protocol==="https:" && (h==="i.pinimg.com"||h.endsWith(".pinimg.com")||h==="cdninstagram.com"||h.endsWith(".cdninstagram.com")||h==="fbcdn.net"||h.endsWith(".fbcdn.net"));
    } catch(_){return false;}
  };
  function imageCandidate(img) {
    const sources=[];
    const srcset=img.getAttribute("srcset")||"";
    if(srcset) {
      const values=srcset.split(",").map(s=>s.trim()).map(s=>{
        const pieces=s.split(/\s+/);return {url:pieces[0],score:parseInt(pieces[1],10)||0};
      });
      values.sort((a,b)=>b.score-a.score);
      for(const value of values) sources.push(value.url);
    }
    sources.push(img.currentSrc,img.getAttribute("src"));
    return sources.find(isValidPhotoUrl)||"";
  }
  function pageImages() {
    if(!mediaUrl())return [];
    const site=location.hostname;
    if(site.includes("youtube"))return [];
    let images=[];
    if(site.includes("instagram")) {
      const base=document.querySelector('[role="dialog"] article')||document.querySelector("main article")||document.querySelector("article")||document.querySelector('[role="dialog"]');
      if(base) for(const img of base.querySelectorAll("img")) {
        const rect=img.getBoundingClientRect();
        if(rect.width<130||rect.height<130)continue;
        const link=imageCandidate(img);if(link&&!images.includes(link))images.push(link);
      }
      const og=document.querySelector('meta[property="og:image"]')?.content;
      if(!images.length&&isValidPhotoUrl(og))images.push(og);
    } else if(site.includes("facebook")) {
      if (/^\/(?:reel|reels|videos|watch)(?:\/|$)/.test(location.pathname))return [];
      const base=document.querySelector('[role="dialog"]')||document.querySelector('[role="main"]')||document.querySelector('main')||document;
      for(const img of base.querySelectorAll('img[src*="fbcdn"],img[srcset*="fbcdn"]')) {
        const r=img.getBoundingClientRect();
        if(r.width<210||r.height<170||r.bottom<0||r.top>innerHeight)continue;
        const link=imageCandidate(img);
        if(link&&!images.includes(link))images.push(link);
        if(images.length>=12)break;
      }
      // On photo pages, the large Open Graph image may be a useful fallback.
      if(!images.length && /\/(?:photo|photos|posts)(?:\b|\/)/.test(location.pathname)) {
        const og=document.querySelector('meta[property="og:image"]')?.content;
        if(isValidPhotoUrl(og))images.push(og);
      }
    } else if(site.includes("pinterest")) {
      const nodes=[...document.querySelectorAll('img[src*="pinimg.com"]')];
      nodes.sort((a,b)=>{const r=a.getBoundingClientRect(),s=b.getBoundingClientRect();return(s.width*s.height)-(r.width*r.height);});
      for(const img of nodes.slice(0,10)) {
        const r=img.getBoundingClientRect();
        if(r.width<240||r.height<210)continue;
        const link=imageCandidate(img);
        if(link) {images.push(link);break;}
      }
      const og=document.querySelector('meta[property="og:image"]')?.content;
      if(!images.length&&isValidPhotoUrl(og))images.push(og);
    }
    return images.slice(0,12);
  }
  // Reels occasionally expose a short-lived MP4 CDN URL in the actual <video>.
  // It can be downloaded without reading cookies or intercepting network traffic.
  // blob: playback URLs cannot be used this way and are intentionally ignored.
  function allowedReelStream(link) {
    try {
      const u=new URL(link),h=u.hostname.toLowerCase();
      return u.protocol==="https:" && !u.username && !u.password && !u.port &&
        (h==="cdninstagram.com"||h.endsWith(".cdninstagram.com")||h==="fbcdn.net"||h.endsWith(".fbcdn.net")) &&
        /\.(?:mp4|m4v|mov)$/i.test(u.pathname);
    } catch (_) {return false;}
  }
  function pageVideo() {
    const platform=location.hostname.includes("instagram") ? "instagram" : location.hostname.includes("facebook") ? "facebook" : null;
    if (!platform || !mediaUrl())return null;
    const candidates=[...document.querySelectorAll('[role="dialog"] video,main video,article video,video')];
    let best=null,area=0;
    for (const video of candidates) {
      const r=video.getBoundingClientRect();
      if(r.width<130||r.height<130||r.bottom<0||r.top>innerHeight||r.right<0||r.left>innerWidth)continue;
      const src=[video.currentSrc,video.getAttribute("src"),...Array.from(video.querySelectorAll("source"),s=>s.src)].find(link=>allowedReelStream(link) && (platform==="instagram" || /(?:^|\.)fbcdn\.net$/i.test(new URL(link).hostname)));
      const size=r.width*r.height;
      if(src&&size>area){best={url:src,height:video.videoHeight||null};area=size;}
    }
    return best;
  }
  const component=window.MediaDockUI.mount(root,{mode:"page",getUrl:mediaUrl,getImages:pageImages,getVideo:pageVideo});
  function append() {if(document.body&&!root.isConnected)document.body.appendChild(root);}
  function suitableRect(el) {
    if(!el)return null;
    const r=el.getBoundingClientRect();
    if(r.width>=210&&r.height>=140&&r.bottom>65&&r.top<innerHeight-20&&r.right>0&&r.left<innerWidth)return r;
    return null;
  }
  function playerRect() {
    const h=location.hostname;
    let selectors=[];
    if(h.includes("youtube")) selectors=["ytd-watch-flexy #movie_player","#movie_player","ytd-reel-video-renderer[is-active] video","ytd-shorts video","video.html5-main-video"];
    else if(h.includes("instagram")) selectors=['[role="dialog"] video','main article video','main video','[role="dialog"] article img','main article img'];
    else if(h.includes("facebook")) selectors=['[role="dialog"] video','[role="main"] video','video','[role="dialog"] img[src*="fbcdn"]','[role="main"] img[src*="fbcdn"]'];
    else if(h.includes("pinterest")) selectors=['[data-test-id="closeup-image"] img','[data-test-id="closeup-container"] video','video','img[src*="pinimg.com"]'];
    let best=null,bestArea=0;
    for(const selector of selectors) {
      for(const el of document.querySelectorAll(selector)) {
        const r=suitableRect(el);
        if(!r)continue;
        const area=Math.min(r.width*r.height,innerWidth*innerHeight);
        if(area>bestArea){best=r;bestArea=area;}
      }
      if(best&&bestArea>50000)break;
    }
    return best;
  }
  function place() {
    if(!root.isConnected)return;
    const rect=mediaUrl()?playerRect():null;
    const width=152;
    const x=Math.max(10,Math.min(innerWidth-width-10,rect?rect.right-width-13:innerWidth-width-22));
    const y=Math.max(65,Math.min(innerHeight-50,rect?rect.top+14:78));
    component.setPosition(x,y);
  }
  let enabled=true,prior=null;
  function sync() {
    append();
    const latest=mediaUrl();
    if(latest!==prior){prior=latest;component.onUrlChanged();}
    root.style.display=enabled&&latest?"":"none";
    if(enabled&&latest)place();
  }
  chrome.runtime.onMessage.addListener((message,_sender,respond)=>{
    if(message?.action==="snapshot") {respond({url:mediaUrl(),images:pageImages(),video:pageVideo()});return false;}
    return false;
  });
  document.addEventListener("keydown",event=>{
    if(event.key==="Escape")component.close();
    if(event.altKey&&event.shiftKey&&event.key.toLowerCase()==="d" && !event.repeat){
      if(enabled && mediaUrl()){event.preventDefault();component.toggle();}
    }
  });
  function setVisibility(cfg){enabled=cfg?.floating_button!==false;sync();}
  chrome.storage.local.get('md_settings',data=>setVisibility(data.md_settings));
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&changes.md_settings)setVisibility(changes.md_settings.newValue);
  });
  window.addEventListener("resize",place,{passive:true});
  let frame=0;
  window.addEventListener("scroll",()=>{if(!frame&&enabled&&prior)frame=requestAnimationFrame(()=>{frame=0;place()})},{passive:true,capture:true});
  window.addEventListener("popstate",()=>setTimeout(sync,120));
  document.addEventListener("yt-navigate-finish",()=>setTimeout(sync,200));
  document.addEventListener("yt-page-data-updated",()=>setTimeout(sync,200));
  document.addEventListener("DOMContentLoaded",sync,{once:true});
  sync();
  setInterval(sync,1200); // Social platforms update URLs without hard navigation.
})();
