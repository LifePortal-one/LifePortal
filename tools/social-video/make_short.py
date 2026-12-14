"""Builds a 1080x1920 short: the app in a rounded window, a caption on top, crossfades, an end card, music.

SAFE ZONES (owner, 2026-12-14, measured on iPhone screenshots of our own Reels in TikTok and
Instagram): keep everything inside x 110..880, y 230..1560 of the 1080x1920 frame. Above 230 sit the
status bar and the apps' top buttons, below ~1570 the account name and caption, right of ~890 the
like/share column (and the sides are cropped a little on a tall phone).
LAYOUT (owner): the caption sits ABOVE the phone and never covers the recording; the app is shown
whole, in a phone-shaped frame with the real screen proportions; the disclosure sits under it.
"""
import json, os, subprocess, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.abspath(__file__))
CLIPS, EDIT, OUT = (os.path.join(ROOT, d) for d in ('clips', 'edit', 'out'))
MUSIC = os.environ.get('SHORTS_MUSIC', os.path.join(ROOT, 'music.mp3'))  # a licensed track; never commit it
W, H = 1080, 1920
PW = 540
PH = round(PW * 2532 / 1170 / 2) * 2  # the recording's own proportions (1248)
PX, PY = (W - PW) // 2, 503
SW, SH = PW, PH
CAP_TOP, CAP_W = 235, 700
BEZEL = 12
FOOTER = ''
XF = 0.35
BOLD = '/usr/share/fonts/opentype/inter/Inter-Bold.otf'
SEMI = '/usr/share/fonts/opentype/inter/Inter-SemiBold.otf'
MED = '/usr/share/fonts/opentype/inter/Inter-Medium.otf'

def run(a): subprocess.run(a, check=True)

def gradient(top=(15, 23, 42), bottom=(12, 74, 110)):
    g = Image.new('RGB', (1, H))
    for y in range(H):
        t = y / (H - 1); g.putpixel((0, y), tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    return g.resize((W, H))

def background(footer=''):
    img = gradient()
    glow = Image.new('L', (W, H), 0)
    ImageDraw.Draw(glow).rounded_rectangle((PX - 24, PY - 24, PX + PW + 24, PY + PH + 24), 90, fill=110)
    glow = glow.filter(ImageFilter.GaussianBlur(40))
    img = Image.composite(Image.new('RGB', (W, H), (56, 189, 248)), img, glow.point(lambda v: v * 0.45))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((PX - BEZEL, PY - BEZEL, PX + PW + BEZEL, PY + PH + BEZEL), int(PW * 0.14), fill=(241, 245, 249), outline=(203, 213, 225), width=2)
    img.save(os.path.join(EDIT, 'bg.png'))
    global FOOTER; FOOTER = footer
    fo = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    if False:
        fd = ImageDraw.Draw(fo); f = ImageFont.truetype(MED, 24 if len(footer) < 40 else 21); tw = fd.textlength(footer, font=f)
        fy = PY + PH + BEZEL + 12
        fd.text(((W - tw) / 2, fy), footer, font=f, fill=(186, 200, 220))
    fo.save(os.path.join(EDIT, 'footer.png'))
    mask = Image.new('L', (PW, PH), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, PW - 1, PH - 1), int(PW * 0.12), fill=255)
    mask.save(os.path.join(EDIT, 'mask.png'))

def wrap(d, text, font, width):
    words, lines, line = text.split(), [], ''
    for w in words:
        t = (line + ' ' + w).strip()
        if d.textlength(t, font=font) <= width: line = t
        else: lines.append(line); line = w
    lines.append(line); return lines

def caption(name, i, text):
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(img)
    size = 44
    while True:
        font = ImageFont.truetype(BOLD, size); lines = wrap(d, text, font, CAP_W - 80)
        if len(lines) <= 2 or size <= 38: break
        size -= 2
    lh = int(size * 1.18); th = lh * len(lines)
    tw = max(d.textlength(l, font=font) for l in lines)
    small = ImageFont.truetype(MED, 19); sh = 26 if FOOTER else 0
    if FOOTER: tw = max(tw, d.textlength(FOOTER, font=small)); th += sh
    bw, bh = tw + 50, th + 28; bx, by = (W - bw) / 2, PY - BEZEL - 16 - (th + 28)
    d.rounded_rectangle((bx, by, bx + bw, by + bh), 26, fill=(2, 6, 23, 200))
    y = by + 12
    for l in lines:
        d.text(((W - d.textlength(l, font=font)) / 2, y), l, font=font, fill='white'); y += lh
    if FOOTER:
        d.text(((W - d.textlength(FOOTER, font=small)) / 2, y + 4), FOOTER, font=small, fill=(186, 200, 220))
    p = os.path.join(EDIT, f'{name}-cap{i}.png'); img.save(p); return p

