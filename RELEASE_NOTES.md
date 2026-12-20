# MediaDock Pro 6.0

The toolbar, on-page downloader, dashboard, gallery, Suno panel and audio converter now share a visual system. Use the theme button or Preferences to switch appearance. Preferences also has separate controls for the scanner and media buttons.

## Changes from 5.2

- Queue status cards act as filters. The history menu contains export and cleanup actions.
- Batch requests send the selected resolution to the local engine. Audio-only formats hide or disable video resolution.
- The on-page keyboard shortcut toggles the panel. Changing the link clears the previous media selection.
- Pausing a waiting job no longer consumes a transfer slot. Cancelling a job paused before it starts closes it immediately.
- Background tracking serializes queue updates and coalesces simultaneous save requests for a single job.
- Suno uses separate download and recording views. The pinned toolbar icon starts capture on a Suno tab. Check the REC badge before playback.
- The installer creates a fresh Python environment. The package excludes previous sessions, virtual environments, cached executables, download history and duplicate source folders.

## Scope of testing

Local tests covered queue actions, batch quality, Chrome message handling with test doubles, UI states with simulated elements, archive integrity, and real WebM-to-MP3/WAV conversion using FFmpeg. A Windows installation, native Chrome toolbar capture, visual rendering and live third-party downloads remain unverified.

The interface uses Inter and Lucide. Licenses are in the extension's fonts and icons directories.
