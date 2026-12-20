"""Convert a user-initiated Chrome tab audio recording to MP3 or WAV locally.

The recording arrives from the bundled Chrome extension via localhost. This module
never looks up Suno media URLs and never decrypts, replays or accesses private content.
"""
from __future__ import annotations

import re
import subprocess
import tempfile
import threading
import time
import uuid
from pathlib import Path

from flask import jsonify, request, abort, send_file
import imageio_ffmpeg

MAX_WEBM_BYTES = 180 * 1024 * 1024
MAX_FORM_BYTES = MAX_WEBM_BYTES + 3 * 1024 * 1024
TTL_SECONDS = 3 * 60 * 60
LOCK = threading.RLock()
RECORDINGS = {}


def clean_title(value):
    """Safe filename independent of Chrome tab titles or untrusted form inputs."""
    value = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', ' ', str(value or ''), flags=re.UNICODE)
    value = re.sub(r'\s+', ' ', value).strip(' ._-')
    return (value[:85] or 'Suno Recording')


def cleanup_records():
    with LOCK:
        for token, item in list(RECORDINGS.items()):
            if time.time() - item['at'] > TTL_SECONDS:
                try:
                    item['path'].unlink(missing_ok=True)
                except OSError:
                    pass
                RECORDINGS.pop(token, None)


def convert_audio(source: Path, target: Path, kind: str):
    """FFmpeg converts tab-captured WebM/Opus audio to chosen output."""
    if kind not in {'mp3', 'wav'}:
        raise ValueError('Choose MP3 or WAV.')
    ff = imageio_ffmpeg.get_ffmpeg_exe()
    args = [ff, '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
            '-i', str(source), '-map', '0:a:0', '-vn']
    if kind == 'mp3':
        args += ['-codec:a', 'libmp3lame', '-b:a', '256k']
    else:
        args += ['-codec:a', 'pcm_s16le', '-ar', '44100', '-ac', '2']
    args.append(str(target))
    done = subprocess.run(args, capture_output=True, check=False, timeout=300)
    if done.returncode or not target.is_file() or target.stat().st_size < 200:
        detail = done.stderr.decode('utf-8', 'replace').strip()[-240:]
        raise ValueError('FFmpeg could not convert the recording. ' + detail)


def register_suno_recorder(app, download_root: Path):
    directory = Path(download_root) / 'suno_tab_recordings'
    directory.mkdir(parents=True, exist_ok=True)

    @app.post('/api/suno/recording')
    def upload_suno_recording():
        # app.py enforces extension Origin, including for this multipart endpoint.
        origin = request.headers.get('Origin', '')
        if not re.fullmatch(r'chrome-extension://[a-p]{32}', origin):
            return jsonify(error='Only the installed MediaDock extension can upload recordings.'), 403
        if request.content_length is None or request.content_length > MAX_FORM_BYTES:
            return jsonify(error='Recording is too large (180 MB maximum).'), 413
        kind = request.form.get('format', 'mp3').lower()
        if kind not in {'mp3', 'wav'}:
            return jsonify(error='Choose MP3 or WAV.'), 400
        file = request.files.get('audio')
        if not file or not file.filename or not file.filename.lower().endswith('.webm'):
            return jsonify(error='Expected a recorded WebM audio file.'), 400
        name = clean_title(request.form.get('title', 'Suno Recording'))
        token = uuid.uuid4().hex
        output = directory / (token + '.' + kind)
        try:
            with tempfile.TemporaryDirectory(prefix='md_suno_capture_') as temp:
                source = Path(temp) / 'capture.webm'
                file.save(source)
                if source.stat().st_size < 120 or source.stat().st_size > MAX_WEBM_BYTES:
                    raise ValueError('Recorded audio is empty or too large.')
                with source.open('rb') as handle:
                    if handle.read(4) != b'\x1a\x45\xdf\xa3':
                        raise ValueError('The recording is not a WebM media container.')
                convert_audio(source, output, kind)
            with LOCK:
                RECORDINGS[token] = {'path': output, 'name': name + '.' + kind,
                                     'at': time.time()}
            cleanup_records()
            return jsonify(ok=True,token=token,filename=name + '.' + kind,
                           file_url='/api/suno/recording/file/'+token,
                           bytes=output.stat().st_size)
        except (ValueError, subprocess.TimeoutExpired, OSError) as exc:
            output.unlink(missing_ok=True)
            return jsonify(error=str(exc)[:310]), 422

    @app.get('/api/suno/recording/file/<token>')
    def download_suno_recording(token):
        if not re.fullmatch('[a-f0-9]{32}', token): abort(404)
        with LOCK:
            item = RECORDINGS.get(token)
            if not item or not item['path'].is_file(): abort(404)
            return send_file(item['path'], as_attachment=True, download_name=item['name'])
