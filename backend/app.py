"""MediaDock local service: save only public/authorized media from selected domains.

Runs exclusively on loopback. No passwords or site cookies are accessed.
"""
from __future__ import annotations

import os
import re
import subprocess
import shutil
import threading
import time
import uuid
import webbrowser
import zipfile
import json
import datetime
import unicodedata
import collections
import tempfile
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import parse_qs
from urllib.parse import urlparse

import imageio_ffmpeg
import requests
import yt_dlp
from flask import Flask, abort, jsonify, request, send_file

ROOT = Path(__file__).resolve().parent
DOWNLOADS = ROOT / 'downloads'
DOWNLOADS.mkdir(parents=True, exist_ok=True)
JOBS: dict[str, dict] = {}
JOB_LOCK = threading.RLock()
MAX_ACTIVE = 3
STORE_FILE = ROOT / 'job_history.json'
JOB_CONTEXT: dict[str, dict] = {}
CONTROL: dict[str, dict] = {}
MAX_HISTORY = 150
MAX_BATCH = 20
AUDIO_KINDS = {'mp3','wav','m4a','flac','opus','aac'}
VIDEO_KINDS = {'mp4','mkv','webm'}
MEDIA_KINDS = AUDIO_KINDS | VIDEO_KINDS | {'image','images_zip'}
BITRATES = {96, 128, 160, 192, 256, 320}
SAVE_GROUPS = {'default','platform','type','date','platform_type','custom'}
FILE_MODES = {'title','title_id','platform_title','uploader_title','date_title'}

MAX_IMAGES = 12
MAX_IMAGE_BYTES = 30 * 1024 * 1024
MAX_VIDEO_BYTES = 1200 * 1024 * 1024  # 1.2 GiB cap on a reel direct-source fallback
MAX_LOCAL_AUDIO_BYTES = 90 * 1024 * 1024
LOCAL_AUDIO_EXTENSIONS = {'.mp3', '.wav', '.m4a', '.flac', '.ogg', '.opus', '.aac', '.webm'}
LOCAL_CONVERSIONS: dict[str, dict] = {}
app = Flask(__name__)
app.json.ensure_ascii = False

from suno_routes import register_suno
register_suno(app, DOWNLOADS)
from suno_recorder import register_suno_recorder
register_suno_recorder(app, DOWNLOADS)


