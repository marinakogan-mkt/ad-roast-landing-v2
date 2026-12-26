#!/usr/bin/env python3
"""Builds the After-image font library: fonts/after/*.woff2 + manifest.json + LICENSES.txt (26 Dec 2026,
ped-1226-generador-imagenes-dom-rerender-preview).

Only SIL OFL fonts ship (the prototype's Apple system fonts cannot). Source TTFs: gtm-flywheel
campaigns/2026-12-11-ad-disenos/_assets/fonts/. Python stdlib only (this Mac has no fontTools / brotli):
the WOFF2 is written with null transforms and a Brotli stream made of UNCOMPRESSED meta-blocks, which is
a valid WOFF2 (Chromium's OTS + google/woff2 decoder accept it) but not a small one. If fontTools + brotli
are installed later, run with --compress to write real Brotli + Latin subset files instead (about 4x smaller).

Usage: python3 scripts/build_after_fonts.py [--src DIR] [--compress]
"""
import json, os, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = '/Users/marin/gtm-flywheel-main/campaigns/2026-12-11-ad-disenos/_assets/fonts/'
OUT = os.path.join(ROOT, 'fonts', 'after')

# family id (CSS name used by after-dom.js), file, weight range or fixed weight, style classes for the capture hint
LIB = [
    ('ARF Inter', 'Inter[opsz,wght].ttf', '100 900', ['grotesque', 'neo-grotesque']),
    ('ARF DM Sans', 'DMSans[opsz,wght].ttf', '100 1000', ['geometric', 'grotesque']),
    ('ARF Plus Jakarta Sans', 'PlusJakartaSans-VariableFont_wght.ttf', '200 800', ['geometric', 'rounded']),
    ('ARF Wix Madefor Display', 'WixMadeforDisplay[wght].ttf', '400 800', ['humanist', 'grotesque']),
    ('ARF Montserrat', 'Montserrat[wght].ttf', '100 900', ['geometric', 'wide']),
    ('ARF Poppins', 'Poppins-Light.ttf', '300', ['geometric', 'rounded']),
    ('ARF Poppins', 'Poppins-Regular.ttf', '400', ['geometric', 'rounded']),
    ('ARF Poppins', 'Poppins-Medium.ttf', '500', ['geometric', 'rounded']),
    ('ARF Poppins', 'Poppins-SemiBold.ttf', '600', ['geometric', 'rounded']),
    ('ARF Poppins', 'Poppins-Bold.ttf', '700', ['geometric', 'rounded']),
]
# weights the matcher tries per family (inside the file's range)
TRY = {'ARF Inter': [300, 400, 500, 600, 700, 800, 900], 'ARF DM Sans': [300, 400, 500, 600, 700, 800, 900],
       'ARF Plus Jakarta Sans': [300, 400, 500, 600, 700, 800], 'ARF Wix Madefor Display': [400, 500, 600, 700, 800],
       'ARF Montserrat': [300, 400, 500, 600, 700, 800, 900], 'ARF Poppins': [300, 400, 500, 600, 700]}


def read_sfnt(path):
    b = open(path, 'rb').read()
    flavor, n = struct.unpack('>IH', b[:6])
    tabs = []
    for i in range(n):
        tag, _cs, off, ln = struct.unpack('>4sIII', b[12 + 16 * i:28 + 16 * i])
        tabs.append((tag, b[off:off + ln]))
    tabs.sort(key=lambda t: t[0])
    return flavor, tabs


def base128(v):
    out = [v & 0x7F]; v >>= 7
    while v:
        out.append(0x80 | (v & 0x7F)); v >>= 7
    return bytes(reversed(out))


class Bits:
    def __init__(self): self.buf = bytearray(); self.acc = 0; self.n = 0
    def put(self, v, k):
        for i in range(k):
            self.acc |= ((v >> i) & 1) << self.n; self.n += 1
            if self.n == 8: self.buf.append(self.acc); self.acc = 0; self.n = 0
    def align(self):
        if self.n: self.buf.append(self.acc); self.acc = 0; self.n = 0
    def raw(self, data): self.align(); self.buf += data


