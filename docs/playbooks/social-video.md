# Social videos (Reels, TikTok, Shorts)

How LifePortal's own short videos are laid out and labelled. Read this before making or editing one.

## What we say (owner, 2026-12-16)

LifePortal is **social media that makes you healthier** (the store tagline, LP-254): a social
network you use for tracking and logging food and training for free, and share with friends,
instead of feeds built to keep you scrolling. This is why the founder built it, and our videos lead
with it; food, training and the AI coach are what you do there.

- Free: logging, tracking and sharing, and they stay free. Plus pays for the AI (the head coach,
  more meal photos) and keeps the rest free. Never call the AI coach free.
- Don't name or show other social networks or other people's posts; say "endless scrolling", not
  a brand.
- Don't imply a big community while there are few people on it: "share with your friends", not
  "join thousands".
- No weight-loss or medical promises; the AI's calories are estimates.

## Safe zones (owner, 2026-12-14)

Reels, TikTok and Shorts play full screen and draw their own interface over the video. Measured on
iPhone screenshots of our own Reels in TikTok and Instagram, keep **every word, the app and every
disclosure** inside **x 110–880, y 230–1575** of a 1080×1920 frame:

| Area | Covered by |
|---|---|
| Top ~230 px | Status bar, Dynamic Island, the app's search, back and camera buttons |
| Bottom ~360 px | Account name and photo, the caption, labels, progress bar |
| Right ~200 px | Like, comment, repost, share and save buttons (and a little side crop) |
| Left ~110 px | Side crop on tall phones |

Don't leave the band between y 1440 and 1560 empty either: on TikTok it shows as a gap above the
caption. The first three Reels (December 2026) were remade twice: first because the caption sat
under the Dynamic Island and the bottom was covered, then because the fix cropped the app into a
short window and laid our captions over the recording.

## Layout we use: the standard (owner, 2026-12-14)

**This is the layout for every LifePortal Reel, TikTok and Short from now on** (owner: "keep this
layout and always use this"). Build them with `tools/social-video/make_short.py`, which has these
sizes built in; change them only with a new mock-up checked against both apps and the owner's yes.


- **Captions go above the phone and never over the recording.** One or two lines (44 px, bold) in a
  dark box at most 700 px wide, ending 16 px above the phone, and never above y ~315: TikTok's
  "Following · For You" tabs and its "Story" pill sit down to there.
- **The app is shown whole, in a phone-shaped frame with the recording's own proportions**
  (1170:2532), never cropped into a short rectangle: 540×1170 at y 503–1673, with a light rounded
  bezel and a soft glow. It ends just above TikTok's account name, which sits higher than
  Instagram's. Approved by the owner from mock-ups and phone screenshots of the posted Reel in both
  apps (2026-12-14); check a new layout the same way, against TikTok and Instagram both.
- **The disclosure** ("Demo account with sample data", plus "profile photo AI-generated" when Emma's
  photo is on screen) is a small second line inside the caption box, so nothing sits under the phone.
- **The end card** (logo, one line, link button) stays between y 650 and 1250 and x 110–880.

## Labels

- Demo account content says so on screen.
- Anything AI-generated (Emma's photo, AI voices, AI video) is labelled on screen or in the
  caption, and the platform's AI label is switched on when posting.
- Creators' paid posts carry the platform's Paid partnership label (see the creator brief).

## Before posting

Grab a frame from every scene and lay the covered areas over it in red: nothing that matters may
touch red. Then send the finished video to the owner to watch on a phone **before** it is posted
anywhere.
