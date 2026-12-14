# Short-video builder

`make_short.py` builds a 1080×1920 Reel/TikTok/Short in the standard layout
(`docs/playbooks/social-video.md`): caption box above a phone-shaped frame showing the whole screen
recording, crossfades, an end card and music.

- Clips: raw vertical screen recordings in `clips/` (1170×2532 or the same proportions).
- Config: `shorts.json` (see `shorts.example.json`): scenes with clip, in/out seconds, slot length and
  caption; the end card's lines and link; the disclosure (`footer`).
- Music: a licensed track at `music.mp3` or `SHORTS_MUSIC`. Never commit music or recordings.
- Output: `out/<name>.mp4`. Send it to the owner to watch on a phone before posting.

Needs Python 3 with Pillow, ffmpeg, and the Inter font.
