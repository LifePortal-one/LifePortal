# Strength rank emblems (LP-532)

Our own 3D drawings of the eight ranks: iron, bronze, silver, gold, emerald, sapphire, amethyst, diamond.
The app's copies are `apps/web/src/assets/ranks/*.webp`. Needs Blender's `bpy` and Pillow; run in an empty
folder: `mkdir raw app; python gems.py; python glow.py`. `gems.py` renders each emblem, `glow.py` adds the
glow, which grows with every rank; Legend's is a file of its own, because the app turns it.