def platform_for(url: str) -> str | None:
    if not isinstance(url, str) or not (8 <= len(url) <= 2500):
        return None
    try:
        p = urlparse(url)
        if p.scheme != 'https' or not p.hostname or p.username or p.password or p.port:
            return None
        host = p.hostname.lower()
        path = p.path
        if host in {'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'}:
            if (host == 'youtu.be' and re.fullmatch(r'/[\w-]{11}/?', path)) or (path == '/watch' and bool(re.fullmatch(r'[\w-]{11}', (parse_qs(p.query).get('v') or [''])[0]))) or re.fullmatch(r'/(?:shorts|live|embed)/[\w-]{11}/?', path):
                return 'youtube'
        if host in {'instagram.com', 'www.instagram.com'} and re.fullmatch(r'/(?:p|reel|reels|tv)/[\w-]+/?', path):
            return 'instagram'
        if host in {'pinterest.com', 'www.pinterest.com', 'in.pinterest.com', 'uk.pinterest.com'} and re.fullmatch(r'/pin/(?:[\w-]+--)?\d+/?', path):
            return 'pinterest'
        if host in {'fb.watch', 'www.fb.watch'}:
            if re.fullmatch(r'/[A-Za-z0-9_-]{4,60}/?', path):
                return 'facebook'
        if host in {'facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'mobile.facebook.com', 'mbasic.facebook.com'}:
            # Allow only individual media/post URLs, not homepages, login pages or arbitrary redirects.
            if re.fullmatch(r'/(?:reel|reels|videos)/\d+/?', path):
                return 'facebook'
            if re.fullmatch(r'/(?:[^/]+/)?videos/(?:[^/]+/)?\d+/?', path):
                return 'facebook'
            if re.fullmatch(r'/share/(?:r|v|p|reel)/[A-Za-z0-9_-]{4,100}/?', path):
                return 'facebook'
            if re.fullmatch(r'/(?:watch|watch/)/?', path) and re.fullmatch(r'\d{5,25}', (parse_qs(p.query).get('v') or [''])[0]):
                return 'facebook'
            if re.fullmatch(r'/(?:story|permalink)\.php', path) and re.fullmatch(r'\d{5,25}', (parse_qs(p.query).get('story_fbid') or [''])[0]):
                return 'facebook'
            if re.fullmatch(r'/(?:photo(?:\.php)?)/?', path) and re.fullmatch(r'\d{5,25}', (parse_qs(p.query).get('fbid') or [''])[0]):
                return 'facebook'
            if re.fullmatch(r'/(?:[^/]+/)?posts/[A-Za-z0-9_-]+/?', path):
                return 'facebook'
            if re.fullmatch(r'/(?:[^/]+/)?photos/(?:a\.\d+/)?\d+/?', path):
                return 'facebook'
            if re.fullmatch(r'/groups/[A-Za-z0-9_.-]+/(?:posts|permalink)/\d+/?', path):
                return 'facebook'
    except (ValueError, TypeError):
        return None
    return None


def valid_image_link(url: str, platform: str) -> bool:
    if not isinstance(url, str) or len(url) > 5000:
        return False
    try:
        p = urlparse(url)
        if p.scheme != 'https' or p.username or p.password or not p.hostname or p.port:
            return False
        h = p.hostname.lower()
        if platform == 'pinterest':
            return h == 'i.pinimg.com' or h.endswith('.pinimg.com')
        if platform in {'instagram', 'facebook'}:
            return ((platform == 'instagram' and (h == 'cdninstagram.com' or h.endswith('.cdninstagram.com')))
                    or h == 'fbcdn.net' or h.endswith('.fbcdn.net'))
    except (TypeError, ValueError):
        return False
    return False


def valid_instagram_video_url(url: str) -> bool:
    """Only allow direct Instagram CDN MP4 sources, never arbitrary remote URLs."""
    if not isinstance(url, str) or not (15 <= len(url) <= 5000):
        return False
    try:
        p = urlparse(url)
        if p.scheme != 'https' or not p.hostname or p.port or p.username or p.password:
            return False
        host = p.hostname.lower()
        if not (host == 'cdninstagram.com' or host.endswith('.cdninstagram.com')
                or host == 'fbcdn.net' or host.endswith('.fbcdn.net')):
            return False
        return bool(re.search(r'\.(?:mp4|m4v|mov)$', p.path, re.IGNORECASE))
    except (ValueError, TypeError):
        return False



def valid_facebook_video_url(url: str) -> bool:
    """Only accept direct Facebook CDN MP4 assets (no cookies or internal APIs)."""
    if not isinstance(url, str) or not (15 <= len(url) <= 5000):
        return False
    try:
        p = urlparse(url)
        if p.scheme != 'https' or not p.hostname or p.port or p.username or p.password:
            return False
        h = p.hostname.lower()
        return ((h == 'fbcdn.net' or h.endswith('.fbcdn.net'))
                and bool(re.search(r'\.(?:mp4|m4v|mov)$', p.path, re.IGNORECASE)))
    except (ValueError, TypeError):
        return False


def valid_direct_video_url(url: str, platform: str) -> bool:
    if platform == 'instagram':
        return valid_instagram_video_url(url)
    if platform == 'facebook':
        return valid_facebook_video_url(url)
    return False

def direct_video_hint(value, platform: str) -> dict | None:
    if platform not in {'instagram', 'facebook'} or not isinstance(value, dict):
        return None
    url = value.get('url')
    if not valid_direct_video_url(url, platform):
        return None
    height = value.get('height')
    if isinstance(height, bool) or not isinstance(height, int) or not 100 <= height <= 10000:
        height = None
    return {'url': url, 'height': height}


def collect_images(value, platform: str) -> list[str]:
    if not isinstance(value, list):
        return []
    images = []
    for item in value[:40]:
        if valid_image_link(item, platform) and item not in images:
            images.append(item)
            if len(images) == MAX_IMAGES:
                break
    return images




class JobCanceled(Exception):
    pass


def checkpoint(job_id: str):
    control = CONTROL.get(job_id)
    if not control: return
    if control['cancel'].is_set(): raise JobCanceled()
    if control['pause'].is_set():
        report(job_id, status='paused')
        while control['pause'].is_set():
            if control['cancel'].is_set(): raise JobCanceled()
            time.sleep(0.2)
        if control['cancel'].is_set(): raise JobCanceled()
        report(job_id, status='downloading')
    if control['cancel'].is_set(): raise JobCanceled()


def validate_options(src):
    if not isinstance(src, dict): src = {}
    out = {}
    def choice(k, allowed, default):
        val = src.get(k, default)
        return val if isinstance(val,(str,int,float,bool)) and val in allowed else default
    out['audio_bitrate'] = choice('audio_bitrate', BITRATES, 192)
    out['audio_channels'] = choice('audio_channels', {0,1,2}, 0)
    out['sample_rate'] = choice('sample_rate', {0,22050,44100,48000}, 0)
    out['normalize'] = bool(src.get('normalize', False))
    out['fade_in'] = bool(src.get('fade_in', False))
    out['fade_out'] = bool(src.get('fade_out', False))
    gain = src.get('gain', 0)
    out['gain'] = float(gain) if isinstance(gain, (int,float)) and not isinstance(gain,bool) and -12<=gain<=12 else 0
    start = src.get('clip_start',0)
    end = src.get('clip_end',0)
    out['clip_start'] = int(start) if isinstance(start,(int,float)) and 0<=start<=86400 else 0
    out['clip_end'] = int(end) if isinstance(end,(int,float)) and 0<=end<=86400 else 0
    if out['clip_end'] and out['clip_end'] <= out['clip_start']: out['clip_end'] = 0
    out['filename_mode'] = choice('filename_mode', FILE_MODES, 'title_id')
    out['prefix'] = str(src.get('prefix',''))[:30]
    out['suffix'] = str(src.get('suffix',''))[:30]
    out['case'] = choice('case', {'normal','lower','upper'},'normal')
    out['underscores'] = bool(src.get('underscores', False))
    out['ascii'] = bool(src.get('ascii', False))
    out['folder_group'] = choice('folder_group', SAVE_GROUPS, 'default')
    folder = str(src.get('custom_folder',''))[:60]
    out['custom_folder'] = re.sub(r'[^A-Za-z0-9_ -]', '', folder).strip()[:45] or 'MediaDock'
    out['save_as'] = bool(src.get('save_as',False))
    out['max_fps'] = choice('max_fps',{0,30,60},0)
    out['codec'] = choice('codec',{'auto','h264','vp9','av1'},'auto')
    out['extract_metadata'] = bool(src.get('extract_metadata',False))
    return out


def persist_jobs():
    # Call while holding JOB_LOCK or in a single request. No tokens/cookies stored.
    with JOB_LOCK:
        rows = [{k:v for k,v in j.items() if k in {'status','progress','created','format','url','platform','priority','filename','filesize','error','extension'}} | {'job_id':id} for id,j in list(JOBS.items())[-MAX_HISTORY:]]
    try:
        temp = STORE_FILE.with_suffix('.json.tmp')
        temp.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding='utf-8')
        temp.replace(STORE_FILE)
    except OSError:
        pass


def load_history():
    try:
        rows = json.loads(STORE_FILE.read_text(encoding='utf-8'))
        if not isinstance(rows,list): return
        for item in rows[-MAX_HISTORY:]:
            if not isinstance(item,dict) or not re.fullmatch('[a-f0-9]{32}',str(item.get('job_id',''))):continue
            ident=item['job_id'];record={k:v for k,v in item.items() if k != 'job_id'}
            if record.get('status') not in {'complete','error','cancelled'}:
                record['status']='error';record['error']='Engine was restarted; start a new download.'
            if record.get('status') == 'complete' and not any((DOWNLOADS/ident).glob('*')):
                record['status']='error';record['error']='Cached file is no longer available.'
            JOBS[ident]=record
    except (OSError,ValueError,TypeError): pass


def safe_name_part(value):
    value = str(value or '')
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', '_', value).strip(' .')
    return value[:110] or 'MediaDock'


