#!/bin/bash
# worker.sh code_dir : takes "sex id" lines from $DEMO_WORK/queue.txt until none is left, renders and encodes each.
# Lines can be appended while it runs; stop it by creating $DEMO_WORK/stop. Two workers fit four cores.
# It goes on from the frames already made. Clips have 72 frames (3 s); $DEMO_WORK/frames.txt can give others ("fedb:Clean_and_Jerk 120").
cd "$DEMO_WORK"; mkdir -p clips done; : "${PY:=python3}"
while [ ! -e stop ]; do
  line=$(flock queue.lock bash -c 'l=$(head -n 1 queue.txt); [ -n "$l" ] && sed -i 1d queue.txt; echo "$l"')
  [ -z "$line" ] && { [ -e nomore ] && exit; sleep 20; continue; }
  set -- $line; n=${2//:/__}; N=$(awk -v e="$2" '$1==e{print $2}' frames.txt 2>/dev/null); N=${N:-72}; [ -e "done/$1_$n" ] && continue
  a=$(ls "out/$1_$n" 2>/dev/null | wc -l); a=$(( a>0 ? a-1 : 0 ))
  code=$(ls -d "$DEMO_WORK"/code_* | sort -V | tail -n 1)
  "$PY" "$code/render.py" "$1" "$2" frames "$a:$N:$N" 640 16 > "done/$1_$n.log" 2>&1
  if [ "$(ls "out/$1_$n" | wc -l)" != "$N" ]; then echo "$line" >> failed.txt; continue; fi
  for m in light:F1F3F7 dark:171B24; do
    ffmpeg -v error -y -f lavfi -i color=0x${m##*:}:s=640x640:r=24 -framerate 24 -i "out/$1_$n/%03d.png" -filter_complex "[0][1]overlay=shortest=1,format=yuv420p" -c:v libx264 -threads 2 -preset veryslow -crf 23 -profile:v high -movflags +faststart -an "clips/${n}_$1_${m%%:*}.mp4"
  done
  touch "done/$1_$n"
done
