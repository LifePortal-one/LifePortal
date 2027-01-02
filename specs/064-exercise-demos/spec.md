# Feature Specification: Exercise demos (LP-259)

**Created**: 2026-12-24 · **Status**: The six pilot exercises are approved for the app; the 82 common ones are in the app; a sample of the rest is with the owner.

**Input** (owner, 2026-12-24): "inside about tab when I open workout info I should see animation of a guy or girl
(we can have both and decide which to show based on user's gender) doing the workout". And, on the first figures:
"have active muscles highlighted during the animation".

## User stories

1. **See how it is done (P1).** Opening an exercise's About tab shows a short silent loop of a person doing it.
   With reduced motion on, a still instead. An exercise without a demo looks as it does today.
2. **See what works (P1).** Main muscles glow red, helpers amber (glutes a softer red, because amber on the shorts looks like skin); the glow is strongest during the effort.
3. **See your own figure (P2).** Man or woman, from the `sex` in the Food profile (owner, 2026-12-25). Only when it
   is not set there does a switch show under the clip, kept on the device; the man at first.
4. **Recognise it in a list (P2).** A still from the clip replaces the generic tile. To confirm with the owner.

## Pilot

The owner approved the look and the squat on 2026-12-24 and asked for the camera and wrists to be fixed and
the other five made: Dumbbell Biceps Curl, Push-up, Triceps Pushdown, Dip Machine, Plank. All six are built for
both figures. The owner approved all six for the app the same evening, with the highlight on the woman's chest moved
up to the muscle, and asked for about 80 common exercises next. Going beyond those needs a sample shown first.

Each pose prints figures (`render.py <sex> <exercise> check`) and is looked at from the side and up close. The
rules the code holds: the squat's bar stays over the middle of the foot and the hips reach knee height; the elbow
does not move in the curl and the pushdown; the plank's elbow is under the shoulder; the dip goes from 84° to 166°
at the elbow for any arm length.

## Beyond the common set

The 82 common exercises are in the app since 2026-12-25. On that day the owner asked for a sample of the rest: 806
exercises without a clip. Eight were made, each a kind of movement the common set does not have: a stretch
(Kneeling Hip Flexor), a jump (Front Box Jump), an Olympic lift (Hang Clean), a kettlebell swing, a band, an exercise
ball, a treadmill run and a twist. The owner then asked for the next hundred (2026-12-26): those eight and 95 variations of the common exercises
(alternating and one-arm dumbbells, preacher and spider curls, decline and Smith presses, pullovers, cables,
pull-ups and dips, squats, lunges, abs). All 103 are in the app since 2026-12-27, looked at for both figures and
scanned for jumps in the motion before upload. The owner asked for another hundred on 2026-12-29: 87 new
clips (plate-loaded machines, Smith machine, cables, abs, treadmill, barbells, single dumbbells) and 14 exercises
that are the same movement as one already made and get its clips (`SAME` in `upload.py`). All 101 are in the app
since 2026-12-30, checked the same way. On 2026-12-30 the owner asked for a fourth hundred, and
reported shoulders that looked out of their sockets with raised arms: that is repaired in the figure (LP-565) and the
59 exercises it touched were rendered again first, all in the app since 2026-12-31.
The fourth hundred is 92 new clips (kettlebells, resistance bands, cardio machines, cables, abs, dumbbells, barbells) and
five that share one (`SAME`). All 97 are in the app since 2026-12-31, checked the same way: 384 exercises have a demo.
A check of all 384 against their names (2026-12-31, two moments each) found six to correct; they were replaced the same day.
The fifth hundred (asked for 2026-12-31) is 106 new clips (powerlifting with chains, bands and pins, Olympic lifts, barbells,
dumbbells, cables, bodyweight) and ten that share one (`SAME`). All 116 are in the app since 2027-01-01, checked the same
way: 500 exercises have a demo.
The sixth hundred (asked for 2027-01-01) is 91 new clips (kettlebells, split and block Olympic lifts, landmine, barbells,
cables, abs, dumbbells, jumps, walking) and nine that share one (`SAME`). All 100 are in the app since 2027-01-02, checked
the same way: 600 exercises have a demo.
The owner then asked for the Full Range-Of-Motion Lat Pulldown by name (2026-12-26): two single handles, arms crossed
overhead, so no other pulldown's clip fits it.

## What is settled so far

- **Figures**: MakeHuman's CC0 base mesh, checked at the source. The pipeline is `tools/exercise-demos/`.
- **Motion**: poses solved in code, one movement pattern reused by similar exercises. By name, about 594 of
  the 876 fall into some 21 patterns; 137 are stretching or cardio and 145 are one-offs. An estimate: each
  exercise still needs its own check.

## Still to answer

Measured on the first squat clip (640 px, 3 s, 24 frames a second, H.264, no sound): 80 to 100 KB, one file per
figure and per light or dark. Storage: about 0.2 MB an exercise, so under 0.2 GB for the whole catalogue. Render time: about seven minutes an
exercise. Offline the clip is left out. Still open: how it plays on real iPhones and Android, and the comparison
with buying a library for the exercises that do not fit a pattern.
