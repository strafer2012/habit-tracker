#!/usr/bin/env python3
"""Сжимает PNG-иконки приложения (палитра 256 цветов с дизерингом, без видимых полос).
Запускать после scripts/make-icons.mjs:  python3 scripts/compress-icons.py
Было ~520 КБ на три иконки, стало ~30 КБ — их скачивает каждый при установке приложения."""
import os
from PIL import Image

DIR = os.path.join(os.path.dirname(__file__), '..', 'public', 'icons')
for f in ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png']:
    path = os.path.join(DIR, f)
    src = Image.open(path).convert('RGBA')
    alpha = src.getchannel('A')
    has_alpha = alpha.getextrema()[0] < 255
    rgb = Image.new('RGB', src.size, (0, 0, 0))
    rgb.paste(src, (0, 0), src)
    q = rgb.quantize(colors=255 if has_alpha else 256, method=Image.Quantize.MEDIANCUT,
                     dither=Image.Dither.FLOYDSTEINBERG)
    before = os.path.getsize(path)
    if has_alpha:
        q.putpalette(q.getpalette()[:255 * 3] + [0, 0, 0])
        px, a = q.load(), alpha.load()
        for y in range(src.size[1]):
            for x in range(src.size[0]):
                if a[x, y] < 128:
                    px[x, y] = 255
        q.save(path, optimize=True, transparency=255)
    else:
        q.save(path, optimize=True)
    print(f'{f}: {before} -> {os.path.getsize(path)}')
