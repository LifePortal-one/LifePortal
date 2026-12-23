# Spec 055: Progress photos

Owner's request and decisions, 2026-12-02 (LP-117 onwards).

## What it is

Private photos of the body, taken over time, to see progress. Never shared, never on a portal,
never in a post. Separate from a workout's photo (LP-116), which is a memory of the workout.

## Decisions

1. **Nothing is required.** Any slot can be skipped on any day.
2. **Where.** The finish sheet shows the person's progress photo slots beside the workout photo;
   a Progress photos screen (from Training) browses them and can add one for today.
3. **Free:** one slot, no angle. Any number of days; one photo a day (a new one replaces it).
4. **Plus (and the free week):** choose angles from a list of ten and take one photo per angle
   a day. Moving to Plus with existing single-slot photos asks which angle they were, and assigns
   them all.
5. **Angles** (`PROGRESS_ANGLES`): front relaxed, side relaxed, back relaxed, front double biceps,
   back double biceps, side chest, abs and thighs, legs front, glutes and hamstrings, upper body
   close-up.
6. **Browsing** is free: by date, and in Plus by angle, swiping through the days.
7. **Later steps (Plus only):** an overlay camera (the last photo of the angle, faded, or an
   example outline when there is none); side-by-side and slider comparison; AI analysis that gives
   estimates in words ("looks leaner"), never numbers, with no free try.
8. **Privacy.** Body photos are sensitive: a separate consent the first time, stored on the
   account. Private storage, signed links per read, deleted with the photo or the account. The
   privacy page says so.
9. **Suggestion, not a rule:** a short tip on how often (every 2 to 4 weeks) and how (same light,
   place and distance); no reminders or schedules in this step.

10. **Comparable photos (owner, 2026-12-23, LP-501).** One Enhance switch, no settings; originals always
   kept. Whole-photo changes only: no generated image and no reshaping of a body, ever. A timelapse
   paced by real days. An automatic shutter in the apps. Backgrounds: as taken unless chosen. Sharing
   cards are **not** built: these are often naked photos; decide later.

11. **Older photos (owner, 2026-12-23, LP-505).** Many people have photos from before the app. They are
   chosen together, dated from the files, checked by the person, and never replace a photo already here.

## Step 1 (this change)

Storage and API, consent, the finish sheet slots, the Progress photos screen (grid by date,
full-size viewer with swipe, angle filter in Plus), choosing angles, assigning single-slot photos.
