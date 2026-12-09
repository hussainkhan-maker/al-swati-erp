# Music and sound effects for the automatic videos, made here with numpy (no outside music, so no copyright claims).
# make(shots, hits, dur, out_wav, voices, seed, look): shots = [(style, start, length, words)], hits = text landings in seconds,
# voices = [(mp3 path, start in seconds)] the narrator's lines, seed = varies key, tempo and melody, look = the video's mood.
# Until 9 Dec 2026 every video had the very same tune (one fixed seed); now each look has its own groove and chords, and the
# seed moves the key, the tempo and the melody, so no two videos sound alike.
import subprocess, wave
import numpy as np
from scipy.signal import lfilter

SR = 48000
# chord progressions: (semitones from the key's root, 'm' minor or 'M' major), one chord per bar
PROGS = {'a': [(0, 'm'), (-4, 'M'), (-2, 'M'), (-5, 'm')],    # i  VI VII v   (the old one)
         'b': [(0, 'm'), (5, 'm'), (-4, 'M'), (-5, 'M')],     # i  iv VI  V   tense
         'c': [(0, 'M'), (7, 'M'), (9, 'm'), (5, 'M')],       # I  V  vi  IV  warm
         'd': [(0, 'm'), (-4, 'M'), (3, 'M'), (-2, 'M')],     # i  VI III VII bright
         'e': [(0, 'm'), (-2, 'M'), (-4, 'M'), (-2, 'M')]}    # i  VII VI VII steady
# per look: tempo, progressions to choose from, bass pattern, drum pattern, pad brightness, plucked melody or not
MOODS = {'gold':      dict(bpm=120, progs='ad', bass='eighths', drums='four', bright=.25, pluck=False),
         'blueprint': dict(bpm=108, progs='ea', bass='offbeat', drums='half', bright=.12, pluck=True),
         'alert':     dict(bpm=126, progs='b', bass='drive', drums='four', bright=.35, pluck=False),
         'sand':      dict(bpm=94, progs='c', bass='quarters', drums='soft', bright=.18, pluck=True),
         'fresh':     dict(bpm=112, progs='dc', bass='synco', drums='four', bright=.2, pluck=True),
         'brand':     dict(bpm=88, progs='ea', bass='quarters', drums='soft', bright=.14, pluck=True)}   # a calm lo-fi tech beat


def load_voice(path):
    raw = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', path, '-ac', '2', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).astype(np.float64)


