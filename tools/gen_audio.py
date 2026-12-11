#!/usr/bin/env python3
"""Generates every game sound as an original 22.05 kHz mono 16-bit WAV (no third-party audio).
Output: web/assets/audio/*.wav + web/assets/audio/LICENSE.txt. Deterministic (fixed seeds)."""
import os, wave
import numpy as np
from scipy.signal import lfilter, butter, sosfilt

SR = 22050
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'web', 'assets', 'audio')
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(1234)
T = lambda d: np.arange(int(d * SR)) / SR
noise = lambda d: rng.standard_normal(int(d * SR))
def lp(x, fc, o=2): return sosfilt(butter(o, min(fc, SR / 2 - 100), 'low', fs=SR, output='sos'), x)
def hp(x, fc, o=2): return sosfilt(butter(o, fc, 'high', fs=SR, output='sos'), x)
def bp(x, lo, hi, o=2): return sosfilt(butter(o, [lo, min(hi, SR / 2 - 100)], 'band', fs=SR, output='sos'), x)
def env(d, a, r): t = T(d); e = np.minimum(t / max(a, 1e-4), 1) * np.exp(-t / r); return e
def expdec(d, tau): return np.exp(-T(d) / tau)
def sine(f, d, ph=0): return np.sin(2 * np.pi * (f if np.ndim(f) else f * T(d)) + ph) if np.ndim(f) == 0 else np.sin(2 * np.pi * np.cumsum(f) / SR + ph)
def place(parts, d):
    out = np.zeros(int(d * SR))
    for at, x in parts:
        i = int(at * SR); n = min(len(x), len(out) - i)
        if n > 0: out[i:i + n] += x[:n]
    return out
def reverb(x, wet=0.25, tail=0.35):
    ir = noise(tail) * expdec(tail, tail / 4); ir[0] = 0
    y = np.convolve(x, ir[:int(0.35 * SR)] * 0.02, 'full')[:len(x)]
    return x + wet * y / (np.max(np.abs(y)) + 1e-9) * np.max(np.abs(x))
def loopable(x, fade=0.5):
    n = int(fade * SR); y = x[:-n].copy(); y[:n] = y[:n] * np.linspace(0, 1, n) + x[-n:] * np.linspace(1, 0, n); return y
