"""Optional Suno direct public-media helper; no cookies, tokens or encrypted-stream bypass.

Only public page metadata and directly exposed unencrypted Suno audio CDN URLs.
Never forwards an arbitrary URL or connects to untrusted hosts supplied by a page.
"""
from __future__ import annotations

import html
import json
import re
from html.parser import HTMLParser
from urllib.parse import urlparse, urljoin

import requests

USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36'
MAX_HTML = 2_000_000
MAX_AUDIO_BYTES = 100 * 1024 * 1024
ACCEPTED_AUDIO = re.compile(r'\.(?:mp3|m4a|mp4|aac|wav|ogg|opus|flac|webm)$', re.I)
SONG_PATH = re.compile(r'^/(?:s|song|hook)/[A-Za-z0-9_-]{5,100}/?$')
CDN_HOST = re.compile(r'^(?:cdn\d*|audiopipe)\.suno\.ai$',re.I)


def normalize_page(url: str) -> str|None:
    if not isinstance(url,str) or len(url)>2048: return None
    try:
        u=urlparse(url)
        if u.scheme!='https' or u.hostname not in {'suno.com','www.suno.com'} or u.port or u.username or u.password or not SONG_PATH.fullmatch(u.path):return None
        return 'https://suno.com'+u.path.rstrip('/')
    except ValueError:return None


def valid_audio(url: str) -> bool:
    if not isinstance(url,str) or not (15<len(url)<3500):return False
    try:
        u=urlparse(url)
        return bool(u.scheme=='https' and u.hostname and CDN_HOST.fullmatch(u.hostname) and not u.username and not u.password and not u.port and ACCEPTED_AUDIO.search(u.path))
    except ValueError:return False


def parse_public_html(markup: str) -> dict:
    class Parser(HTMLParser):
        def __init__(self):super().__init__();self.title='';self.meta={};self.audios=[];self.in_title=False
        def handle_starttag(self,tag,attrs):
            p=dict(attrs)
            if tag=='title':self.in_title=True
            if tag=='meta':
                key=(p.get('property') or p.get('name') or '').lower()
                if key in {'og:title','twitter:title','og:audio','og:audio:secure_url','twitter:player:stream'}:self.meta[key]=p.get('content','')
            if tag in {'audio','source','link'}:
                src=p.get('src') or p.get('href','')
                if valid_audio(src):self.audios.append(src)
        def handle_endtag(self,tag):
            if tag=='title':self.in_title=False
        def handle_data(self,data):
            if self.in_title and not self.title:self.title=data.strip()[:120]
    doc=Parser(); doc.feed(markup[:MAX_HTML]);candidates=[]
    def add(u):
        if valid_audio(u) and u not in candidates:candidates.append(u)
    for url in doc.audios:add(url)
    for key in ('og:audio:secure_url','og:audio','twitter:player:stream'):add(doc.meta.get(key,''))
    # Next.js serialized JSON commonly contains audio_url/audioUrl with escaped slashes.
    # Accept only an exact Suno audio CDN URL; do not construct predictable CDN IDs.
    normalized=html.unescape(markup[:MAX_HTML]).replace(r'\/','/').replace(r'\\u0026','&').replace(r'\u0026','&')
    for match in re.finditer(r'https://(?:cdn\d*|audiopipe)\.suno\.ai/[^\s"\'<>\\]{1,1300}',normalized,re.I):
        raw=match.group().rstrip('),;.')
        add(raw)
    return {'title':(doc.meta.get('og:title') or doc.meta.get('twitter:title') or doc.title or 'Suno song')[:150],'candidates':candidates[:15]}


def load_page(url: str) -> dict:
    page=normalize_page(url)
    if not page:raise ValueError('Paste a public Suno song link (/s/, /song/ or /hook/).')
    try:
        # Only one verified same-domain redirect. No arbitrary URL fetching.
        for _ in range(3):
            r=requests.get(page,headers={'User-Agent':USER_AGENT,'Accept':'text/html'},timeout=(7,15),allow_redirects=False,stream=True)
            with r:
                if r.status_code in (301,302,303,307,308):
                    dest=urljoin(page,r.headers.get('Location',''))
                    page=normalize_page(dest)
                    if not page:raise ValueError('Suno redirected outside a public song page.')
                    continue
                if r.status_code!=200:raise ValueError(f'Suno page returned HTTP {r.status_code}. Public songs only.')
                if 'text/html' not in r.headers.get('Content-Type','').lower():raise ValueError('Suno returned an unexpected response.')
                data=bytearray()
                for chunk in r.iter_content(65536):
                    data.extend(chunk)
                    if len(data)>MAX_HTML:break
                item=parse_public_html(data.decode('utf8','replace'))
                item['page']=page
                return item
        raise ValueError('Too many redirects on the Suno song page.')
    except requests.RequestException as exc:
        raise ValueError('Unable to read the Suno page. Check network or try the official Download menu.') from exc


def pick_source(page_url:str,hint=None) -> dict:
    url=normalize_page(page_url)
    if not url:raise ValueError('A public Suno song link is required.')
    page=None
    try:page=load_page(url)
    except ValueError:
        if not hint:raise
    if isinstance(hint, str):hint=[hint]
    hinted=[u for u in (hint or [])[:10] if valid_audio(u)] if isinstance(hint,list) else []
    if page and page['candidates']:
        return {'title':page['title'],'source':page['candidates'][0]}
    # Media element sourced from current open Suno tab: cannot be verified from a pasted link.
    # The backend only accepts these CDN URLs if explicitly present in the active page script.
    if hinted:
        return {'title':(page or {}).get('title') or 'Suno song', 'source':hinted[0]}
    raise ValueError('No direct, unprotected audio source was exposed on this Suno page. Use Suno’s official Download menu.')


def safe_audio_filename(name:str,kind:str)->str:
    stem=re.sub(r'[<>:"/\\|?*\x00-\x1f]','_',name).strip(' .')[:95] or 'Suno song'
    return stem+'.'+kind
