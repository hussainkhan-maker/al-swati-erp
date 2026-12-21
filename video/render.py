#!/usr/bin/env python3
# Automatic videos for TikTok and YouTube Shorts: a plan (JSON) becomes one MP4, 1080x1920, 24 fps, with its own music.
# A plan with "format": "long" becomes the monthly 3-4 minute explainer (see check()).
# The plan lists the shots: a background and the text on it, in one of the styles of text.html (hook, step, drop, swap, stack,
# big, brand). The background is a drawn scene (scene.html: every part drawn in code from its real measurements; the normal
# way since 26 Nov 2026), or a picture or a clip from a link. See sample-plan.json. The brand end card is added when it is missing.
#   python3 render.py plan.json out.mp4              the whole video
#   python3 render.py plan.json chk --at 1.0,5.2     only these moments, as chk_<t>.jpg (for checking)
#   python3 render.py plan.json cover.jpg --thumb     the cover picture (thumbnail) for YouTube
# Plan-wide fields (owner, 9 Dec 2026: the videos must not all look and sound alike):
#   "look": brand | gold | blueprint | alert | sand | fresh   colours of text, badges and drawing backdrop, and the music's mood
#   "end": "summary"                                   the last shot is its own end card (a summary card): no brand card is added
#   "series": {"ar": "...", "en": "..."}               a small label at the top of every shot (the series a viewer learns)
#   "seed": <number>                                   varies the music's key, tempo and melody (default: from the plan)
# Per shot "voice": {"url": "<mp3>", "text": "<the exact words>", "lead": 0.3}     the narrator's line for that shot; the shot is made
#   long enough for it, it starts "lead" seconds into the shot, and the music steps back while it speaks. "text" (the same words sent to
#   the narrator) is required for a full render since 15 Dec 2026: QA reads the spoken words from the plan and cannot open the mp3.
# Needs: ffmpeg, numpy, scipy, pillow, playwright (chromium), and the fonts in video/fonts (the workflow downloads them).
import io, json, os, re, subprocess, sys, hashlib, urllib.request
import numpy as np
from PIL import Image, ImageFilter
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
W, H, FPS = 1080, 1920, 24
MIN = {'hook': 3.2, 'step': 3.5, 'drop': 4.6, 'swap': 3.2, 'stack': 3.6, 'big': 3.0, 'brand': 4.5}
MOVES = ('in', 'out', 'left', 'right', 'up', 'down', 'none')


# No phone number in the video picture (QA rule; QA failed e5ee1a17 on 13 Dec and 395401b1 on 20 Dec 2026 for «واتساب 0511826313»
# on the summary card). The number stays in the caption and the description. Checked in everything that is drawn: the shot text,
# the drawn scene (bg.scene / bg.code) and the series label. The spoken words (voice) are not drawn and are not checked here.
_DIGITS = str.maketrans('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')
# A space or dash may sit only inside a phone-shaped group (+966 / 00966 / 966 then 5, or 05, or 5 followed by a digit), never across
# plain numbers: QA 21 Dec 2026 ("2025 2026 1994" and "0 5 1080 1920" were refused as phone numbers when all spaces were joined).
_SEP = r'[\s\-\u00a0]?'
_PHONE = re.compile(r'(?:\+966|\b00966|\b966)' + _SEP + r'0?5(?:' + _SEP + r'\d){8}(?!\d)'
                    r'|\b(?:05' + _SEP + r'|5)\d(?:' + _SEP + r'\d){7}(?!\d)'
                    r'|واتساب\s*[:：]?\s*\+?\d+|whatsapp\s*[:：]?\s*\+?\d+', re.I)


def phone_in(*parts):
    """Returns the first phone number (or «واتساب <digits>») found in the drawn parts of a plan, else None."""
    for part in parts:
        if not part: continue
        t = (part if isinstance(part, str) else json.dumps(part, ensure_ascii=False)).translate(_DIGITS)
        m = _PHONE.search(t)
        if m: return m.group(0)
    return None


