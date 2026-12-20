"""Local, safe Suno public-source diagnostics. Never requests passwords or tokens."""
from __future__ import annotations
from urllib.parse import urlparse
from suno_direct import normalize_page
from suno_playback import find_playback, PlaybackUnavailable

print('MediaDock Suno diagnostics (public files only)')
print('Nothing is uploaded to a third-party downloader website.\n')
url=input('Paste a public Suno song/share URL: ').strip()
if not normalize_page(url):
    print('\nINVALID URL: Use suno.com/song/..., suno.com/s/..., or suno.com/hook/...')
else:
    try:
        item=find_playback(url)
        print('\nSOURCE FOUND')
        print('Song:',item.title)
        print('Method:', 'public MP4 audio extraction' if item.video_source else 'other Suno media')
        print('Host:',urlparse(item.source).hostname)
        print('Requires protected-stream keys:',item.encrypted)
        print('Available target formats: Original M4A / MP3 / WAV (processing may still fail)')
    except PlaybackUnavailable as e:
        print('\nPUBLIC SOURCE UNAVAILABLE')
        print(str(e))
        print('This tool cannot confirm how UseSuno accesses this specific song.')
print('\nCopy the result if you need help troubleshooting.')