def apply_filename(job_id: str, source: Path, platform: str) -> Path:
    ctx=JOB_CONTEXT.get(job_id,{})
    o=ctx.get('options',{})
    filename = source.stem
    title = safe_name_part(ctx.get('title') or filename)
    user = safe_name_part(ctx.get('uploader') or 'unknown')
    mode = o.get('filename_mode','title_id')
    date = datetime.datetime.now().strftime('%Y-%m-%d')
    ident = job_id[:8]
    stem = {'title':title, 'title_id':f'{title} [{ident}]', 'platform_title':f'{platform} - {title}', 'uploader_title':f'{user} - {title}', 'date_title':f'{date} - {title}'}.get(mode,title)
    stem = f"{o.get('prefix','')}{stem}{o.get('suffix','')}"
    if o.get('ascii'):
        stem=unicodedata.normalize('NFKD',stem).encode('ascii','ignore').decode('ascii') or 'MediaDock'
    if o.get('case')=='lower':stem=stem.lower()
    if o.get('case')=='upper':stem=stem.upper()
    if o.get('underscores'):stem=re.sub(r'\s+','_',stem)
    stem=safe_name_part(stem)[:120]
    if stem.upper().split('.')[0] in {'CON','PRN','NUL','AUX','COM1','LPT1','COM2','LPT2'}:stem='file_'+stem
    target=source.with_name(stem+source.suffix)
    if source != target:
        if target.exists():target=source.with_name(stem+'_'+ident+source.suffix)
        source.rename(target)
    return target


def postprocess_media(job_id: str, source: Path, kind: str, only_container=False) -> Path:
    opts=JOB_CONTEXT.get(job_id,{}).get('options',{})
    checkpoint(job_id)
    if only_container:
        target=source.with_suffix('.mkv' if kind=='mkv' else '.webm')
        command=[str(Path(ffmpeg_dir())/('ffmpeg.exe' if os.name=='nt' else 'ffmpeg')),'-hide_banner','-loglevel','error','-y','-i',str(source),'-c','copy',str(target)]
        done=subprocess.run(command,capture_output=True,text=True,timeout=600)
        if done.returncode or not target.exists(): raise ValueError('Could not remux this direct video into the requested container.')
        source.unlink(missing_ok=True)
        return target
    if kind not in AUDIO_KINDS | VIDEO_KINDS:return source
    filters=[]
    if kind in AUDIO_KINDS:
        if opts.get('normalize'):filters.append('loudnorm=I=-16:TP=-1.5:LRA=11')
        if opts.get('gain'):filters.append(f"volume={float(opts['gain'])}dB")
        if opts.get('fade_in'):filters.append('afade=t=in:st=0:d=2')
        if opts.get('fade_out') and opts.get('clip_end'):
            length=opts['clip_end']-opts.get('clip_start',0)
            if length>2:filters.append(f'afade=t=out:st={length-2}:d=2')
    start=opts.get('clip_start',0); end=opts.get('clip_end',0)
    needs_audio = bool(filters or opts.get('audio_channels') or opts.get('sample_rate'))
    if not start and not end and not needs_audio:return source
    checkpoint(job_id)
    report(job_id,status='converting',progress=98)
    target=source.with_name('edited_'+source.name)
    cmd=[str(Path(ffmpeg_dir())/('ffmpeg.exe' if os.name=='nt' else 'ffmpeg')),'-hide_banner','-loglevel','error','-y']
    if start: cmd.extend(['-ss',str(start)])
    cmd.extend(['-i',str(source)])
    if end: cmd.extend(['-t',str(end-start if start else end)])
    if kind in AUDIO_KINDS:
        cmd.extend(['-vn'])
        if filters:cmd.extend(['-af',','.join(filters)])
        if opts.get('audio_channels'):cmd.extend(['-ac',str(opts['audio_channels'])])
        if opts.get('sample_rate'):cmd.extend(['-ar',str(opts['sample_rate'])])
        if kind=='mp3':cmd.extend(['-codec:a','libmp3lame','-b:a',f"{opts.get('audio_bitrate',192)}k"])
        elif kind=='wav':cmd.extend(['-codec:a','pcm_s16le'])
        elif kind=='flac':cmd.extend(['-codec:a','flac'])
        elif kind=='opus':cmd.extend(['-codec:a','libopus'])
        elif kind in {'m4a','aac'}:cmd.extend(['-codec:a','aac','-b:a',f"{opts.get('audio_bitrate',192)}k"])
    else:
        cmd.extend(['-c','copy'])  # keyframe-aligned cuts, no quality loss
    cmd.append(str(target))
    done=subprocess.run(cmd,capture_output=True,text=True,timeout=900)
    checkpoint(job_id)
    if done.returncode or not target.exists() or target.stat().st_size<1:
        raise ValueError('Media processing failed. Check clip times and output format.')
    source.unlink(missing_ok=True)
    return target


def queue_worker():
    while True:
        next_task=None
        with JOB_LOCK:
            running=sum(j.get('status') in {'downloading','converting'} or (j.get('status')=='paused' and bool(j.get('started'))) for j in JOBS.values())
            candidates=[(id,j) for id,j in JOBS.items() if j.get('status')=='queued' and id in JOB_CONTEXT]
            if running<MAX_ACTIVE and candidates:
                ident,item=sorted(candidates,key=lambda pair:(-pair[1].get('priority',1),pair[1].get('created',0)))[0]
                item.update(status='downloading',started=True)
                next_task=(ident,JOB_CONTEXT[ident]['args'])
        if next_task:
            ident,args=next_task
            threading.Thread(target=run_job,args=(ident,*args),daemon=True).start()
        time.sleep(0.35)


load_history()
threading.Thread(target=queue_worker,daemon=True,name='MediaDockQueue').start()


@app.before_request
def safe_browser_requests():
    # Browser pages must not be able to silently start downloads via localhost.
    origin = request.headers.get('Origin')
    if origin and not (re.fullmatch(r'chrome-extension://[a-p]{32}', origin) or origin == 'http://127.0.0.1:8765'):
        abort(403)
    if request.method == 'POST' and not request.is_json:
        if request.path not in {'/api/local-audio/convert', '/api/suno/recording'}:
            abort(415)
        if not origin or not re.fullmatch(r'chrome-extension://[a-p]{32}', origin):
            abort(403)


