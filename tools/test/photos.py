"""For "run.sh photos". photos.py <wallpaper.png> paints the wallpaper; photos.py <folder> <target> cuts the pictures out."""
import os, re, sys

import numpy as np
from PIL import Image

if len(sys.argv) == 2: # northern lights over hills, from formulas
    width, height = 1920, 1080
    x, y = np.meshgrid(np.linspace(0, 1, width), np.linspace(0, 1, height))
    picture = np.stack([8 + 22 * y, 14 + 34 * y, 40 + 46 * y], axis=2)
    for middle, wide, colour, turn in ((0.34, 0.16, (30, 190, 150), 0.0), (0.24, 0.10, (90, 90, 220), 1.7), (0.46, 0.09, (150, 60, 170), 3.1)):
        line = middle + 0.09 * np.sin(5 * x + turn) + 0.035 * np.sin(13 * x + 2 * turn)
        light = np.exp(-np.where(y < line, (line - y) / wide, (y - line) / (wide * 0.35)) ** 1.0) * (0.65 + 0.35 * np.sin(23 * x + turn + 3 * y))
        picture += light[..., None] * np.array(colour) * 0.75
    for base, high, shade in ((0.74, 0.05, (16, 38, 58)), (0.83, 0.06, (10, 24, 38)), (0.93, 0.05, (6, 13, 22))):
        hill = base + high * np.sin(6 * x + 40 * base) * np.cos(3.3 * x) + 0.012 * np.sin(31 * x + 9 * base)
        edge = np.clip((y - hill) * height, 0, 1)[..., None]
        picture = picture * (1 - edge) + np.array(shade) * edge
    Image.fromarray(np.clip(picture + np.random.default_rng(1).normal(0, 0.8, picture.shape), 0, 255).astype("uint8")).save(sys.argv[1])
else:
    folder, target = sys.argv[1:]
    os.makedirs(target, exist_ok=True)
    load = lambda name: Image.open(f"{folder}/photos-take-{name}.png").convert("RGB")
    left, top, wide, high = map(int, re.search(r"panel (\d+) (\d+) (\d+) (\d+)", open(f"{folder}/out").read()).groups())
    pictures = {"man-hinh": load("panel"), "thanh": load("bar").crop((0, 960, 1920, 1080)), "bang": load("panel").crop((left - 8, top - 8, left + wide + 8, top + high + 8)), "alt-tab": load("switcher")}
    for name, picture in pictures.items():
        if name in ("man-hinh", "alt-tab"):
            picture = picture.resize((1440, 810), Image.LANCZOS)
        picture.save(f"{target}/{name}.webp", quality=88, method=6)
        print(f"      {name}.webp {picture.width}x{picture.height}, {os.path.getsize(f'{target}/{name}.webp') // 1024} KB")
