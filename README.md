# MediaDock Pro

A Chrome extension and local Windows companion for scanning page media, organizing downloads and converting audio. Version 6.0.0 uses Chrome Manifest V3.

[বাংলা ইনস্টলেশন গাইড](QUICK_START_BN.txt) · [Release notes and test coverage](RELEASE_NOTES.md)

## Getting started on Windows

1. Download the repository ZIP from **Code → Download ZIP**, extract it, and keep the folder in a permanent location.
2. Install Python 3.11 or later and Chrome 116 or later. Run `START_MEDIADOCK_WINDOWS.bat`. The first launch needs an internet connection to install the Python dependencies.
3. Keep the terminal open. In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the `chrome_extension` folder containing `manifest.json`.
4. Pin MediaDock and reload any open media tabs. Press **Alt + Shift + M** for the dashboard.

## Tools

| Task | Where to start |
| --- | --- |
| Scan images and direct video links | Select **Scan this page**. The scanner works without the local engine. |
| Queue up to 20 links | Open **Downloads → Add links**. Choose a format and, for videos, a resolution. |
| Convert a local audio file | Select **Audio converter** and choose an MP3 or WAV output. |
| Record authorized Suno playback | Select the format under **Suno audio → Record**. On a Suno tab the pinned toolbar icon starts audio capture. Wait for **REC**, play the song, then choose **Stop & save**. |

## Privacy and local files

The scanner has access to HTTP and HTTPS pages. Previews contact media hosts. The local engine listens on `127.0.0.1:8765`. Chrome stores preferences and the engine keeps job history and cached files on the computer. Use only media you own or have permission to save.

Keep personal downloads, job history, credentials and virtual environments out of commits. Review the files before uploading through a browser. The repository includes the licenses for [Inter](chrome_extension/fonts/OFL.txt) and [Lucide](chrome_extension/icons/LUCIDE-LICENSE.txt).

## Testing status

Local queue tests and FFmpeg conversions passed. Windows setup, live-site downloads, native toolbar recording and visual rendering still need verification.