@app.after_request
def cors_for_extension(response):
    origin = request.headers.get('Origin', '')
    if re.fullmatch(r'chrome-extension://[a-p]{32}', origin):
        response.headers['Access-Control-Allow-Origin'] = origin
        response.headers['Vary'] = 'Origin'
        response.headers['Access-Control-Allow-Headers'] = 'Content-Type'
        response.headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
    response.headers['Cache-Control'] = 'no-store'
    response.headers['X-Content-Type-Options'] = 'nosniff'
    return response


def base_opts() -> dict:
    return {
        'quiet': True, 'no_warnings': True, 'noplaylist': True, 'skip_download': True,
        'socket_timeout': 20, 'retries': 3, 'fragment_retries': 3,
        'extractor_retries': 2, 'cachedir': False, 'ignoreerrors': False,
        'playlistend': 1,
    }


def safe_error(exc: Exception) -> str:
    message = str(exc).replace('ERROR: ', '').strip()
    message = re.sub(r'[\r\n\t]+', ' ', message)
    return (message[:320] or 'Could not download this media. Try updating yt-dlp.')


def canonical_media_url(url: str) -> str:
    """Normalize the Instagram /reels/ alias to the single-reel path."""
    p = urlparse(url)
    if p.hostname in {'instagram.com', 'www.instagram.com'}:
        m = re.fullmatch(r'/reels/([\w-]+)/?', p.path)
        if m:
            return f'https://www.instagram.com/reel/{m.group(1)}/'
    return url


def read_entry(url: str) -> dict:
    with yt_dlp.YoutubeDL(base_opts()) as ydl:
        entry = ydl.extract_info(canonical_media_url(url), download=False)
    if not isinstance(entry, dict):
        raise ValueError('This media could not be analyzed.')
    if entry.get('_type') in {'playlist', 'multi_video'}:
        # Single post only. Some Instagram carousel posts yield a playlist;
        # the in-page visible-photo ZIP option handles photo galleries.
        entries = [e for e in entry.get('entries', []) if isinstance(e, dict)]
        if len(entries) == 1:
            return entries[0]
        if len(entries) > 1:
            raise ValueError('This is a multi-item post. Open a single video or use the visible photos ZIP option.')
        raise ValueError('No downloadable item was found in this post.')
    return entry


def video_heights(entry: dict) -> list[int]:
    formats = entry.get('formats') or []
    heights = set()
    for f in formats:
        if not isinstance(f, dict):
            continue
        value = f.get('height')
        codec = f.get('vcodec')
        if isinstance(value, (int, float)) and value >= 100 and codec != 'none':
            heights.add(int(value))
    if not heights and isinstance(entry.get('height'), (int, float)) and entry['height'] >= 100:
        heights.add(int(entry['height']))
    return sorted(heights, reverse=True)


def photo_from_entry(entry: dict, platform: str) -> list[str]:
    if platform not in {'pinterest', 'instagram', 'facebook'}:
        return []
    photos = []
    thumbs = entry.get('thumbnails') or []
    if entry.get('thumbnail'):
        thumbs = [*thumbs, {'url': entry['thumbnail'], 'width': 1, 'height': 1}]
    for t in sorted((x for x in thumbs if isinstance(x, dict)), key=lambda x: (x.get('width') or 0) * (x.get('height') or 0), reverse=True):
        u = t.get('url')
        if valid_image_link(u, platform) and u not in photos:
            photos.append(u)
    return photos[:1]  # Thumbnail is not treated as an album/gallery.


def instagram_og_photo(url: str) -> list[str]:
    """Best-effort image fallback for anonymous public Instagram posts.

    No credentials, account cookies, or private APIs are used.
    """
    class Parser(HTMLParser):
        def __init__(self):
            super().__init__()
            self.photo = None
        def handle_starttag(self, tag, attrs):
            if tag != 'meta' or self.photo:
                return
            props = dict(attrs)
            if props.get('property') in {'og:image', 'og:image:secure_url'}:
                candidate = props.get('content', '')
                if valid_image_link(candidate, 'instagram'):
                    self.photo = candidate
    try:
        response = requests.get(url, timeout=(6, 12), stream=True,
                                headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'},
                                allow_redirects=False)
        with response:
            if response.status_code != 200 or 'text/html' not in response.headers.get('Content-Type', ''):
                return []
            chunks, length = [], 0
            for chunk in response.iter_content(chunk_size=16384):
                length += len(chunk)
                if length > 600_000:
                    break
                chunks.append(chunk)
            parser = Parser()
            parser.feed(b''.join(chunks).decode('utf-8', errors='replace'))
            return [parser.photo] if parser.photo else []
    except (requests.RequestException, ValueError):
        return []


def title_from_link(url: str) -> str:
    p = urlparse(url)
    return f'{p.hostname.split(".")[-2].capitalize()} media {p.path.strip("/").split("/")[-1]}'


@app.route('/api/health', methods=['GET'])
def health():
    return jsonify(status='online', app='MediaDock', version='6.0.0')


@app.post('/api/info')
def info():
    body = request.get_json(silent=True) or {}
    url = body.get('url', '')
    platform = platform_for(url)
    if not platform:
        return jsonify(error='Open a YouTube, Instagram, Pinterest or Facebook video/post link.'), 400
    hints = collect_images(body.get('images'), platform)
    direct_video = direct_video_hint(body.get('video'), platform)
    entry = None
    extract_error = None
    # A visible direct CDN stream avoids some Instagram and Facebook parser failures.
    # The download itself still verifies the CDN URL and response type.
    if direct_video:
        extract_error = f'Direct MP4 stream detected in the active {platform.capitalize()} page.'
    else:
        try:
            entry = read_entry(url)
        except Exception as exc:
            extract_error = safe_error(exc)
    if entry is None and not hints and not direct_video:
        return jsonify(error=extract_error or 'This post is not publicly accessible.'), 422
    formats = entry.get('formats') or [] if entry else []
    heights = video_heights(entry or {})
    # Some combined-only formats may have no height metadata.
    has_video = (any(f.get('vcodec') not in {None, 'none'} for f in formats if isinstance(f, dict))
                 or bool(heights) or bool(direct_video))
    if not heights and direct_video and direct_video.get('height'):
        heights = [direct_video['height']]
    # yt-dlp frequently supplies only image thumbnails for a Pinterest still pin.
    photos = hints or photo_from_entry(entry or {}, platform)
    if not photos and platform == 'instagram' and not has_video:
        photos = instagram_og_photo(url)
    if not has_video and not photos:
        return jsonify(error=extract_error or 'No supported video or image found.'), 422
    return jsonify(
        platform=platform, title=(entry or {}).get('title') or title_from_link(url),
        uploader=(entry or {}).get('uploader') or (entry or {}).get('channel') or '',
        thumbnail=(entry or {}).get('thumbnail') or (photos[0] if photos else ''),
        has_video=bool(has_video), image_count=len(photos), images=photos, direct_video=direct_video,
        resolutions=[{'height': h, 'label': f'{h}p', 'note': '4K' if h == 2160 else '2K' if h == 1440 else 'Full HD' if h == 1080 else 'HD' if h == 720 else ''} for h in heights],
        warning=(f'Using the visible {platform.capitalize()} MP4 stream.' if direct_video else (extract_error if entry is None else '')),
    )