def check(plan):
    """Cleans the plan: known styles and moves, sensible lengths, the brand card last. Returns the list of shots."""
    # a normal plan is a Short (12-60 s, up to 10 shots). plan.format = "long" is the monthly explainer: still 1080x1920, but
    # 185-240 s (over 3 minutes, so YouTube shows it as a normal video in Google results), up to 45 shots of up to 12 s
    long = plan.get('format') == 'long'
    found = phone_in(plan.get('series'), *[(s.get('text'), (s.get('bg') or {}).get('scene'), (s.get('bg') or {}).get('code')) for s in plan.get('shots', [])])
    if found: raise ValueError(f'a phone number is drawn in the video picture ({found}); keep it in the caption and description only')
    shots = []
    for s in plan.get('shots', [])[:(45 if long else 10)]:
        x = dict(s.get('text') or {}); st = x.get('style', 'none')
        if st not in MIN and st != 'none': raise ValueError('unknown text style: ' + st)
        bg = dict(s.get('bg') or {})
        if bg.get('kind') == 'scene' or bg.get('scene') or bg.get('code'):   # drawn in scene.html
            bg['kind'] = 'scene'; bg['move'] = 'none'
            if not (bg.get('scene') or bg.get('code')): raise ValueError('a scene shot needs "scene" or "code"')
        else:
            if not bg.get('url'): raise ValueError('a shot has no background (a scene or a url)')
            bg['kind'] = bg.get('kind') or ('clip' if bg['url'].split('?')[0].lower().endswith(('.mp4', '.mov', '.webm')) else 'image')
            bg['move'] = bg.get('move') if bg.get('move') in MOVES else ('none' if bg['kind'] == 'clip' else 'in')
        x['style'] = st
        v = dict(s.get('voice') or {})
        cap = 12.0 if long else (9.0 if v.get('url') else 8.0)
        dur = max(MIN.get(st, 2.5), min(cap, float(s.get('dur') or 4)))
        if v.get('url'):
            v['lead'] = float(v.get('lead', .15 if not shots else .3))
            if v.get('len'):   # measured by fit_voice() (or given by the plan): the line must be heard to its end before the cut
                need = v['lead'] + float(v['len']) + .3
                if need > cap + 1e-6: raise ValueError(f"the voice line of shot {len(shots) + 1} lasts {float(v['len']):.1f} s; a shot holds at most {cap - v['lead'] - .3:.1f} s of speech: shorten the line")
                dur = max(dur, need)
        else: v = None
        shots.append({'bg': bg, 'text': x, 'dur': round(dur, 3), 'voice': v})
    if len(shots) < 2: raise ValueError('a video needs at least 2 shots')
    if shots[-1]['text']['style'] != 'brand' and plan.get('end') != 'summary':   # "end": "summary" = the last shot is its own end card
        shots.append({'bg': dict(shots[-1]['bg'], move='out'), 'text': {'style': 'brand'}, 'dur': 5.0, 'voice': None})
    total = sum(s['dur'] for s in shots)
    lo, hi = (185, 240) if long else (12, 60)
    if not lo <= total <= hi: raise ValueError(f'the video would be {total:.1f} s long ({lo} to {hi} s)')
    return shots


def fetch(url):
    """A local path, or a download kept in video/cache (Higgsfield links last at least a week)."""
    if not url.startswith('http'): return url
    os.makedirs(f'{HERE}/cache', exist_ok=True)
    ext = os.path.splitext(url.split('?')[0])[1][:5] or '.bin'
    path = f'{HERE}/cache/{hashlib.sha1(url.encode()).hexdigest()[:16]}{ext}'
    if not os.path.exists(path):
        req = urllib.request.Request(url, headers={'user-agent': 'Mozilla/5.0 al-swati-video'})
        with urllib.request.urlopen(req, timeout=120) as r, open(path + '.part', 'wb') as f: f.write(r.read())
        os.replace(path + '.part', path)
    return path