def brotli_stored(data, chunk=1 << 16):
    """RFC 7932 stream of uncompressed meta-blocks (WBITS 16), then an empty last meta-block."""
    w = Bits(); w.put(0, 1)                      # WBITS = 16
    for i in range(0, len(data), chunk):
        part = data[i:i + chunk]
        w.put(0, 1)                              # ISLAST = 0
        w.put(0, 2)                              # MNIBBLES = 4
        w.put(len(part) - 1, 16)                 # MLEN - 1
        w.put(1, 1)                              # ISUNCOMPRESSED
        w.raw(part)
    w.put(1, 1); w.put(1, 1); w.align()          # ISLAST, ISLASTEMPTY
    return bytes(w.buf)


def woff2(path):
    flavor, tabs = read_sfnt(path)
    dirs = b''; stream = b''
    for tag, data in tabs:
        flags = 63 | ((3 << 6) if tag in (b'glyf', b'loca') else 0)   # arbitrary tag; glyf/loca: null transform (3)
        dirs += bytes([flags]) + tag + base128(len(data))
        stream += data
    comp = brotli_stored(stream)
    sfnt_size = 12 + 16 * len(tabs) + sum((len(d) + 3) & ~3 for _, d in tabs)
    total = 48 + len(dirs) + len(comp)
    total_p = (total + 3) & ~3
    hdr = struct.pack('>4sIIHHIIHHIIIII', b'wOF2', flavor, total_p, len(tabs), 0, sfnt_size, len(comp), 1, 0, 0, 0, 0, 0, 0)
    return (hdr + dirs + comp).ljust(total_p, b'\0')


def name_strings(path):
    flavor, tabs = read_sfnt(path)
    t = dict(tabs).get(b'name', b'')
    _fmt, cnt, so = struct.unpack('>HHH', t[:6]); out = {}
    for i in range(cnt):
        pid, eid, lid, nid, ln, off = struct.unpack('>HHHHHH', t[6 + 12 * i:18 + 12 * i])
        if nid in (0, 1, 13, 14) and pid == 3 and nid not in out:
            out[nid] = t[so + off:so + off + ln].decode('utf-16-be', 'replace')
    return out


def main():
    src = SRC
    if '--src' in sys.argv: src = sys.argv[sys.argv.index('--src') + 1]
    compress = '--compress' in sys.argv
    os.makedirs(OUT, exist_ok=True)
    faces, fams, lic = [], {}, []
    for fam, fn, wt, classes in LIB:
        p = os.path.join(src, fn)
        nm = name_strings(p)
        if 'OFL' not in (nm.get(13, '') + nm.get(14, '')) and 'Open Font License' not in nm.get(13, ''):
            raise SystemExit('not OFL, refusing to ship: %s' % fn)
        out = fn.replace('[', '-').replace(']', '').replace(',', '-').rsplit('.', 1)[0] + '.woff2'
        if compress:
            from fontTools import subset  # optional path, needs fontTools + brotli
            opts = subset.Options(); opts.flavor = 'woff2'; opts.layout_features = ['*']
            f = subset.load_font(p, opts); s = subset.Subsetter(opts)
            s.populate(unicodes=list(range(0x20, 0x7F)) + list(range(0xA0, 0x180)) + [0x2018, 0x2019, 0x201C, 0x201D, 0x2013, 0x2014, 0x2026, 0x20AC])
            s.subset(f); subset.save_font(f, os.path.join(OUT, out), opts)
        else:
            open(os.path.join(OUT, out), 'wb').write(woff2(p))
        faces.append({'family': fam, 'file': out, 'weight': wt, 'bytes': os.path.getsize(os.path.join(OUT, out))})
        fams.setdefault(fam, {'family': fam, 'classes': classes, 'weights': TRY[fam]})
        lic.append('%s (%s)\n  %s\n  License: %s %s\n' % (fam.replace('ARF ', ''), fn, nm.get(0, ''), nm.get(13, '')[:160].replace('\n', ' '), nm.get(14, '')))
    man = {'_doc': 'After-image font library (SIL OFL 1.1 only). Built by scripts/build_after_fonts.py. '
                   'after-dom.js loads these faces lazily; family names are prefixed ARF so they never clash with page fonts.',
           'faces': faces, 'families': list(fams.values()), 'compressed': compress}
    json.dump(man, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=1)
    open(os.path.join(OUT, 'LICENSES.txt'), 'w').write(
        'Fonts in this folder are licensed under the SIL Open Font License 1.1 (https://openfontlicense.org).\n'
        'Copyright and license strings below are read from each font file\'s own name table.\n\n' + '\n'.join(lic))
    print(json.dumps({'faces': len(faces), 'total_bytes': sum(f['bytes'] for f in faces), 'compressed': compress}))


if __name__ == '__main__':
    main()
