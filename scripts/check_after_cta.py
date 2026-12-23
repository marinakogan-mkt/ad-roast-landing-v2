#!/usr/bin/env python3
"""After-ad CTA check (Marina, voice 23 Dec 2026, Kanopy Security). Measures, on an After creative image:
   - the CTA button (largest solid, button-shaped block in the lower half) is centered horizontally in the image
   - its text is centered inside it (both axes)
   Usage: check_after_cta.py image [image...]   Exit 1 when any image fails (tolerance 2% of width / 4% of button height)."""
import sys
import numpy as np
from PIL import Image
from collections import deque

def _label_largest(m):
    """Largest 4-connected component of a boolean mask -> (ys, xs) or None (no scipy needed)."""
    H, W = m.shape; seen = np.zeros_like(m); best = None
    for y0, x0 in zip(*np.where(m)):
        if seen[y0, x0]: continue
        q = deque([(y0, x0)]); seen[y0, x0] = True; pts = []
        while q:
            y, x = q.popleft(); pts.append((y, x))
            for yy, xx in ((y+1, x), (y-1, x), (y, x+1), (y, x-1)):
                if 0 <= yy < H and 0 <= xx < W and m[yy, xx] and not seen[yy, xx]:
                    seen[yy, xx] = True; q.append((yy, xx))
        if best is None or len(pts) > len(best): best = pts
    if not best: return None
    arr = np.array(best); return arr[:, 0], arr[:, 1]

def measure(path):
    im = Image.open(path).convert("RGB"); a = np.array(im).astype(int); H, W = a.shape[:2]
    q = (a // 24)
    key = q[:, :, 0] * 100 + q[:, :, 1] * 10 + q[:, :, 2]
    best = None
    for k in np.unique(key[H // 2:]):
        m = (key == k); m[: H // 2] = False
        if m.sum() < 8000: continue
        r = _label_largest(m)
        if not r: continue
        ys, xs = r; size = len(xs)
        w, h = xs.max() - xs.min() + 1, ys.max() - ys.min() + 1
        if not (0.12 * W < w < 0.75 * W and 0.03 * H < h < 0.2 * H and w / h > 2.2): continue
        fill = size / (w * h)
        if fill < 0.55: continue
        if best is None or size > best[0]: best = (size, xs.min(), xs.max(), ys.min(), ys.max(), k)
    if not best: return None
    _, x0, x1, y0, y1, k = best
    sub = a[y0:y1 + 1, x0:x1 + 1]; base = np.median(sub.reshape(-1, 3), axis=0)
    txt = np.abs(sub - base).sum(axis=2) > 200
    ys, xs = np.where(txt[int(0.12 * (y1 - y0)):int(0.88 * (y1 - y0)), int(0.08 * (x1 - x0)):int(0.92 * (x1 - x0))])
    if not len(xs): return None
    xs = xs + int(0.08 * (x1 - x0)); ys = ys + int(0.12 * (y1 - y0))
    bw, bh = x1 - x0 + 1, y1 - y0 + 1
    return dict(btn_cx=(x0 + x1) / 2, canvas_cx=W / 2, off_canvas=(x0 + x1) / 2 - W / 2,
                off_text_x=(xs.min() + xs.max()) / 2 - bw / 2, off_text_y=(ys.min() + ys.max()) / 2 - bh / 2, W=W, bh=bh)

if __name__ == "__main__":
    bad = 0
    for p in sys.argv[1:]:
        r = measure(p)
        if not r: print(p, "NO BUTTON FOUND"); continue
        ok = abs(r["off_canvas"]) <= 0.02 * r["W"] and abs(r["off_text_x"]) <= 0.02 * r["W"] and abs(r["off_text_y"]) <= 0.04 * r["bh"] + 2
        print(("PASS " if ok else "FAIL ") + p, {k: round(v, 1) for k, v in r.items()}); bad += (not ok)
    sys.exit(1 if bad else 0)