def seconds(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path], capture_output=True, text=True, check=True).stdout
    return float(out.strip())


def fit_voice(plan, need_audio=True):
    """Downloads each shot's voice line and notes its length, so check() makes the shot long enough for it.
    For check frames (need_audio False) a line that cannot be downloaded here keeps the length the plan gives ("len"):
    the shots then have the same timing as in the final video."""
    plan = json.loads(json.dumps(plan))
    for s in plan.get('shots', []):
        v = s.get('voice')
        if isinstance(v, dict) and v.get('url'):
            try:
                v['path'] = fetch(v['url']); v['len'] = round(seconds(v['path']), 3)
            except Exception:
                if need_audio or not v.get('len'): raise
                v['path'] = None
        elif v: s['voice'] = None
    return plan


def fit_tracks(plan):
    """Loads the tracking data of clips with a motion design layer (bg.track: where the 3D parts are, frame by frame)."""
    for s in plan.get('shots', []):
        bg = s.get('bg') or {}
        if bg.get('overlay') and bg.get('track') and not bg.get('trackData'):
            bg['trackData'] = json.load(open(fetch(bg['track'])))
    return plan


def music_seed(plan):
    if isinstance(plan.get('seed'), (int, float)): return int(plan['seed'])
    words = json.dumps([s.get('text') for s in plan.get('shots', [])], ensure_ascii=False, sort_keys=True)
    return int(hashlib.sha1(words.encode()).hexdigest()[:8], 16)