def write(name, x, peak=0.85):
    x = x - np.mean(x); x = x / (np.max(np.abs(x)) + 1e-9) * peak
    with wave.open(os.path.join(OUT, name + '.wav'), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((x * 32767).astype('<i2').tobytes())

# ---- footsteps / floor ----
for i, f in enumerate([95, 80, 110], 1):                       # wooden floor: low thump + dull noise
    d = 0.22; write(f'footstep_wood_{i}', env(d, .003, .05) * lp(noise(d), 700) * .7 + env(d, .002, .06) * sine(f * (1 + .1 * i), d) * .8)
for i, f in enumerate([1800, 2300], 1):                        # tile: sharp tick
    d = 0.16; write(f'footstep_tile_{i}', env(d, .001, .018) * bp(noise(d), 900, 4200) + env(d, .001, .03) * sine(f * .1, d) * .6)
for i, (a, b) in enumerate([(110, 210), (190, 120)], 1):       # floorboard creak: swept saw with tremolo
    d = 0.8; t = T(d); f = a + (b - a) * (t / d) ** 1.5 + 6 * np.sin(2 * np.pi * 23 * t); saw = 2 * ((np.cumsum(f) / SR) % 1) - 1
    write(f'creak_floor_{i}', bp(saw, 150, 1200) * np.sin(np.pi * t / d) ** 1.5 * (0.7 + .3 * np.sin(2 * np.pi * 17 * t)))
for i, f in enumerate([60, 48], 1):                            # ghost steps: heavy, wet
    d = 0.4; write(f'ghost_step_{i}', env(d, .004, .09) * sine(f, d) + env(d, .01, .12) * lp(noise(d), 260) * .9 + env(d, .004, .03) * bp(noise(d), 1200, 3000) * .25)

# ---- doors, objects ----
for i, (a, b) in enumerate([(150, 330), (400, 190)], 1):       # long door creaks
    d = 1.5; t = T(d); f = a + (b - a) * (t / d) + 14 * np.sin(2 * np.pi * 9 * t) + 8 * rng.standard_normal(len(t)).cumsum() / 200
    saw = 2 * ((np.cumsum(f) / SR) % 1) - 1; write(f'door_creak_{i}', (bp(saw, 200, 1500) * 0.8 + bp(saw, 1500, 3200) * 0.4) * np.sin(np.pi * t / d) ** 0.8)
write('door_open', place([(0, env(.08, .001, .02) * bp(noise(.08), 1500, 5000)), (.05, env(.45, .08, .15) * bp(noise(.45), 300, 1500) * .4)], .5))
write('door_close', env(.45, .002, .09) * lp(noise(.45), 400) + env(.45, .002, .1) * sine(70, .45) * 1.2 + place([(.0, env(.05, .001, .01) * bp(noise(.05), 2000, 6000))], .45))
write('door_slam', reverb(env(.8, .001, .16) * lp(noise(.8), 600) * 1.2 + env(.8, .001, .22) * sine(52, .8) * 1.4 + env(.8, .001, .03) * hp(noise(.8), 1500) * .5, .5))
write('door_locked', place([(k * .13, env(.06, .001, .012) * bp(noise(.06), 1200, 4500) + env(.06, .001, .02) * sine(340 + 40 * k, .06)) for k in range(4)], .65))
tw = lambda fs, d, tau: sum(env(d, .001, tau * (1 - .12 * k)) * sine(f, d) / (k + 1) for k, f in enumerate(fs))
write('key_pickup', tw([2310, 3470, 4980, 6120], .6, .12))
write('drawer_slide', env(.7, .08, .3) * bp(noise(.7), 120, 1100) * (0.6 + .4 * np.sin(2 * np.pi * 14 * T(.7))) + place([(.62, env(.08, .001, .02) * lp(noise(.08), 900))], .7))
write('note_rustle', env(.45, .01, .08) * hp(noise(.45), 2000) * (0.5 + .5 * np.abs(np.sin(2 * np.pi * 19 * T(.45)))))
write('switch_click', place([(0, env(.03, .0005, .006) * bp(noise(.03), 1800, 7000)), (.05, env(.03, .0005, .008) * bp(noise(.03), 900, 4000) * .7)], .1))

# ---- ghost / paranormal ----
for i, (f0, rate) in enumerate([(3.4, 130), (2.6, 110)], 1):   # whisper: formant-filtered noise, syllable-rate amplitude
    d = 2.0; t = T(d); sy = np.clip(np.sin(2 * np.pi * f0 * t) + .4 * np.sin(2 * np.pi * (f0 * 1.7) * t + 1), 0, 1) * np.sin(np.pi * t / d)
    n = noise(d); w = bp(n, 700, 1300) * 1.0 + bp(n, 1800, 3200) * .8 + hp(n, 4500) * .25
    write(f'whisper_{i}', reverb(w * sy ** 1.2, .6))
for i, f in enumerate([88, 72], 1):                            # distant knocks: three muffled thumps
    k = lambda: env(.3, .002, .05) * (sine(f, .3) + lp(noise(.3), 300) * .6)
    write(f'knock_distant_{i}', reverb(place([(0, k()), (.38, k() * .9), (.8 + .1 * i, k() * 1.05)], 1.3) * .8, .45))
write('apparition_sting', reverb((sine(310, 1.6) + sine(327, 1.6) + .7 * sine(466, 1.6) + .6 * bp(noise(1.6), 2500, 6000)) * np.sin(np.pi * T(1.6) / 1.6) ** 2 * (0.2 + 1.6 * T(1.6) / 1.6) + env(1.6, .005, .5) * sine(46, 1.6) * 1.4, .4))
write('hunt_start', reverb(env(2.2, .005, .7) * (sine(41, 2.2) * 1.5 + lp(noise(2.2), 200)) + np.minimum(T(2.2) / 1.6, 1) * (sine(233 * (1 + .2 * T(2.2)), 2.2) + sine(247 * (1 + .2 * T(2.2)), 2.2)) * .5 * np.exp(-np.maximum(T(2.2) - 1.6, 0) * 6) + env(2.2, .002, .08) * hp(noise(2.2), 1800) * .8, .4))
hb = lambda g: env(.3, .004, .06) * sine(52, .3) * g + env(.3, .004, .05) * lp(noise(.3), 180) * .5 * g
write('hunt_loop', place([(k * (60 / 90) + o, hb(g)) for k in range(6) for o, g in ((0, 1), (.22, .7))], 4.0) + .25 * sine(55, 4.0) * (0.6 + .4 * np.sin(2 * np.pi * 0.5 * T(4.0))), .85)
write('hunt_end', reverb((sine(220 * np.exp(-T(2.5) * .5), 2.5) * .6 + bp(noise(2.5), 400, 1800) * .5) * np.exp(-T(2.5) / 0.9) * np.minimum(T(2.5) / .1, 1), .5))

# ---- ambience (seamless loops) ----
d = 9.0; n = lp(noise(d), 500, 2) * (0.5 + 0.5 * lp(noise(d), 0.35, 1) / (np.std(lp(noise(d), 0.35, 1)) + 1e-9) * .6); write('wind_loop', loopable(bp(n, 90, 900) * (0.6 + .4 * np.sin(2 * np.pi * T(d) / d * 3)) + lp(noise(d), 180) * .5), .6)
d = 8.0; t = T(d); write('drone_loop', sum(a * sine(f, d) for f, a in [(38, 1), (55, .8), (82.5, .5), (110, .25)]) * (0.8 + .2 * np.sin(2 * np.pi * 0.25 * t)) + .15 * lp(noise(d), 120), .55)

open(os.path.join(OUT, 'LICENSE.txt'), 'w').write("All files in this folder were synthesised by tools/gen_audio.py (original work, no samples or third-party audio).\nThey are released under CC0 1.0 (public domain). Replace/extend freely.\n")
print(len(os.listdir(OUT)) - 1, 'wav files,', sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT)) // 1024, 'KiB')
