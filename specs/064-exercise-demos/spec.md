# Feature Specification: Exercise demos (LP-259)

**Created**: 2026-12-24 · **Status**: Draft, pilot. Nothing is in the app until the owner approves the look and the form.

**Input** (owner, 2026-12-24): "inside about tab when I open workout info I should see animation of a guy or girl
(we can have both and decide which to show based on user's gender) doing the workout". And, on the first figures:
"have active muscles highlighted during the animation".

## User stories

1. **See how it is done (P1).** Opening an exercise's About tab shows a short silent loop of a person doing it.
   With reduced motion on, a still instead. An exercise without a demo looks as it does today.
2. **See what works (P1).** Main muscles glow red, helpers amber; the glow is strongest during the effort.
3. **Choose the figure (P2).** Male or female, with a switch. Open question: what the first choice is. The only
   stored `sex` is in the Food profile, given for calorie targets; ranks already declined to read it
   (`docs/DECISIONS.md`, "An explicit standards choice").
4. **Recognise it in a list (P2).** A still from the clip replaces the generic tile. To confirm with the owner.

## Pilot

The owner approved the look and the squat on 2026-12-24 and asked for the camera and wrists to be fixed and
the other five made: Dumbbell Biceps Curl, Push-up, Triceps Pushdown, Dip Machine, Plank. All six are built for
both figures. The owner still approves their form before anything goes into the app.

Each pose prints figures (`render.py <sex> <exercise> check`) and is looked at from the side and up close. The
rules the code holds: the squat's bar stays over the middle of the foot and the hips reach knee height; the elbow
does not move in the curl and the pushdown; the plank's elbow is under the shoulder; the dip goes from 84° to 166°
at the elbow for any arm length.

## What is settled so far

- **Figures**: MakeHuman's CC0 base mesh, checked at the source. The pipeline is `tools/exercise-demos/`.
- **Motion**: poses solved in code, one movement pattern reused by similar exercises. By name, about 594 of
  the 876 fall into some 21 patterns; 137 are stretching or cardio and 145 are one-offs. An estimate: each
  exercise still needs its own check.

## Still to answer

Measured on the first squat clip (640 px, 3 s, 24 frames a second, H.264, no sound): 80 to 100 KB, one file per
figure and per light or dark. Still open: how it plays on real iPhones and Android, storage and cost, offline use, total render time, and the
comparison with buying a library. The plan and tasks follow the owner's verdict on the pilot.