def clip_frames(path, start, n):
    vf = f'scale={W}:{H}:force_original_aspect_ratio=increase:flags=lanczos,crop={W}:{H},fps={FPS}'
    raw = subprocess.run(['ffmpeg', '-loglevel', 'error', '-ss', str(start), '-i', path, '-vf', vf, '-frames:v', str(n), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
                         capture_output=True, check=True).stdout
    fr = np.frombuffer(raw, np.uint8).reshape(-1, H, W, 3)
    if not len(fr): raise ValueError('no frames in ' + path)
    return fr if len(fr) >= n else np.concatenate([fr, np.repeat(fr[-1:], n - len(fr), 0)])   # a short clip holds its last frame


def cover(im):
    """The 9:16 part of a picture, at its own resolution."""
    w, h = im.size
    if w / h > W / H: cw = h * W / H; return im.crop((int((w - cw) / 2), 0, int((w + cw) / 2), h))
    ch = w * H / W; return im.crop((0, int((h - ch) / 2), w, int((h + ch) / 2)))


def smooth(k): return k * k * (3 - 2 * k)


def moved(im, k, move):
    """Ken Burns: zoom in or out, or a slow pan or tilt at a fixed zoom. k runs from 0 to 1 over the shot."""
    w, h = im.size; e = smooth(k)
    z = {'in': 1 + .12 * e, 'out': 1.12 - .12 * e, 'none': 1.0}.get(move, 1.12)
    cw, ch = w / z, h / z
    span_x, span_y = (w - cw) / 2, (h - ch) / 2
    cx, cy = w / 2, h / 2
    if move == 'left': cx = w / 2 + span_x * (1 - 2 * e)
    if move == 'right': cx = w / 2 - span_x * (1 - 2 * e)
    if move == 'up': cy = h / 2 + span_y * (1 - 2 * e)
    if move == 'down': cy = h / 2 - span_y * (1 - 2 * e)
    box = (cx - cw / 2, cy - ch / 2, cx + cw / 2, cy + ch / 2)
    return np.asarray(im.resize((W, H), Image.LANCZOS, box=box))


class Shot:
    def __init__(self, s, t0):
        self.s, self.t0, self.n = s, t0, int(round(s['dur'] * FPS))
        bg = s['bg']; self.scene = bg['kind'] == 'scene'; self.frames = self.im = None
        if self.scene: return
        path = fetch(bg['url'])
        if bg['kind'] == 'clip':
            self.frames = clip_frames(path, float(bg.get('start') or 0), self.n); self.im = None
        else:
            self.im = cover(Image.open(path).convert('RGB')); self.frames = None
        if s['text']['style'] == 'brand' and self.frames is not None:   # the end card sits on the clip's last frame
            self.im = Image.fromarray(np.array(self.frames[-1])); self.frames = None

    def background(self, i):
        k = i / max(1, self.n - 1); move = self.s['bg']['move']
        if self.frames is not None:
            f = self.frames[min(i, len(self.frames) - 1)]
            return f if move == 'none' else moved(Image.fromarray(np.array(f)), k * .5, move)   # gentle on clips
        return moved(self.im, k, move)


def layout(shots):
    t, out = 0.0, []
    for s in shots: out.append(t); t += s['dur']
    return out, t


class Renderer:
    def __init__(self, plan, need_audio=True):
        plan = fit_tracks(fit_voice(plan, need_audio))
        self.shots = check(plan); self.starts, self.dur = layout(self.shots)
        self.look = plan.get('look') if plan.get('look') in ('brand', 'gold', 'blueprint', 'alert', 'sand', 'fresh') else 'gold'
        self.seed = music_seed(plan)
        series = plan.get('series') if isinstance(plan.get('series'), dict) else None
        self.p = sync_playwright().start()
        self.b = self.p.chromium.launch(args=['--allow-file-access-from-files'])
        self.pg = self.b.new_page(viewport={'width': W, 'height': H})
        self.pg.goto('file://' + HERE + '/text.html')
        info = self.pg.evaluate('p => setup(p)', {'shots': self.shots, 'look': self.look, 'series': series})
        self.sc = None
        if any(s['bg']['kind'] == 'scene' or s['bg'].get('overlay') for s in self.shots):   # drawn scenes and overlays: their own page, no network
            self.sc = self.b.new_page(viewport={'width': W, 'height': H})
            self.sc.route('**/*', lambda r: r.continue_() if r.request.url.startswith(('file://' + HERE + '/', 'data:')) else r.abort())
            self.sc.goto('file://' + HERE + '/scene.html'); self.sc.evaluate('document.fonts.ready')
            self.sc.evaluate('p => setupScenes(p)', {'shots': self.shots, 'look': self.look})
        self.hits, self.words = info['hits'], info['words']
        self.rng = np.random.default_rng(3); self.shake_cache = {}
        self.cache = {}

    def shot(self, j):
        if j not in self.cache: self.cache = {j: Shot(self.shots[j], self.starts[j])}
        return self.cache[j]

    def shake(self, T):
        off = np.zeros(2)
        for h in self.hits:
            d = T - h
            if 0 <= d < .22:
                key = (h, int(d * FPS))
                if key not in self.shake_cache: self.shake_cache[key] = self.rng.uniform(-1, 1, 2)
                off += self.shake_cache[key] * 9 * (1 - d / .22)
        return off

    def frame(self, j, i):
        sh = self.shot(j); T = sh.t0 + i / FPS
        if sh.scene:
            self.sc.evaluate(f'drawScene({j}, {i / FPS:.5f})')
            out = np.asarray(Image.open(io.BytesIO(self.sc.screenshot(type='jpeg', quality=96))).convert('RGB')).astype(np.float32)
        else:
            out = sh.background(i).astype(np.float32)
            if sh.s['bg'].get('overlay') and self.sc:   # the motion design layer over the clip
                self.sc.evaluate(f'drawOverlay({j}, {i / FPS:.5f})')
                lay = np.asarray(Image.open(io.BytesIO(self.sc.screenshot(omit_background=True, type='png'))).convert('RGBA')).astype(np.float32)
                a = lay[..., 3:4] / 255; out = out * (1 - a) + lay[..., :3] * a
        self.pg.evaluate(f'render({T:.5f})')
        ov = np.asarray(Image.open(io.BytesIO(self.pg.screenshot(omit_background=True, type='png'))).convert('RGBA')).astype(np.float32)
        a = ov[..., 3:4] / 255; out = out * (1 - a) + ov[..., :3] * a
        if j > 0 and i < 6 and j % 2 == 0:   # the cut, one way: a quick zoom punch and a light flash
            k = i / 6; z = 1.08 - .08 * (1 - (1 - k) ** 3)
            out = np.asarray(Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).resize((W, H), Image.BILINEAR,
                  box=((W - W / z) / 2, (H - H / z) / 2, (W + W / z) / 2, (H + H / z) / 2))).astype(np.float32)
            if i < 3: out += (255 - out) * .35 * (1 - i / 3)
        elif j > 0 and i < 6:   # the other way: a whip pan, the new shot slides in sideways with motion blur
            k = (i + 1) / 6; off = (1 - k) ** 3 * 300 * (1 if (j // 2) % 2 else -1)
            cols = np.arange(W); acc = np.zeros_like(out)
            for m in range(5):
                acc += out[:, np.clip(cols - int(off * (1 - m * .18)), 0, W - 1)]
            out = acc / 5
        dx, dy = self.shake(T)
        if dx or dy: out = np.roll(out, (int(round(dy)), int(round(dx))), (0, 1))
        out = self.finish(out, int(round(T * FPS)))
        if T > self.dur - .35: out *= max(0.0, (self.dur - T) / .35) * .6 + .4   # soft end, so the loop restarts cleanly
        return np.clip(out, 0, 255).astype(np.uint8)

    def finish(self, out, n):
        """The film look (owner, 9 Dec 2026, from a reel he liked): a soft glow around the bright parts, so the drawings feel
        filmed rather than flat. (No film grain: moving grain made a 13-second video 35 MB, too big to upload, and TikTok and
        YouTube smear it away anyway.)"""
        small = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).resize((W // 6, H // 6), Image.BILINEAR)
        a = np.asarray(small).astype(np.float32)
        bright = np.clip((a - 170) * 2.2, 0, 255).astype(np.uint8)
        glow = np.asarray(Image.fromarray(bright).filter(ImageFilter.GaussianBlur(7)).resize((W, H), Image.BILINEAR)).astype(np.float32)
        return out + glow * .22

    def at(self, T):
        j = max(k for k, s in enumerate(self.starts) if s <= T + 1e-6)
        return self.frame(j, min(self.shot(j).n - 1, int(round((T - self.starts[j]) * FPS))))

    def video(self, out, work):
        mute = [j + 1 for j, s in enumerate(self.shots) if s.get('voice') and s['voice'].get('url') and not str(s['voice'].get('text') or '').strip()]
        if mute: raise ValueError(f"shot {', '.join(map(str, mute))}: the voice line has no \"text\" (save the exact spoken words in plan.shots[i].voice.text; QA must read them)")
        os.makedirs(work, exist_ok=True); parts = []
        for j, s in enumerate(self.shots):
            sh = self.shot(j); tmp, part = f'{work}/shot_{j}.tmp.mp4', f'{work}/shot_{j}.mp4'
            ff = subprocess.Popen(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                                   # high quality on purpose: TikTok and YouTube compress again, and a rich source stays sharper
                                   '-c:v', 'libx264', '-crf', '16', '-preset', 'slow', '-profile:v', 'high', '-x264-params', 'aq-mode=3',
                                   '-pix_fmt', 'yuv420p', tmp], stdin=subprocess.PIPE)
            for i in range(sh.n): ff.stdin.write(self.frame(j, i).tobytes())
            ff.stdin.close()
            if ff.wait() != 0: raise RuntimeError('ffmpeg failed on shot %d' % j)
            os.replace(tmp, part); parts.append(part); print('shot', j, s['text']['style'], sh.n, 'frames', flush=True)
        with open(f'{work}/list.txt', 'w') as f: f.writelines(f"file '{os.path.abspath(p)}'\n" for p in parts)
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', f'{work}/list.txt', '-c', 'copy', f'{work}/video.mp4'], check=True)
        sys.path.insert(0, HERE); import audio
        voices = [(s['voice']['path'], t0 + s['voice']['lead']) for s, t0 in zip(self.shots, self.starts) if s.get('voice') and s['voice'].get('path')]
        audio.make([(s['text']['style'], t0, s['dur'], nw) for s, t0, nw in zip(self.shots, self.starts, self.words)], self.hits, self.dur, f'{work}/sound.wav',
                   voices=voices, seed=self.seed, look=self.look)
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', f'{work}/video.mp4', '-i', f'{work}/sound.wav', '-map', '0:v', '-map', '1:a',
                        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out + '.tmp.mp4'], check=True)
        os.replace(out + '.tmp.mp4', out)
        return {'seconds': round(self.dur, 2), 'bytes': os.path.getsize(out)}

    def close(self):
        self.b.close(); self.p.stop()