def end_card(name, lines, sub):
    img = gradient((8, 47, 73), (15, 23, 42)); d = ImageDraw.Draw(img)
    logo = ImageFont.truetype(BOLD, 132); plus = ImageFont.truetype(SEMI, 0 or 1)
    t = 'LifePortal'; tw = d.textlength(t, font=logo)
    d.text(((W - tw) / 2, 700), t, font=logo, fill='white')
    f = ImageFont.truetype(SEMI, 54); y = 900
    for l in [w for l0 in lines for w in wrap(d, l0, f, 680)]:
        d.text(((W - d.textlength(l, font=f)) / 2, y), l, font=f, fill=(186, 230, 253)); y += 74
    s = ImageFont.truetype(SEMI, 50); y += 60
    bw = d.textlength(sub, font=s) + 90
    d.rounded_rectangle(((W - bw) / 2, y, (W + bw) / 2, y + 112), 56, fill=(14, 165, 233))
    d.text(((W - d.textlength(sub, font=s)) / 2, y + 22), sub, font=s, fill='white')
    p = os.path.join(EDIT, f'{name}-end.png'); img.save(p); return p

def segment(name, i, sc, last):
    clip, a, b, slot, text = sc['clip'], sc['in'], sc['out'], sc['slot'], sc['text']
    d = slot + (0 if last else XF); used = b - a
    speed = max(used / d, 1.0); pad = max(0.0, d - used / speed) + 0.1
    cap = caption(name, i, text); out = os.path.join(EDIT, f'{name}-seg{i}.mp4')
    oy = {'top': 0, 'mid': (SH - PH) // 2, 'bottom': SH - PH}[sc.get('focus', 'top')]
    vf = (f"[1:v]trim={a}:{b},setpts=(PTS-STARTPTS)/{speed:.5f},fps=30,tpad=stop_mode=clone:stop_duration={pad:.2f},"
          f"scale={SW}:{SH}:flags=lanczos,crop={PW}:{PH}:0:{oy},format=rgba[v];[2:v]format=gray,scale={PW}:{PH}[m];[v][m]alphamerge[p];"
          f"[0:v][p]overlay={PX}:{PY}[base];[4:v]format=rgba[f];[base][f]overlay=0:0[b2];[3:v]format=rgba,fade=in:st=0.1:d=0.3:alpha=1[c];[b2][c]overlay=0:0,format=yuv420p[o]")
    run(['ffmpeg', '-v', 'error', '-y', '-loop', '1', '-t', f'{d}', '-i', os.path.join(EDIT, 'bg.png'), '-i', os.path.join(CLIPS, clip + '.mp4'),
         '-loop', '1', '-t', f'{d}', '-i', os.path.join(EDIT, 'mask.png'), '-loop', '1', '-t', f'{d}', '-i', cap, '-loop', '1', '-t', f'{d}', '-i', os.path.join(EDIT, 'footer.png'),
         '-filter_complex', vf, '-map', '[o]', '-t', f'{d}', '-r', '30', '-c:v', 'libx264', '-crf', '15', '-preset', 'medium', out])
    print(f'  seg{i}: {clip} {used:.1f}s -> {d:.1f}s (x{speed:.2f})'); return out, d

def build(cfg):
    name = cfg['name']; print(name)
    background(cfg.get('footer', 'Demo account with sample data'))
    segs = [segment(name, i, s, False) for i, s in enumerate(cfg['scenes'])]
    endp = end_card(name, cfg['end'], cfg['url']); ed = cfg.get('endSlot', 2.8)
    eo = os.path.join(EDIT, f'{name}-end.mp4')
    run(['ffmpeg', '-v', 'error', '-y', '-loop', '1', '-t', f'{ed}', '-i', endp, '-vf', 'format=yuv420p', '-r', '30', '-c:v', 'libx264', '-crf', '15', eo])
    segs.append((eo, ed))
    inputs, chain, prev, offset = [], [], '0:v', 0.0
    for i, (p, d) in enumerate(segs):
        inputs += ['-i', p]
        if i == 0: offset = d - XF; continue
        chain.append(f'[{prev}][{i}:v]xfade=transition=fade:duration={XF}:offset={offset:.3f}[x{i}]'); prev = f'x{i}'; offset += d - XF
    total = offset + XF
    silent = os.path.join(EDIT, f'{name}-silent.mp4')
    run(['ffmpeg', '-v', 'error', '-y', *inputs, '-filter_complex', ';'.join(chain) + f';[{prev}]format=yuv420p[o]', '-map', '[o]', '-r', '30',
         '-c:v', 'libx264', '-profile:v', 'high', '-crf', '18', '-preset', 'slow', '-pix_fmt', 'yuv420p', silent])
    out = os.path.join(OUT, f'{name}.mp4'); ms = cfg.get('musicStart', 0)
    run(['ffmpeg', '-v', 'error', '-y', '-i', silent, '-ss', f'{ms}', '-i', MUSIC, '-filter_complex',
         f"[1:a]atrim=0:{total:.2f},asetpts=PTS-STARTPTS,afade=t=in:d=0.6,afade=t=out:st={total-1.8:.2f}:d=1.8,loudnorm=I=-16:TP=-1.5:LRA=11[a]",
         '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest', '-movflags', '+faststart', out])
    print('  wrote', out, f'{total:.1f}s')

if __name__ == '__main__':
    os.makedirs(EDIT, exist_ok=True); os.makedirs(OUT, exist_ok=True)
    cfgs = json.load(open(os.path.join(ROOT, 'shorts.json')))
    for c in cfgs:
        if len(sys.argv) < 2 or c['name'] in sys.argv[1:]: build(c)
