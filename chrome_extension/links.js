"use strict";
function getPlatform(link) {
  if (typeof link !== "string" || link.length > 2500) return null;
  try {
    const u = new URL(link);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
    const host = u.hostname.toLowerCase(), p = u.pathname;
    if (["youtube.com","www.youtube.com","m.youtube.com","youtu.be"].includes(host) &&
        (host === "youtu.be" && /^\/[\w-]{11}\/?$/.test(p) ||
         p === "/watch" && /^[\w-]{11}$/.test(u.searchParams.get("v")||"") ||
         /^\/(shorts|live|embed)\/[\w-]{11}\/?$/.test(p))) return "youtube";
    if (["instagram.com","www.instagram.com"].includes(host) && /^\/(p|reel|reels|tv)\/[\w-]+\/?$/.test(p)) return "instagram";
    if (["pinterest.com","www.pinterest.com","in.pinterest.com","uk.pinterest.com"].includes(host) && /^\/pin\/(?:[\w-]+--)?\d+\/?$/.test(p)) return "pinterest";
    if (["fb.watch","www.fb.watch"].includes(host) && /^\/[A-Za-z0-9_-]{4,60}\/?$/.test(p)) return "facebook";
    if (["facebook.com","www.facebook.com","m.facebook.com","web.facebook.com","mobile.facebook.com","mbasic.facebook.com"].includes(host)) {
      if (/^\/(reel|reels|videos)\/\d+\/?$/.test(p) || /^\/(?:[^/]+\/)?videos\/(?:[^/]+\/)?\d+\/?$/.test(p)) return "facebook";
      if (/^\/share\/(r|v|p|reel)\/[A-Za-z0-9_-]{4,100}\/?$/.test(p)) return "facebook";
      if (/^\/watch\/?$/.test(p) && /^\d{5,25}$/.test(u.searchParams.get("v")||"")) return "facebook";
      if (/^\/(story|permalink)\.php$/.test(p) && /^\d{5,25}$/.test(u.searchParams.get("story_fbid")||"")) return "facebook";
      if (/^\/photo(?:\.php)?\/?$/.test(p) && /^\d{5,25}$/.test(u.searchParams.get("fbid")||"")) return "facebook";
      if (/^\/(?:[^/]+\/)?posts\/[A-Za-z0-9_-]+\/?$/.test(p) || /^\/(?:[^/]+\/)?photos\/(?:a\.\d+\/)?\d+\/?$/.test(p)) return "facebook";
      if (/^\/groups\/[A-Za-z0-9_.-]+\/(?:posts|permalink)\/\d+\/?$/.test(p)) return "facebook";
    }
  } catch (_) { /* invalid URL */ }
  return null;
}