def thumb_plan(plan):
    """The cover picture: the video's opening question over its clearest drawing (a ready scene from the middle of the steps).
    Returns a small plan and the moment to take: the drawing has arrived and the text has not started to leave."""
    shots = check(plan)
    hook = next((s for s in shots if s['text']['style'] == 'hook'), shots[0])
    steps = [s for s in shots if s['text']['style'] == 'step']
    ready = [s for s in steps if s['bg'].get('scene')]
    pool = (ready if len(ready) >= 2 else steps) or [hook]
    pick = pool[2 * len(pool) // 3]   # late in the steps, where the drawing shows the whole system
    n = (plan.get('thumb') or {}).get('shot')   # the plan may name the shot itself: "thumb": {"shot": <index in shots>}
    if isinstance(n, int) and 0 <= n < len(shots) and shots[n]['text']['style'] != 'brand': pick = shots[n]
    one = {'bg': pick['bg'], 'text': hook['text'], 'dur': max(pick['dur'], hook['dur'])}
    return {'shots': [one, {'bg': pick['bg'], 'text': {'style': 'brand'}, 'dur': 12}], 'look': plan.get('look'), 'series': plan.get('series')}, one['dur'] - 0.6


def thumb(plan, out):
    """Saves the cover as a 1080x1920 JPEG (YouTube allows at most 2 MB) with the logo at the foot."""
    p, T = thumb_plan(plan)
    r = Renderer(p)
    try: im = Image.fromarray(r.at(T)).convert('RGBA')
    finally: r.close()
    band = np.zeros((H, W, 4), np.uint8)
    k = np.clip((np.arange(H) - (H - 330)) / 330, 0, 1) ** 1.4   # a soft dark foot so the logo reads on any drawing
    band[..., 3] = (k * 225).astype(np.uint8)[:, None]
    im = Image.alpha_composite(im, Image.fromarray(band, 'RGBA'))
    logo = Image.open(os.path.join(HERE, 'logo.png')).convert('RGBA'); lw = 440
    logo = logo.resize((lw, round(logo.height * lw / logo.width)), Image.LANCZOS)
    im.alpha_composite(logo, ((W - lw) // 2, H - 70 - logo.height))
    im = im.convert('RGB')
    for q in (88, 80, 72):
        im.save(out, 'JPEG', quality=q, optimize=True, progressive=True)
        if os.path.getsize(out) < 1_900_000: break
    return {'thumb_bytes': os.path.getsize(out)}


if __name__ == '__main__':
    if '--thumb' in sys.argv:   # python3 render.py plan.json cover.jpg --thumb
        print(json.dumps(thumb(json.load(open(sys.argv[1])), sys.argv[2]))); sys.exit(0)
    plan = json.load(open(sys.argv[1])); r = Renderer(plan, need_audio='--at' not in sys.argv)
    try:
        if '--at' in sys.argv:
            for T in map(float, sys.argv[sys.argv.index('--at') + 1].split(',')):
                Image.fromarray(r.at(T)).save(f'{sys.argv[2]}_{T}.jpg', quality=88)
        else:
            print(json.dumps(r.video(sys.argv[2], os.path.splitext(sys.argv[2])[0] + '_work')))
    finally:
        r.close()
