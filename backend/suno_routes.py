"""MediaDock Suno public playback downloader Flask routes, 127.0.0.1 only."""
from __future__ import annotations
import threading
import subprocess
import time
import uuid
from pathlib import Path
from dataclasses import asdict
from flask import jsonify,request,abort,send_file
import imageio_ffmpeg
from suno_playback import find_playback, stream_to_file, PlaybackUnavailable, AccessDenied, sanitize_title
from suno_direct import normalize_page

LOCK=threading.RLock()
JOBS={}
SELECTION={}
KINDS={'original','mp3','wav'}
ACTIVE_LIMIT=2

def register_suno(app, download_root:Path):
    def update(jid, **changes):
        with LOCK:
            if jid in JOBS:JOBS[jid].update(changes)
    def do_download(jid,item,kind):
        job_dir=download_root/jid
        job_dir.mkdir(parents=True,exist_ok=True)
        try:
            update(jid,status='downloading',progress=2)
            src=job_dir/('source.mp4' if item.video_source else 'source.m4a')
            def onprogress(done,total):
                if total:update(jid,progress=min(75,3+int(72*done/total)))
                else:update(jid,progress=min(70,3+int(68*done/(100*1024*1024))))
            stream_to_file(item.source,item.clip_id,item.encrypted,src,progress=onprogress)
            update(jid,status='converting',progress=82)
            output=job_dir/(sanitize_title(item.title)+('.m4a' if kind=='original' else '.'+kind))
            ff=imageio_ffmpeg.get_ffmpeg_exe()
            if kind=='original':
                if src.open('rb').read(12)[4:8] != b'ftyp':
                    raise PlaybackUnavailable('Source file is not a valid MP4/M4A container.')
                if item.video_source:
                    # Extract the already-published AAC track without re-encoding.
                    # Never rename a video file to .m4a without demuxing audio.
                    command=[ff,'-nostdin','-y','-hide_banner','-loglevel','error',
                             '-i',str(src),'-map','0:a:0','-vn','-c:a','copy',str(output)]
                    finished=subprocess.run(command,capture_output=True,timeout=360)
                    if finished.returncode or not output.is_file() or output.stat().st_size<1000:
                        detail=finished.stderr.decode('utf-8','replace')[-250:]
                        raise PlaybackUnavailable('MP4 contained no compatible audio track. '+detail)
                    src.unlink(missing_ok=True)
                else:
                    # Save a playable public original M4A with no conversion.
                    src.replace(output)
            else:
                command=[ff,'-nostdin','-y','-hide_banner','-loglevel','error','-i',str(src),'-map','0:a:0','-vn']
                if kind=='mp3':command+=['-codec:a','libmp3lame','-b:a','320k','-ar','44100']
                if kind=='wav':command+=['-codec:a','pcm_s16le','-ar','44100','-ac','2']
                command.append(str(output))
                finished=subprocess.run(command,capture_output=True,timeout=360)
                if finished.returncode or not output.is_file() or output.stat().st_size<1000:
                    detail=finished.stderr.decode('utf-8','replace')[-250:]
                    raise PlaybackUnavailable('Audio conversion failed. '+detail)
                src.unlink(missing_ok=True)
            update(jid,status='complete',progress=100,filename=output.name)
        except (PlaybackUnavailable,AccessDenied,ValueError, OSError, subprocess.TimeoutExpired) as exc:
            update(jid,status='error',progress=0,error=str(exc)[:280])
        except Exception:
            update(jid,status='error',progress=0,error='Unexpected playback error. Review backend console.')

    @app.post('/api/suno/info')
    def suno_info():
        data=request.get_json(silent=True) or {}
        try:
            item=find_playback(data.get('url',''))
        except PlaybackUnavailable as exc:return jsonify(error=str(exc)),422
        # Do not return stream authorization keys or cookies.
        return jsonify({'title':item.title,'source':item.source,
                        'encrypted':item.encrypted,'format':item.extension,
                        'clip_id':item.clip_id,'method':('public MP4 audio extraction' if item.video_source else 'public playback'), 'video_source':item.video_source})

    @app.post('/api/suno/start')
    def suno_start():
        data=request.get_json(silent=True) or {}
        kind=data.get('kind')
        if kind not in KINDS:return jsonify(error='Choose Original M4A, MP3 or WAV.'),400
        url=normalize_page(data.get('url',''))
        if not url:return jsonify(error='Paste a public Suno song or Hook link.'),400
        try:
            item=find_playback(url)
        except PlaybackUnavailable as exc:return jsonify(error=str(exc)),422
        # Never trust the media URL provided by a content script. The local backend
        # fetches verified Suno metadata itself and chooses the stream.
        with LOCK:
            for key,value in list(JOBS.items()):
                if time.time()-value['created']>3600:JOBS.pop(key,None)
            if sum(v['status'] in {'downloading','converting'} for v in JOBS.values())>=ACTIVE_LIMIT:
                return jsonify(error='Two Suno downloads are already active.'),429
            jid=uuid.uuid4().hex
            JOBS[jid]={'created':time.time(),'status':'queued','progress':0,'filename':None,'error':None}
        threading.Thread(target=do_download,args=(jid,item,kind),daemon=True).start()
        return jsonify(job_id=jid)

    @app.get('/api/suno/status/<jid>')
    def suno_status(jid):
        if not re_id(jid):abort(404)
        with LOCK:
            job=JOBS.get(jid)
            if not job:abort(404)
            return jsonify({k:v for k,v in job.items() if k!='created'})

    @app.get('/api/suno/file/<jid>')
    def suno_file(jid):
        if not re_id(jid):abort(404)
        with LOCK:
            job=JOBS.get(jid)
            if not job or job['status']!='complete':abort(404)
            name=job['filename']
        dst=download_root/jid/name
        if not dst.is_file() or dst.parent!=(download_root/jid):abort(404)
        return send_file(dst,as_attachment=True,download_name=name)

def re_id(value):
    return len(value)==32 and all(x in '0123456789abcdef' for x in value)
