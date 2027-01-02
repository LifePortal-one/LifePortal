# Exercise demos: the render pipeline (LP-259, spec 064)

Makes the looping exercise clips from code: no hand animation, no purchased assets. Nothing here
runs in the app. Rendered files are never committed.

- `build_human.py male|female` builds a clothed figure from MakeHuman's base mesh and saves a `.blend`.
- `pose.py` is the solver (two-bone inverse kinematics, grip, spine) and the muscle map. A raised arm takes the
  collarbone with it (`lift`: a pose's `clav` of 12 becomes about 30 degrees; a shrug asks for 8.5), and the skin around
  the shoulder is blended by plain averaging (`soften`), or the armpit balloons and the shirt tears.
- `gear.py` is the equipment, `kit.py` body positions and ways to hold a weight, `timing.py` the tempo and the
  muscle glow (strongest during the effort), `studio.py` camera, light and quality.
- `render.py <sex> <exercise> check` renders stills from several angles and prints joint figures;
  `render.py <sex> <exercise> frames 0:72:72 640 16` renders a clip's frames with transparency.
- `exercises.py` (the pilot), `free.py` (free weights) and `stations.py` (cables, machines, body weight) hold one
  class per exercise, similar ones built on each other; `library.py` lists them all by catalogue seed key.
- `variations.py` (free weights), `variations2.py` (cables, bars, dips) and `variations3.py` (legs, rows, abs) build
  the second hundred on those classes, `variations4.py` (plate-loaded, Smith, cables) and `variations5.py` (abs,
  treadmill, barbells, single dumbbells) the third; mostly a changed grip, bench or stance, or one side at a time.
- `variations6.py` (kettlebells, bands, cardio machines) and `variations7.py` (abs, cables, dumbbells, barbells) are the
  fourth hundred: all in the app since 2026-12-31.
- `variations8.py` (chains, bands, pins, barbells) and `variations9.py` (Olympic lifts, cables, bodyweight) are the
  fifth hundred: all in the app since 2027-01-01. Point the camera so the working muscle shows: the back from behind.
- `variations10.py` (kettlebell lifts by moments, split and block Olympic lifts) and `variations11.py` (bars that turn
  on the floor, side-lying work, jumps, walking) are the sixth hundred: all in the app since 2027-01-02. `Flow` poses a whole lift from a few moments.
- `moves.py` holds movements that go through stages or work one side: keys at given moments, smoothly joined
  (`lift='cycle'`), left and right posed apart (`Two`), and one side glowing (`only`). Clips there may have `n` frames.
- `sheet.py` draws many exercises on one sheet, to look at before rendering; `worker.sh` renders and encodes a
  queue. Look at a sheet for both figures, and at the printed gaps (hand or foot not reaching) before queueing.
- `upload.py <clips folder>` sends finished clips to the app's storage. It needs `DEMO_UPLOAD_KEY`, which the
  assistant connector's `get_exercise_demo_upload_key` gives to the team for 12 hours. A clip is about 50 KB.
  Exercises that are the same movement under another name are listed there in `SAME` and share the clips.

```bash
python3 -m venv venv && venv/bin/pip install bpy numpy          # tested with Blender 5.3.1, Python 3.13
git clone --depth 1 https://github.com/makehumancommunity/mpfb2  # tested at 30c159e4
mkdir -p ~/.config/blender/5.3/extensions/user_default && ln -s "$PWD/mpfb2/src/mpfb" ~/.config/blender/5.3/extensions/user_default/mpfb
export DEMO_WORK=/some/folder/outside/the/repo
```

**Licences** (read at the source, 2026-12-24): MakeHuman's mesh, body shapes, rigs and weights are CC0
(`LICENSE.md` section C in mpfb2), and it claims nothing over output (section D). Blender and the MPFB code
are GPL: they are tools we run, not part of the app. Hair, clothes, shoes and equipment are made here by code.
The faces are an even mix of MakeHuman's generic shapes, not a real person.

## Pictures of the muscles

`muscles.py <male|female> <folder> 192` draws one close-up per catalogue muscle and a runner, on a
transparent ground. The app's exercise tiles use them packed into one sheet per figure
(`apps/web/src/assets/muscles-*.webp`: 160 px each, 6 across, in the order of `MUSCLES`, then cardio).
