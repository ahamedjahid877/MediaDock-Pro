"""Suno public share playback-media resolver and streaming decoder.

Does not use UseSuno, login cookies, passwords, or user tokens. Sends public song
references directly to Suno. Requires an affirmative Suno playback rights
response for encrypted media. Restricted/private tracks are not accessed.

Public endpoint shapes can change. Never fabricate metadata or rights keys.
"""
from __future__ import annotations

import base64
import hashlib
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

import requests
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from suno_direct import load_page, normalize_page, valid_audio

API_HOST = 'studio-api.prod.suno.com'
CLIP_RE = re.compile(r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
MAX_SOURCE_BYTES = 256 * 1024 * 1024
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/132.0 Safari/537.36'
COMMON_HEADERS = {
    'User-Agent': UA, 'Accept': 'application/json, text/plain, */*',
    'Origin': 'https://suno.com', 'Referer': 'https://suno.com/'
}

class PlaybackUnavailable(Exception):
    pass

class AccessDenied(PlaybackUnavailable):
    pass

@dataclass(frozen=True)
class PlaybackItem:
    song_url: str
    title: str
    source: str
    clip_id: str | None
    encrypted: bool
    extension: str = '.m4a'
    video_source: bool = False

def check_media_host(source: str) -> bool:
    if not isinstance(source,str) or not (16 < len(source) < 3500):
        return False
    try:
        url=urlparse(source)
        if url.scheme!='https' or url.username or url.password or url.port or not url.hostname:
            return False
        host=url.hostname.lower()
        permitted = (host in ('cdn1.suno.ai','cdn2.suno.ai','audiopipe.suno.ai')
                     or (host.endswith('.suno.ai') and host.startswith(('cdn','audio')))
                     or (host.endswith('.cloudfront.net') and host != 'cloudfront.net'))
        return permitted and bool(url.path and url.path != '/')
    except ValueError:
        return False

def sanitize_title(title: str):
    stem=re.sub(r'[<>:"/\\|?*\x00-\x1f]+',' ',str(title or 'Suno song'))
    stem=re.sub(r'\s+',' ',stem).strip(' .')[:110]
    return stem or 'Suno song'

def _api_json(session, url: str):
    # The host is fixed by the caller. No cross-domain redirection is allowed.
    try:
        response=session.get(url,headers=COMMON_HEADERS,timeout=(8,18),allow_redirects=False)
    except requests.RequestException as exc:
        raise PlaybackUnavailable('Cannot contact Suno metadata service.') from exc
    if response.status_code == 401 and '/api/clip/' in url:
        # Some deployments require a login for the detail route, while the
        # public feed route still exposes a published clip. Try that next.
        return None
    if response.status_code in (401,403,429):
        raise AccessDenied('Suno refused public clip access (HTTP %s).' % response.status_code)
    if response.status_code in (404,400):
        return None
    if response.status_code != 200:
        raise PlaybackUnavailable('Suno metadata returned HTTP %s.' % response.status_code)
    if len(response.content)>3_000_000:
        raise PlaybackUnavailable('Clip metadata response was too large.')
    try:
        return response.json()
    except ValueError as exc:
        raise PlaybackUnavailable('Suno returned invalid clip metadata.') from exc

def _find_clip(payload,clip_id):
    if isinstance(payload, list):
        for obj in payload:
            clip=_find_clip(obj,clip_id)
            if clip:return clip
    if isinstance(payload,dict):
        if str(payload.get('id','')).lower()==clip_id.lower():return payload
        for field in ('clip','clips','data','items'):
            if field in payload:
                hit=_find_clip(payload[field],clip_id)
                if hit:return hit
    return None

def _media_for(clip:dict):
    possible=[]
    for record in (clip.get('media_urls') or []):
        if not isinstance(record,dict):continue
        url=record.get('url')
        if not check_media_host(url):continue
        delivery=str(record.get('delivery','progressive')).lower()
        category=str(record.get('content_type','')).lower()
        if delivery not in ('','progressive'):continue
        if category.startswith('video') or category.startswith('image') or category in ('mp4','video/mp4'):continue
        encoding=record.get('encoding')
        encrypted= (category == 'm4a-opus' or bool(encoding and str(encoding).lower() not in ('none','0','false')))
        score= 5 if ('m4a' in category or 'audio' in category or 'opus' in category) else 0
        score+=1 if encrypted else 0
        ext='.m4a' if 'm4a' in category or 'opus' in category else '.mp3' if 'mp3' in category else '.m4a'
        possible.append((score,url,encrypted,ext))
    if not possible:return None
    _,url,encrypted,ext=sorted(possible,reverse=True)[0]
    return url,encrypted,ext

def _public_video_source(clip_id: str, session) -> str | None:
    """Find a genuinely accessible public MP4, rather than treating a forbidden MP3 URL as audio.

    Suno sometimes publishes a normal MP4 video on cdn1.suno.ai for a public
    song. This is not an encrypted playback stream and needs no decryption keys.
    We validate the GET response before using it. Never follow CDN redirects.
    """
    if not CLIP_RE.fullmatch(clip_id):
        return None
    url = f'https://cdn1.suno.ai/{clip_id}.mp4'
    try:
        with session.get(url,
                headers={**COMMON_HEADERS, 'Accept': 'video/mp4,video/*,*/*',
                         'Range': 'bytes=0-127'},
                stream=True, timeout=(8, 18), allow_redirects=False) as response:
            if response.status_code not in (200, 206):
                return None
            media_type = response.headers.get('Content-Type','').lower()
            if any(x in media_type for x in ('text/html', 'application/json','text/plain')):
                return None
            header = b''
            for part in response.iter_content(chunk_size=128):
                if not part:
                    continue
                header += part
                if len(header) >= 12:
                    break
                if len(header)>8192:
                    break
            return url if len(header) >= 12 and header[4:8] == b'ftyp' else None
    except (requests.RequestException, OSError, ValueError, TypeError):
        return None


def find_playback(song_url:str, session=None)->PlaybackItem:
    song_url=normalize_page(song_url)
    if not song_url:raise PlaybackUnavailable('Paste a public Suno /s/, /song/ or /hook/ link.')
    session=session or requests.Session()
    try:
        page=load_page(song_url)
    except ValueError as exc:
        raise PlaybackUnavailable(str(exc)) from exc
    canonical=page.get('page') or song_url
    path=urlparse(canonical).path.rstrip('/').split('/')
    clip_id=path[-1] if len(path)>=3 and CLIP_RE.fullmatch(path[-1]) else None
    title=sanitize_title(page.get('title','Suno song'))
    if clip_id:
        # Public video files sometimes contain an AAC audio track even when
        # audio_url is a forbidden placeholder. Try that unencrypted source
        # first; verify a real MP4 before allowing download. No EME/DRM bypass.
        video = _public_video_source(clip_id,session)
        if video:
            return PlaybackItem(canonical,title,video,clip_id,False,'.mp4',True)
        # API exposes only clips Suno allows an anonymous listener to read.
        # Do not pass logged-in cookies, impersonated credentials, or app tokens.
        for endpoint in ('/api/clip/'+clip_id,'/api/feed/?ids='+clip_id):
            try:
                data=_api_json(session,'https://'+API_HOST+endpoint)
            except AccessDenied:
                continue
            if data is None:continue
            clip=_find_clip(data,clip_id)
            if not clip:continue
            media=_media_for(clip)
            if media:
                url,encrypted,ext=media
                return PlaybackItem(canonical,sanitize_title(clip.get('title') or title),url,clip_id,encrypted,ext)
    # Legacy openly exposed audio: no decryption/key lookup needed.
    for url in page.get('candidates',[]):
        if valid_audio(url):
            return PlaybackItem(canonical,title,url,clip_id,False,Path(urlparse(url).path).suffix.lower() or '.m4a')
    raise PlaybackUnavailable('No accessible public MP4 or downloadable audio found. Suno may not publish a public video for this song, or the playback source is restricted. This version cannot reproduce the private UseSuno lookup service.')

def get_guest_rights(clip_id:str,session=None):
    if not clip_id or not CLIP_RE.fullmatch(clip_id):
        raise PlaybackUnavailable('No valid Suno clip ID was available for playback rights.')
    session=session or requests.Session()
    try:
        response=session.post('https://'+API_HOST+'/api/mango/rights',
           json={'content_params':{'content_id':clip_id,'content_type':'clip'}},
           headers=COMMON_HEADERS,timeout=(8,25),allow_redirects=False)
    except requests.RequestException as exc:
        raise PlaybackUnavailable('Cannot contact Suno playback authorization.') from exc
    if response.status_code in (401,403,404,429):
        raise AccessDenied('Suno did not grant public playback permission (HTTP %s).' % response.status_code)
    if response.status_code!=200:
        raise PlaybackUnavailable('Suno playback authorization returned HTTP %s.'%response.status_code)
    try:
        data=response.json()
    except ValueError as exc:
        raise PlaybackUnavailable('Invalid response from playback authorization.') from exc
    if not all(isinstance(data.get(k),str) and data[k] for k in ('key','iv','glt')):
        raise PlaybackUnavailable('Playback authorization response was incomplete.')
    return data

def _unseal(data_b64:str, guest_secret:bytes, clip_id:str)->bytes:
    try:
        package=base64.b64decode(data_b64,validate=True)
        if len(package)<29:raise ValueError('wrapped data too short')
        return AESGCM(guest_secret).decrypt(package[:12],package[12:],clip_id.encode('utf-8'))
    except Exception as exc:
        # A bad or expired Suno license must fail closed, not be guessed.
        raise PlaybackUnavailable('Suno playback authorization could not be opened.') from exc

def stream_to_file(media_url:str, clip_id:str|None,encrypted:bool, out:Path,
                   session=None, progress=None):
    if not check_media_host(media_url):raise PlaybackUnavailable('Unsupported or unsafe media host.')
    session=session or requests.Session()
    decryptor=None
    if encrypted:
        rights=get_guest_rights(clip_id,session)
        guest_secret=hashlib.sha256(rights['glt'].encode('utf-8')).digest()
        key=_unseal(rights['key'],guest_secret,clip_id)
        nonce=_unseal(rights['iv'],guest_secret,clip_id)
        if len(key) not in (16,24,32) or len(nonce)!=16:
            raise PlaybackUnavailable('Suno returned unsupported playback cipher parameters.')
        decryptor=Cipher(algorithms.AES(key),modes.CTR(nonce)).decryptor()
    try:
        with session.get(media_url,headers={**COMMON_HEADERS,'Accept':'audio/*,application/octet-stream,*/*'},
                         stream=True,timeout=(10,65),allow_redirects=False) as resp:
            if resp.status_code in (401,403,404,429):
                raise AccessDenied('Suno media server refused the download (HTTP %s).' % resp.status_code)
            if resp.status_code!=200:
                raise PlaybackUnavailable('Suno media server returned HTTP %s.' % resp.status_code)
            typ=resp.headers.get('Content-Type','').lower()
            if 'text/html' in typ or 'application/json' in typ:
                raise PlaybackUnavailable('Suno returned a webpage rather than audio.')
            size=int(resp.headers.get('Content-Length','0') or 0)
            if size>MAX_SOURCE_BYTES:raise PlaybackUnavailable('Audio is larger than the 130 MB limit.')
            done=0
            with out.open('wb') as f:
                for chunk in resp.iter_content(chunk_size=128*1024):
                    if not chunk:continue
                    done+=len(chunk)
                    if done>MAX_SOURCE_BYTES:raise PlaybackUnavailable('Audio exceeded the size limit.')
                    f.write(decryptor.update(chunk) if decryptor else chunk)
                    if progress:progress(done,size)
                if decryptor:f.write(decryptor.finalize())
        if out.stat().st_size<1024:
            raise PlaybackUnavailable('Audio file is empty or incomplete.')
        return out
    except requests.RequestException as exc:
        raise PlaybackUnavailable('Network error while fetching Suno audio.') from exc