def ffmpeg_dir() -> str:
    folder = ROOT / 'tools'
    folder.mkdir(exist_ok=True)
    filename = 'ffmpeg.exe' if os.name == 'nt' else 'ffmpeg'
    target = folder / filename
    if not target.exists():
        source = Path(imageio_ffmpeg.get_ffmpeg_exe())
        shutil.copy2(source, target)
        if os.name != 'nt':
            target.chmod(target.stat().st_mode | 0o111)
    return str(folder)


def report(job_id: str, **updates):
    with JOB_LOCK:
        if job_id in JOBS:
            JOBS[job_id].update(updates)
            if JOBS[job_id].get('status') in {'complete','error','cancelled'}:
                persist_jobs()


def pretty_size(n):
    if not n: return ''
    amount = float(n)
    for unit in ['B', 'KB', 'MB', 'GB']:
        if amount < 1024 or unit == 'GB':
            return f'{amount:.1f} {unit}'
        amount /= 1024
    return ''


def progress_hook(job_id: str):
    def handle(data: dict):
        status = data.get('status')
        if status == 'downloading':
            checkpoint(job_id)
            done = data.get('downloaded_bytes') or 0
            total = data.get('total_bytes') or data.get('total_bytes_estimate') or 0
            percent = round(min(97, done / total * 100), 1) if total else 0
            report(job_id, status='downloading', progress=percent, downloaded=pretty_size(done), total=pretty_size(total), speed=pretty_size(data.get('speed')) + '/s' if data.get('speed') else '')
        elif status == 'finished':
            report(job_id, status='converting', progress=98, speed='')
    return handle


def postprocessor_hook(job_id: str):
    def handle(data: dict):
        if data.get('status') in {'started', 'processing'}:
            checkpoint(job_id)
            report(job_id, status='converting', progress=98)
    return handle


def video_format(quality: int | None, kind: str = 'mp4') -> str:
    filt=f'[height<={quality}]' if quality else ''
    if kind=='webm':
        return f'bv[ext=webm]{filt}+ba[ext=webm]/b[ext=webm]{filt}/bv{filt}+ba/b{filt}'
    return f'bv{filt}+ba/b{filt}/best{filt}'


def safe_filename(title: str) -> str:
    title = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', str(title))
    title = title.strip(' .')[:110]
    return title or 'MediaDock'


def download_image(url: str, path_stem: Path, platform: str) -> Path:
    # SSRF guard: only known image CDNs, plus re-check each redirect.
    current = url
    headers = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8'}
    for _ in range(4):
        if not valid_image_link(current, platform):
            raise ValueError('Image URL was not from the allowed image CDN.')
        with requests.get(current, headers=headers, stream=True, timeout=(10, 35), allow_redirects=False) as response:
            if response.status_code in {301, 302, 303, 307, 308}:
                from urllib.parse import urljoin
                current = urljoin(current, response.headers.get('Location', ''))
                continue
            response.raise_for_status()
            kind = response.headers.get('Content-Type', '').split(';')[0].strip().lower()
            extension = {'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/avif': '.avif'}.get(kind)
            if not extension:
                raise ValueError('Media server did not return an image (may require login).')
            size = 0
            result = path_stem.with_suffix(extension)
            with result.open('wb') as output:
                for piece in response.iter_content(chunk_size=65536):
                    if not piece:
                        continue
                    size += len(piece)
                    if size > MAX_IMAGE_BYTES:
                        result.unlink(missing_ok=True)
                        raise ValueError('One image exceeds the 30 MB safety limit.')
                    output.write(piece)
            return result
    raise ValueError('Image CDN redirected too many times.')


