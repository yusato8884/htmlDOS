#!/usr/bin/env python3
"""Build the single-file index.html from src/ and disks/.

usage: python3 tools/build.py
"""
import base64, hashlib, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = lambda *a: os.path.join(ROOT, *a)

t = open(P('src', 'template.html'), encoding='utf-8').read()
node_only = "if (typeof module !== 'undefined' && typeof CPU === 'undefined') { var { CPU } = require('./cpu.js'); }"
for tag, name in (('FONTS', 'fonts.js'), ('CPU', 'cpu.js'), ('PC', 'pc.js'), ('KEYS', 'keys.js')):
    t = t.replace('/*__%s__*/' % tag, open(P('src', name), encoding='utf-8').read().replace(node_only, ''))
h = hashlib.sha1()
for key, name in (('A', 'a.img.gz'), ('B', 'b.img.gz'), ('C', 'hdd.img.gz')):
    data = open(P('disks', name), 'rb').read()
    h.update(data)
    t = t.replace('__IMG_%s__' % key, base64.b64encode(data).decode())
t = t.replace('__IMG_TAG__', h.hexdigest()[:12])
open(P('index.html'), 'w', encoding='utf-8').write(t)
print('index.html', len(t), 'bytes')