def make(shots, hits, dur, out, voices=None, seed=None, look='gold'):
    N = int(SR * dur) + 1
    rng = np.random.default_rng(5 if seed is None else seed)
    mood = MOODS.get(look, MOODS['gold'])
    L = np.zeros(N); R = np.zeros(N)

    def add(sig, t0, gain=1.0, pan=0.0):
        i = int(t0 * SR); j = min(N, i + len(sig))
        if i < 0 or i >= N or j <= i: return
        s = sig[:j - i] * gain
        L[i:j] += s * np.sqrt((1 - pan) / 2) * 1.414; R[i:j] += s * np.sqrt((1 + pan) / 2) * 1.414

    def env(n, a, d):
        t = np.arange(n) / SR
        return np.minimum(1, t / max(a, 1e-4)) * np.exp(-np.maximum(0, t - a) / d)

    def lp(x, fc):
        a = np.exp(-2 * np.pi * fc / SR)
        return lfilter([1 - a], [1, -a], x)

    def hp(x, fc): return x - lp(x, fc)
    def noise(sec): return rng.standard_normal(int(sec * SR))

    def kick(gain=1.0):
        n = int(0.45 * SR); t = np.arange(n) / SR
        f = 45 + 95 * np.exp(-t / 0.035)
        return np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, 0.002, 0.16) * gain
    def hat(dec=0.04): x = hp(noise(0.12), 7000); return x * env(len(x), 0.001, dec) * 0.25
    def clap():
        x = hp(lp(noise(0.25), 6000), 900); e = env(len(x), 0.001, 0.07)
        for d in (0.012, 0.024): e[int(d * SR):] += 0.6 * env(len(x) - int(d * SR), 0.001, 0.05)
        return x * e * 0.35
    def boom(gain=1.0):
        n = int(1.4 * SR); t = np.arange(n) / SR
        s = np.sin(2 * np.pi * np.cumsum(32 + 70 * np.exp(-t / 0.08)) / SR) * env(n, 0.003, 0.45)
        return (s + lp(noise(1.4), 900) * env(n, 0.001, 0.08) * 0.35) * gain
    def clink(base=1250, gain=1.0):
        n = int(0.9 * SR); t = np.arange(n) / SR; s = np.zeros(n)
        for m, a, d in ((1.0, 1, .28), (2.76, .6, .18), (5.4, .35, .1), (8.9, .2, .06)): s += a * np.sin(2 * np.pi * base * m * t) * np.exp(-t / d)
        return s * 0.22 * gain
    def thud(gain=1.0):
        n = int(0.8 * SR); t = np.arange(n) / SR
        s = np.sin(2 * np.pi * (60 + 50 * np.exp(-t / 0.03)) * t) * env(n, 0.002, 0.18)
        return (s + lp(noise(0.8), 1500) * env(n, 0.001, 0.05) * 0.6) * gain
    def whoosh(sec, up=True, gain=1.0):
        x = noise(sec); k = np.linspace(0, 1, len(x))
        return hp(lp(x, 4000), 250) * (k ** 2 if up else np.sin(np.pi * k) ** 1.5) * 0.35 * gain
    def pop(f=660):
        n = int(0.25 * SR); t = np.arange(n) / SR
        return np.sin(2 * np.pi * f * t * (1 + 0.6 * np.exp(-t / 0.02))) * env(n, 0.001, 0.06) * 0.35
    def tick(): x = hp(noise(0.05), 2500); return x * env(len(x), 0.0005, 0.012) * 0.25
    def chime(f0=880):
        n = int(2.5 * SR); t = np.arange(n) / SR; s = np.zeros(n)
        for m, a in ((1, 1), (2, .4), (3, .2), (1.5, .3)): s += a * np.sin(2 * np.pi * f0 * m * t)
        return s * env(n, 0.003, 0.9) * 0.12

    # music bed: a pad, a bass line and drums in the look's groove; the key, tempo and melody move with the seed
    t = np.arange(N) / SR
    beat = 60.0 / (mood['bpm'] + int(rng.integers(-4, 5))); bar = 4 * beat; e8 = beat / 2
    key = int(rng.choice([-3, -2, 0, 2, 3, 5]))
    prog = PROGS[mood['progs'][int(rng.integers(len(mood['progs'])))]]
    if rng.random() < .5: prog = prog[:2] + prog[2:][::-1]   # the same chords in another order now and then
    def hz(semi):   # A1 = 55 Hz moved by the key and the chord, kept in the bass range 41-62 Hz
        f = 55.0 * 2 ** ((key + semi) / 12)
        while f > 62: f /= 2
        while f < 41: f *= 2
        return f
    chords = []
    for semi, q in prog:
        r = hz(semi); third = 3 if q == 'm' else 4
        chords.append((r, r * 2, r * 2 * 2 ** (third / 12) * 2, r * 2 * 2 ** (7 / 12) * 2, r * 4))
    pad = np.zeros(N); bright = mood['bright']
    pattern = [int(x) for x in rng.permutation([1, 2, 3, 4])]   # the melody's order of chord notes
    for i in range(int(dur / bar) + 1):
        a, b = i * bar, min(dur, (i + 1) * bar); ia, ib = int(a * SR), int(b * SR)
        if ia >= N or ib <= ia: break
        seg = t[ia:ib] - a; ch = chords[i % 4]; s = np.zeros(ib - ia)
        for f in ch[2:4] + (ch[1],):
            for det in (-0.6, 0.6): s += np.sin(2 * np.pi * (f + det) * seg) + bright * np.sin(2 * np.pi * 2 * (f + det) * seg)
        pad[ia:ib] += s * np.minimum(1, seg / 0.25) * np.minimum(1, (b - a - seg) / 0.25) * 0.033
        # bass
        if mood['bass'] == 'eighths': steps = [(k * e8, 1 + (k % 4 == 3)) for k in range(8)]
        elif mood['bass'] == 'offbeat': steps = [(k * beat + e8, 1) for k in range(4)]
        elif mood['bass'] == 'drive': steps = [(k * e8 / 2, 1 + (k % 8 == 6)) for k in range(16)]
        elif mood['bass'] == 'quarters': steps = [(0, 1), (beat * 1.5, 1), (beat * 2, 1), (beat * 3.5, 2)]
        else: steps = [(0, 1), (beat * .75, 1), (beat * 1.5, 1), (beat * 2.5, 2), (beat * 3, 1)]
        for off, mul in steps:
            tb = a + off
            if 0.4 <= tb < dur - 0.6:
                n = int(min(0.22, e8 * .9) * SR); tt = np.arange(n) / SR
                add(np.tanh(2 * np.sin(2 * np.pi * ch[0] * mul * tt)) * env(n, 0.004, 0.09) * 0.2, tb)
        # a plucked melody on the chord notes (some looks), from the second bar
        if mood['pluck'] and i >= 1:
            notes = [ch[1] * 2, ch[2] * 2, ch[3] * 2, ch[4] * 2]
            for k in range(8):
                tb = a + k * e8
                if k % 2 == 1 and rng.random() < .35: continue
                if tb >= dur - 0.8: break
                f = notes[pattern[k % 4] - 1]; n = int(0.35 * SR); tt = np.arange(n) / SR
                pl = (np.sin(2 * np.pi * f * tt) + .3 * np.sin(2 * np.pi * 2 * f * tt)) * env(n, 0.002, 0.12) * 0.07
                add(pl, tb, pan=.35 * (-1) ** k)
    pad = lp(pad, 1800) * np.interp(t, [0, 0.3, dur - 0.8, dur], [0.5, 1, 1, 0.35]); L += pad; R += pad
    first = shots[1][1] if len(shots) > 1 else 3.5
    for k in range(int(dur / e8) + 1):
        tb = k * e8; on_beat = k % 2 == 0; beat_no = (k // 2) % 4
        if not (0.4 <= tb < dur - 0.5): continue
        d = mood['drums']
        if d == 'four' and on_beat: add(kick(0.85), tb)
        if d in ('half', 'soft') and on_beat and beat_no in (0, 2): add(kick(0.8 if d == 'half' else 0.6), tb)
        if tb < first: continue
        if d in ('four', 'half') and not on_beat: add(hat(), tb, pan=0.3)
        if d == 'soft' and not on_beat: add(hat(0.025), tb, 0.6, pan=0.3)
        if on_beat and beat_no in (1, 3) and d != 'soft': add(clap(), tb, pan=-0.1)
        if d == 'soft' and on_beat and beat_no == 3: add(clap(), tb, 0.5, pan=-0.1)

    # sound design, following each text style (same timings as text.html)
    add(boom(0.5), 0.05)
    for style, s0, ln, nw in shots:
        if s0 > 0: add(whoosh(0.45, True, 0.9), s0 - 0.3); add(boom(0.55), s0)
        if ln > 4.2 and style != 'brand': add(whoosh(0.35, True, 0.5), s0 + ln * .5 - 0.25, pan=-.3)   # the mid-shot zoom step
        if style == 'hook':
            for i in range(nw): add(whoosh(0.3, True, 0.6), s0 + 0.3 + i * .26 - .02, pan=(-1) ** i * .3)
            for k in range(30): add(tick(), s0 + 0.7 + nw * .26 + k * .03, 0.35, pan=-.5 + k * .03)
        if style in ('step', 'drop'):
            add(chime(660), s0 + .2); add(whoosh(0.5, False, 0.5), s0 + .55, pan=.4)
            for k in range(30): add(tick(), s0 + 1.0 + k * .03, 0.3, pan=.4 - k * .02)
        if style == 'step':
            for i in range(3): add(pop(620 - 100 * i), s0 + 1.6 + i * .25, .7)
        if style == 'drop':
            for i in range(nw): add(whoosh(0.35, False, 0.6), s0 + min(ln - 1.3, 2.2 + i * .25) - .05); add(clink(1400 + 200 * i, 0.5), s0 + min(ln - 1.3, 2.2 + i * .25) + .38)
        if style == 'swap':
            add(whoosh(0.25, True, 0.8), s0 + .95); add(pop(780), s0 + 1.5); add(chime(990), s0 + 1.85)
        if style == 'stack':
            for i, d in enumerate((.3, .75, 1.2)): add(pop(560 + 110 * i), s0 + d + .1, .45); add(thud(0.4), s0 + d + .3)
        if style == 'big':
            add(chime(784), s0 + .9)
        if style == 'brand':
            add(chime(660), s0 + 1.5); add(chime(990), s0 + 1.8)
            for i in range(4): add(pop(600 + 60 * i), s0 + 1.6 + i * .25, .35)
    for h in hits: add(thud(0.6), h)

    mix = np.stack([L, R], 1)
    mix = mix / max(1e-6, np.percentile(np.abs(mix), 99.95)) * 0.8
    mix = np.tanh(mix * 1.1) / np.tanh(1.1); mix *= 0.89 / np.max(np.abs(mix))
    if voices:   # the narrator: music and effects step back under the voice and come up again between lines
        V = np.zeros((N, 2))
        for path, t0 in voices:
            v = load_voice(path); i = int(t0 * SR); j = min(N, i + len(v))
            if 0 <= i < N: V[i:j] += v[:j - i]
        V *= 0.85 / max(1e-6, np.percentile(np.abs(V), 99.9))
        blk = int(0.01 * SR); mono = np.abs(V).mean(1)
        nb = N // blk; rms = np.sqrt((mono[:nb * blk].reshape(nb, blk) ** 2).mean(1))
        talk = (rms > 0.03).astype(float)
        talk = np.convolve(talk, np.ones(31), 'same') > 0          # held 150 ms on both sides of a word
        talk = np.convolve(talk.astype(float), np.ones(12) / 12, 'same')   # smooth 120 ms
        duck = np.ones(N); duck[:nb * blk] = 1 - 0.6 * np.repeat(talk, blk)
        mix = mix * 0.45 * duck[:, None] + V
        mix = np.tanh(mix * 1.05) / np.tanh(1.05); mix *= 0.9 / max(1e-6, np.max(np.abs(mix)))   # 1 dB of room for the AAC encoder
    f = int(0.6 * SR); mix[-f:] *= np.linspace(1, 0.15, f)[:, None]
    with wave.open(out, 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype('<i2').tobytes())