def download_direct_stream(job_id: str, video_url: str, folder: Path, kind: str, platform: str) -> Path:
    """Fallback for visible public MP4 assets with strict CDN and size controls.

    No cookies, credentials, login flows or protected internal endpoints are accessed.
    """
    current = video_url
    label = 'Facebook_Video' if platform == 'facebook' else 'Instagram_Reel'
    source = folder / f'{label}_source.mp4'
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36',
        'Referer': 'https://www.facebook.com/' if platform == 'facebook' else 'https://www.instagram.com/',
        'Accept': 'video/mp4,video/*;q=0.9,*/*;q=0.4',
        'Accept-Encoding': 'identity',
    }
    for _ in range(4):
        if not valid_direct_video_url(current, platform):
            raise ValueError('The video CDN URL is not allowed or has expired.')
        with requests.get(current, stream=True, timeout=(12, 45), allow_redirects=False, headers=headers) as response:
            if response.status_code in {301, 302, 303, 307, 308}:
                from urllib.parse import urljoin
                current = urljoin(current, response.headers.get('Location', ''))
                continue
            if response.status_code in {401, 403, 404}:
                raise ValueError(f'{platform.capitalize()} video stream expired or requires login. Refresh and retry.')
            response.raise_for_status()
            mime = response.headers.get('Content-Type', '').split(';')[0].lower().strip()
            if mime not in {'video/mp4', 'video/quicktime', 'video/x-m4v', 'application/octet-stream'}:
                raise ValueError('The CDN did not return MP4 video. Open the Reel again and retry.')
            total_text = response.headers.get('Content-Length', '')
            total = int(total_text) if total_text.isdigit() else 0
            if total > MAX_VIDEO_BYTES:
                raise ValueError('This media is larger than the 1.2 GB safety limit.')
            size = 0
            with source.open('wb') as target:
                for chunk in response.iter_content(chunk_size=131072):
                    checkpoint(job_id)
                    if not chunk:
                        continue
                    size += len(chunk)
                    if size > MAX_VIDEO_BYTES:
                        raise ValueError('Video exceeds the 1.2 GB safety limit.')
                    target.write(chunk)
                    report(job_id, status='downloading', downloaded=pretty_size(size), total=pretty_size(total),
                           progress=round(min(97, size / total * 97), 1) if total else 0)
            if size < 1024:
                raise ValueError('The CDN returned an incomplete video stream.')
            if kind in VIDEO_KINDS:
                result = folder / f'{label}.mp4'
                source.rename(result)
                if kind != 'mp4':
                    return postprocess_media(job_id, result, kind, only_container=True)
                return result
            report(job_id, status='converting', progress=98)
            target = folder / f'{label}.{kind}'
            ffmpeg = Path(ffmpeg_dir()) / ('ffmpeg.exe' if os.name == 'nt' else 'ffmpeg')
            command = [str(ffmpeg), '-hide_banner', '-loglevel', 'error', '-y', '-i', str(source), '-vn']
            if kind == 'mp3':
                command += ['-acodec', 'libmp3lame', '-b:a', f"{JOB_CONTEXT.get(job_id,{}).get('options',{}).get('audio_bitrate',192)}k"]
            elif kind == 'wav':
                command += ['-acodec', 'pcm_s16le']
            elif kind == 'flac':
                command += ['-acodec', 'flac']
            elif kind == 'opus':
                command += ['-acodec', 'libopus']
            elif kind == 'aac':
                command += ['-acodec', 'aac']
            elif kind == 'm4a':
                command += ['-acodec', 'aac']
            command.append(str(target))
            completed = subprocess.run(command, capture_output=True, text=True, timeout=600)
            if completed.returncode != 0 or not target.is_file() or target.stat().st_size == 0:
                raise ValueError('Could not extract audio. The Reel may not have an audio track.')
            source.unlink(missing_ok=True)
            return target
    raise ValueError('The media CDN redirected the video too many times.')


def run_job(job_id: str, url: str, platform: str, kind: str, height: int | None, images: list[str], video: dict | None):
    folder = DOWNLOADS / job_id
    folder.mkdir(parents=True, exist_ok=True)
    try:
        report(job_id, status='downloading', progress=0, started=True)
        checkpoint(job_id)
        if kind in {'image', 'images_zip'}:
            if not images:
                raise ValueError('No images available. Open the post and refresh the list.')
            targets = images[:1] if kind == 'image' else images
            saved = []
            for index, link in enumerate(targets, start=1):
                checkpoint(job_id)
                report(job_id, progress=(index - 1) / len(targets) * 90)
                saved.append(download_image(link, folder / f'Image_{index:02d}', platform))
            if kind == 'images_zip':
                result = folder / 'MediaDock_Images.zip'
                with zipfile.ZipFile(result, 'w', zipfile.ZIP_DEFLATED) as z:
                    for p in saved:
                        z.write(p, arcname=p.name)
            else:
                result = saved[0]
        else:
            opts = base_opts()
            advanced=JOB_CONTEXT.get(job_id,{}).get('options',{})
            if advanced.get('max_fps'):
                opts['format_sort']=[f"fps:{advanced['max_fps']}"]
            if advanced.get('codec')!='auto' and advanced.get('codec'):
                opts.setdefault('format_sort', []).append({'h264':'vcodec:h264','vp9':'vcodec:vp9','av1':'vcodec:av01'}[advanced['codec']])
            opts.update({
                'skip_download': False,
                'format': video_format(height,kind) if kind in VIDEO_KINDS else 'bestaudio/best',
                'outtmpl': str(folder / '%(title).110B [%(id)s].%(ext)s'),
                'windowsfilenames': True,
                'ffmpeg_location': ffmpeg_dir(),
                'merge_output_format': kind if kind in VIDEO_KINDS else 'mp4',
                'concurrent_fragment_downloads': 3,
                'progress_hooks': [progress_hook(job_id)],
                'postprocessor_hooks': [postprocessor_hook(job_id)],
            })
            if kind in VIDEO_KINDS:
                opts['postprocessors'] = [{'key': 'FFmpegVideoRemuxer', 'preferedformat': kind}]
            else:
                opts['postprocessors'] = [{'key': 'FFmpegExtractAudio', 'preferredcodec': kind, 'preferredquality': str(JOB_CONTEXT.get(job_id, {}).get('options', {}).get('audio_bitrate', 192)) if kind in {'mp3','aac','m4a','opus'} else '0'}]
            direct_error = None
            result = None
            if platform in {'instagram', 'facebook'} and video and valid_direct_video_url(video['url'], platform):
                try:
                    result = download_direct_stream(job_id, video['url'], folder, kind, platform)
                except JobCanceled:
                    raise
                except Exception as exc:
                    direct_error = safe_error(exc)
            if result is None:
                report(job_id, status='downloading', progress=0)
                try:
                    with yt_dlp.YoutubeDL(opts) as ydl:
                        ydl.extract_info(canonical_media_url(url), download=True)
                    ext = '.' + kind
                    choices = [p for p in folder.iterdir() if p.is_file() and p.suffix.lower() == ext]
                    if not choices:
                        raise RuntimeError(f'No {kind.upper()} output was produced. Try a different format or update yt-dlp.')
                    result = max(choices, key=lambda p: p.stat().st_size)
                except Exception as exc:
                    if direct_error:
                        raise RuntimeError(f'Direct MP4 source failed: {direct_error} | Extractor also failed: {safe_error(exc)}') from exc
                    raise
        checkpoint(job_id)
        result = postprocess_media(job_id, result, kind)
        checkpoint(job_id)
        result = apply_filename(job_id, result, platform)
        report(job_id, status='complete', progress=100, filename=result.name,
               filesize=pretty_size(result.stat().st_size), extension=result.suffix.lower())
    except JobCanceled:
        report(job_id, status='cancelled', error='Cancelled by user.')
    except Exception as exc:
        message = safe_error(exc)
        if platform == 'instagram' and any(term in message.lower() for term in ('empty media response', 'login required', 'rate-limit', 'http error 404')):
            message += ' Instagram blocked the anonymous extractor. Open the Reel in Chrome, refresh and retry; then update yt-dlp. Some Reels cannot be downloaded without account access.'
        if platform == 'facebook' and any(term in message.lower() for term in ('cannot parse data', 'no video formats', 'login', 'http error 403', 'http error 404')):
            message += ' Facebook may be restricting extraction. Open the public video/reel in Chrome and press Refresh, or update yt-dlp. Private or protected content is unsupported.'
        report(job_id, status='error', error=message[:620])


@app.post('/api/download')
def begin():
    body = request.get_json(silent=True) or {}
    url = body.get('url', '')
    platform = platform_for(url)
    if not platform:
        return jsonify(error='Invalid supported media URL.'), 400
    kind = body.get('kind', 'mp4')
    if kind not in MEDIA_KINDS:
        return jsonify(error='Invalid media format.'), 400
    images = collect_images(body.get('images'), platform)
    video = direct_video_hint(body.get('video'), platform)
    if kind in {'image', 'images_zip'} and not images:
        return jsonify(error='No available photo URLs. Analyze this post first.'), 400
    height = body.get('height', 'best')
    if height == 'best':
        height = None
    elif not isinstance(height, int) or isinstance(height, bool) or not 100 <= height <= 10000:
        return jsonify(error='Invalid video resolution.'), 400
    with JOB_LOCK:
        if len([j for j in JOBS.values() if j['status'] == 'queued']) >= 60:
            return jsonify(error='Download queue is full. Retry later.'), 429
        job_id = uuid.uuid4().hex
        JOBS[job_id] = {'status': 'queued', 'progress': 0, 'created': time.time(), 'format': kind, 'url': url, 'platform': platform, 'priority': 1}
        JOB_CONTEXT[job_id] = {'args':(url, platform, kind, height, images, video), 'options':validate_options(body.get('options')), 'title':body.get('title',''), 'uploader':body.get('uploader','')}
        CONTROL[job_id] = {'pause':threading.Event(), 'cancel':threading.Event()}
    persist_jobs()
    return jsonify(job_id=job_id)


@app.get('/api/status/<job_id>')
def status(job_id):
    if not re.fullmatch(r'[a-f0-9]{32}', job_id): abort(404)
    with JOB_LOCK:
        job = JOBS.get(job_id)
        if not job: abort(404)
        return jsonify({k: v for k, v in job.items() if k != 'created'})


@app.get('/api/file/<job_id>')
def serve_file(job_id):
    if not re.fullmatch(r'[a-f0-9]{32}', job_id): abort(404)
    with JOB_LOCK:
        job = JOBS.get(job_id)
        if not job or job.get('status') != 'complete': abort(404)
        filename = job['filename']
    # File choice originates from our own filenames; path traversal is still rejected.
    path = DOWNLOADS / job_id / filename
    if path.parent != DOWNLOADS / job_id or not path.is_file(): abort(404)
    return send_file(path, as_attachment=True, download_name=filename)




@app.get('/api/jobs')
def list_jobs():
    with JOB_LOCK:
        rows=[{**j,'job_id':id,'can_retry':id in JOB_CONTEXT,'title':str(JOB_CONTEXT.get(id,{}).get('title') or '')[:180]} for id,j in JOBS.items()]
    rows.sort(key=lambda j:j['created'],reverse=True)
    return jsonify(jobs=rows[:MAX_HISTORY],active=sum(r['status'] in {'queued','downloading','converting','paused'} for r in rows))


@app.post('/api/jobs/<job_id>/control')
def control_job(job_id):
    if not re.fullmatch(r'[a-f0-9]{32}',job_id):abort(404)
    data=request.get_json(silent=True) or {}
    action=data.get('action')
    with JOB_LOCK:
        job=JOBS.get(job_id)
        if not job:abort(404)
        state=job.get('status')
        control=CONTROL.get(job_id)
        if action=='pause' and control and state in {'queued','downloading'}:
            control['pause'].set()
            if state=='queued':job['status']='paused'
        elif action=='resume' and control and state=='paused':
            control['pause'].clear()
            if not job.get('started'):job['status']='queued'
            else:job['status']='downloading'
        elif action=='cancel' and state in {'queued','downloading','converting','paused'}:
            if control:control['cancel'].set();control['pause'].clear()
            if state=='queued' or (state=='paused' and not job.get('started')):job['status']='cancelled'
        elif action in {'high','normal','low'} and state in {'queued','paused'}:
            job['priority']={'high':2,'normal':1,'low':0}[action]
        elif action=='remove' and state in {'complete','error','cancelled'}:
            JOBS.pop(job_id,None);JOB_CONTEXT.pop(job_id,None);CONTROL.pop(job_id,None)
        elif action=='retry' and state in {'error','cancelled'} and job_id in JOB_CONTEXT:
            job.update(status='queued',progress=0,started=False,error='',created=time.time())
            for field in ('downloaded','speed','filesize','total'): job.pop(field,None)
            CONTROL[job_id]={'pause':threading.Event(),'cancel':threading.Event()}
        else:
            return jsonify(error='Action is not available for this job state.'),409
        persist_jobs()
    return jsonify(ok=True)


@app.post('/api/history/clear')
def clear_history():
    data=request.get_json(silent=True) or {}
    which=data.get('which')
    if which not in {'completed','errors','all_finished'}:return jsonify(error='Invalid history filter.'),400
    statuses={'completed':{'complete'},'errors':{'error','cancelled'},'all_finished':{'complete','error','cancelled'}}[which]
    with JOB_LOCK:
        identifiers=[id for id,j in JOBS.items() if j.get('status') in statuses]
        for ident in identifiers:
            JOBS.pop(ident,None);JOB_CONTEXT.pop(ident,None);CONTROL.pop(ident,None)
        persist_jobs()
    return jsonify(removed=len(identifiers),removed_ids=identifiers)


@app.post('/api/batch')
def batch_download():
    data=request.get_json(silent=True) or {}
    urls=data.get('urls',[])
    if not isinstance(urls,list) or len(urls)>MAX_BATCH or not urls:return jsonify(error='Use 1–20 URLs.'),400
    kind=data.get('kind','mp4')
    if kind not in MEDIA_KINDS:return jsonify(error='Unsupported output format.'),400
    height=data.get('height','best')
    if height=='best':height=None
    elif isinstance(height,str) and height.isdigit():height=int(height)
    if height is not None and (not isinstance(height,int) or isinstance(height,bool) or not 100<=height<=10000):
        return jsonify(error='Invalid batch quality.'),400
    unique=[];invalid=[]
    for link in urls:
        if platform_for(link):
            if link not in unique:unique.append(link)
        else:invalid.append(str(link)[:100])
    if not unique:return jsonify(error='No supported public media URLs.',invalid=invalid),400
    opts=validate_options(data.get('options'))
    created=[]
    with JOB_LOCK:
        queued=sum(j['status']=='queued' for j in JOBS.values())
        if queued+len(unique)>60:return jsonify(error='Download queue is full.'),429
        for url in unique:
            platform=platform_for(url)
            ident=uuid.uuid4().hex
            JOBS[ident]={'status':'queued','progress':0,'created':time.time(),'format':kind,'url':url,'platform':platform,'priority':1}
            JOB_CONTEXT[ident]={'args':(url,platform,kind,height,[],None),'options':opts,'title':'','uploader':''}
            CONTROL[ident]={'pause':threading.Event(),'cancel':threading.Event()}
            created.append(ident)
        persist_jobs()
    return jsonify(job_ids=created,urls=unique,queued=len(created),invalid=invalid,duplicates=len(urls)-len(unique)-len(invalid))


@app.get('/api/stats')
def stats():
    with JOB_LOCK:
        counts=dict(collections.Counter(j.get('status','unknown') for j in JOBS.values()))
        per_site=dict(collections.Counter(j.get('platform','other') for j in JOBS.values()))
        formats=dict(collections.Counter(j.get('format','other') for j in JOBS.values()))
    return jsonify(statuses=counts,platforms=per_site,formats=formats,total=sum(counts.values()),max_concurrent=MAX_ACTIVE)


@app.post('/api/local-audio/convert')
def convert_local_audio():
    # Only processes files explicitly selected by the user in an extension page.
    if request.content_length is None or request.content_length > MAX_LOCAL_AUDIO_BYTES + 2 * 1024 * 1024:
        return jsonify(error='Select an audio file smaller than 90 MB.'), 413
    uploaded = request.files.get('audio')
    kind = request.form.get('format', 'mp3').lower()
    bitrate = request.form.get('bitrate', '192')
    if kind not in {'mp3','wav'} or bitrate not in {'128','192','256','320'}:
        return jsonify(error='Invalid output settings.'), 400
    if not uploaded or not uploaded.filename:
        return jsonify(error='Choose an audio file.'), 400
    ext = Path(uploaded.filename).suffix.lower()
    if ext not in LOCAL_AUDIO_EXTENSIONS:
        return jsonify(error='Supported input: MP3, WAV, M4A, FLAC, OGG, Opus, AAC or WebM.'), 400
    token = uuid.uuid4().hex
    stem = re.sub(r'[^\w .()\-]+', '_', Path(uploaded.filename).stem, flags=re.UNICODE).strip(' ._')[:80] or 'audio'
    target_dir = DOWNLOADS / 'converted'
    target_dir.mkdir(exist_ok=True)
    target = target_dir / f'{token}.{kind}'
    try:
        with tempfile.TemporaryDirectory(prefix='md_convert_') as temp:
            source = Path(temp) / ('source' + ext)
            uploaded.save(str(source))
            if source.stat().st_size > MAX_LOCAL_AUDIO_BYTES:
                return jsonify(error='Audio file exceeds the 90 MB limit.'), 413
            ff = imageio_ffmpeg.get_ffmpeg_exe()
            params = ['-y','-nostdin','-hide_banner','-loglevel','error','-i',str(source),'-vn']
            if kind == 'mp3':
                params += ['-codec:a','libmp3lame','-b:a',bitrate+'k','-map_metadata','0',str(target)]
            else:
                params += ['-codec:a','pcm_s16le','-ar','44100','-map_metadata','0',str(target)]
            run = subprocess.run([ff, *params], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=200, check=False)
            if run.returncode != 0 or not target.exists() or target.stat().st_size == 0:
                raise ValueError('Could not convert this file. The file may be corrupt or unsupported.')
        LOCAL_CONVERSIONS[token] = {'path': target, 'filename':stem+'.'+kind, 'created':time.time()}
        # Cleanup prior files after 2 hours; no large archival store of inputs.
        for old, item in list(LOCAL_CONVERSIONS.items()):
            if time.time()-item['created']>7200:
                try: item['path'].unlink(missing_ok=True)
                except OSError: pass
                LOCAL_CONVERSIONS.pop(old,None)
        return jsonify(ok=True,download_url=f'/api/local-audio/file/{token}',filename=stem+'.'+kind,size=target.stat().st_size)
    except (subprocess.TimeoutExpired, ValueError, OSError) as exc:
        target.unlink(missing_ok=True)
        return jsonify(error='Audio conversion failed: '+str(exc)[:180]), 422


@app.get('/api/local-audio/file/<token>')
def download_local_conversion(token):
    if not re.fullmatch(r'[a-f0-9]{32}', token): abort(404)
    item=LOCAL_CONVERSIONS.get(token)
    if not item or not item['path'].is_file(): abort(404)
    return send_file(item['path'],as_attachment=True,download_name=item['filename'])


@app.get('/')
def home():
    return send_file(ROOT / 'ready.html', mimetype='text/html')


if __name__ == '__main__':
    print('\nMediaDock engine: http://127.0.0.1:8765')
    print('Local downloads cache: ' + str(DOWNLOADS))
    print('Keep this window open. Use Ctrl+C to quit.\n')
    if os.environ.get('MEDIADOCK_NO_BROWSER') != '1':
        threading.Timer(1.5, lambda: webbrowser.open('http://127.0.0.1:8765')).start()
    app.run(host='127.0.0.1', port=8765, debug=False, threaded=True)
