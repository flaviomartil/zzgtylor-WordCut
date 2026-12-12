"""Draw the original City Walks short as a sequence of illustrated podcast cards."""
from functools import lru_cache
import json
import math
import os
from pathlib import Path
import subprocess as sp
import sys

from PIL import Image, ImageDraw, ImageFont

WORDS = json.loads(Path("src/demo-en.json").read_text())
SCALE = 2
W, H = 960, 540
FPS = 25
INK, BG = "#211D35", "#201D33"
CREAM, PALE, GOLD = "#FFF7DE", "#FBEAC5", "#FFCF5E"
ORANGE, BROWN, CORAL = "#FC9F39", "#C86529", "#FC7554"
LILAC, LIME, MINT = "#BAAEFF", "#D9FA86", "#ADF1D4"


def fontfile(variable, name):
    return os.getenv(variable) or sp.check_output(
        ["fc-match", "-f", "%{file}", name], text=True
    )


BOLD = fontfile("WC_BOLD", "DM Sans:style=Bold")
MONO = fontfile("WC_MONO", "DejaVu Sans Mono:style=Bold")


@lru_cache(maxsize=24)
def font(size, face=BOLD):
    return ImageFont.truetype(face, size * SCALE)


def p(*coords):
    return tuple(round(v * SCALE) for v in coords)


def box(x1, y1, x2, y2, fill, r=0, edge=None, w=3):
    d.rounded_rectangle(p(x1, y1, x2, y2), r * SCALE, fill, edge, w * SCALE)


def oval(x, y, rx, ry, fill, edge=None, w=3):
    d.ellipse(p(x - rx, y - ry, x + rx, y + ry), fill, edge, w * SCALE)


def line(pts, color=INK, w=3):
    coords = [p(x, y) for x, y in pts]
    d.line(coords, color, w * SCALE, joint="curve")
    for x, y in (pts[0], pts[-1]):
        oval(x, y, w / 2, w / 2, color)


def poly(pts, fill, edge=None, w=3):
    d.polygon([p(x, y) for x, y in pts], fill)
    if edge:
        line([*pts, pts[0]], edge, w)


def arc(x, y, rx, ry, a, b, c=INK, w=3):
    d.arc(p(x - rx, y - ry, x + rx, y + ry), a, b, fill=c, width=w * SCALE)


def label(x, y, value, size, color=CREAM, face=BOLD, anchor="lm"):
    d.text(p(x, y), value, fill=color, font=font(size, face), anchor=anchor)


def star(x, y, r, fill=CREAM):
    poly([(x, y - r), (x + r * .28, y - r * .3), (x + .8 * r, y),
          (x + r * .28, y + r * .3), (x, y + r), (x - r * .28, y + r * .3),
          (x - .8 * r, y), (x - r * .28, y - r * .3)], fill)


def draw_shop():
    # The bakery façade, its striped awning and afternoon light.
    box(495, 29, 931, 511, "#FFF0C7", 32)
    box(523, 55, 902, 430, "#D5774E", 14, INK, 4)
    box(540, 102, 885, 388, "#A5D4D3", 4, INK, 4)
    oval(800, 215, 58, 58, GOLD)
    # A little skyline reflected in the shop window.
    for x, y, w in [(543, 240, 66), (585, 219, 74), (643, 255, 46), (815, 246, 69)]:
        box(x, y, x + w - 3, 350, "#82B4B9")
        for k in range(3):
            box(x + 6 + 15 * k, y + 9, x + 12 + 15 * k, y + 20, "#C8E7D6")
    for x in (606, 820):
        box(x, 130, x + 12, 390, CORAL, 1, INK)
    for x in (550, 563, 744, 760):
        line([(x, 183), (x + 22, 154)], CREAM, 4)
    box(540, 307, 885, 374, "#F1B67B", 1, INK)
    # Bread and baguettes.
    for x in (552, 571, 590):
        box(x, 271 - x % 7, x + 17, 324, "#DE8C45", 8, INK)
        for j in range(3):
            line([(x + 4, 281 + j * 10), (x + 12, 277 + j * 10)], PALE, 2)
    box(539, 304, 617, 353, GOLD, 6, INK)
    for x in (551, 565, 579, 593, 606):
        line([(x, 312), (x, 337)], BROWN, 3)
    for x in (836, 865):
        oval(x, 326, 16, 21, GOLD, INK)
        arc(x + 2, 326, 9, 15, 203, 292, BROWN, 3)
    box(532, 344, 894, 365, CREAM, 5, INK, 4)
    box(538, 388, 886, 413, "#B5553C", 1, INK, 3)
    for x in range(550, 880, 35):
        line([(x, 392), (x, 410)], "#7F4136", 2)
    box(514, 403, 911, 459, "#FFE7AD", 5)
    line([(514, 403), (911, 403)], INK, 4)
    for x in (545, 610, 805, 864):
        line([(x, 416), (x + 30, 416)], "#F4CA87", 3)
    oval(720, 461, 150, 14, "#F2C27E")
    # Striped canopy with scallops.
    for i in range(8):
        x, y = 513 + i * 50, 120
        c = CREAM if i % 2 else CORAL
        oval(x + 25, y, 25, 22, c, INK, 4)
        poly([(x + 14 - 3.5 * i, 56), (x + 60.5 - 3.5 * i, 56),
              (x + 49, y + 2), (x + 1, y + 2)], c)
        line([(x + 14 - 3.5 * i, 56), (x + 1, y)], INK, 3)
    line([(899, 56), (912, 120)], INK, 3)
    line([(527, 56), (899, 56)], INK, 4)
    line([(514, 112), (912, 112)], INK, 3)
    # Stool.
    for x, z in ((655, -12), (745, 12)):
        poly([(x - 8, 373), (x + 11, 373), (x + 10 + z, 460), (x - 7 + z, 460)], CORAL, INK, 4)
    box(658, 416, 744, 428, BROWN, 2, INK)
    box(623, 359, 777, 384, CORAL, 11, INK, 4)
    line([(635, 367), (713, 367)], "#FFAB78", 3)
    # Sprig from a flowerpot.
    for x, y, tilt in ((862, 326, 1), (883, 349, 1), (830, 346, -1), (845, 320, -1)):
        line([(853, 399), (x, y)], INK, 4)
        poly([(x, y + 13), (x + 13 * tilt, y + 5), (x + 23 * tilt, y - 17),
              (x + 4 * tilt, y - 12), (x - 5 * tilt, y)], "#57AF87", INK, 3)
    poly([(826, 389), (882, 389), (873, 443), (835, 443)], "#A897FF", INK, 3)
    box(818, 378, 889, 394, "#C6BBFF", 4, INK)
    # Left masthead.
    for j, h in enumerate((12, 26, 19, 32, 13)):
        box(46 + j * 7, 62 - h / 2, 49 + j * 7, 62 + h / 2, LIME, 2)
    label(94, 62, "City Walks", 27)
    label(451, 62, "EP. 01", 15, LILAC, MONO, "rm")
    line([(46, 102), (451, 102)], "#46435A", 1)
    line([(46, 408), (451, 408)], "#46435A", 1)
    label(46, 464, "Two Stops Early", 21)
    label(326, 464, "SRC", 14, LILAC, MONO, "rm")


def cat(t):
    # A tabby, breathing quietly. Its tail, eyes and ears move independently.
    phase = math.sin(t * 2.4)
    swing = math.sin(t * 2.9)
    tail = []
    for a in range(30):
        u = a / 29
        tail.append((754 + 74 * math.sin(2.16 * u) + swing * 16 * u * u, 344 - 69 * u * u + 19 * math.sin(u * 4)))
    line(tail, INK, 27)
    line(tail, ORANGE, 19)
    for j in (9, 14, 19, 24):
        x, y = tail[j]
        s = j / 30
        line([(x - 8 * s, y - 7 * (1 - s)), (x + 8 * s, y + 7 * (1 - s))], BROWN, 5)
    oval(704, 308, 78, 54 + phase * 2, ORANGE, INK, 4)
    oval(684, 326, 38, 32, CREAM)
    for x in (655, 697):
        oval(x, 352, 21, 12, CREAM, INK, 3)
        for dx in (-5, 3):
            line([(x + dx, 356), (x + dx, 362)], INK, 2)
    for y in (300, 313, 326):
        line([(749 + y % 4, y), (772, y + 3)], BROWN, 5)
    cy = 241 + phase * 2
    x = 689
    for direction in (-1, 1):
        pts = [(x + direction * 78, cy - 8), (x + direction * (74 + swing * 2), cy - 81),
               (x + direction * 18, cy - 47)]
        poly(pts, ORANGE, INK, 4)
        poly([(x + direction * 67, cy - 35), (x + direction * 65, cy - 65),
              (x + direction * 36, cy - 45)], "#FFAD91", INK, 2)
    oval(x, cy, 85, 65, ORANGE, INK, 4)
    for i in (-1, 0, 1):
        line([(x + i * 20, cy - 59 + abs(i) * 3), (x + i * 15, cy - 40 - abs(i) * 6)], BROWN, 6)
    oval(x - 6, cy + 35, 57, 26, CREAM)
    for direction in (-1, 1):
        ex = x - 5 + direction * 32
        if t > 20.3 or (t + 0.5) % 3.22 < .22:
            arc(ex, cy + 1, 11, 7, 0, 180, INK, 4)
        else:
            oval(ex, cy + 1, 6, 10, INK)
            oval(ex + 2, cy - 3, 1.8, 2.2, CREAM)
        oval(x + direction * 54 - 4, cy + 15, 11, 5, "#F7775C")
        for i in (0, 1):
            line([(x + direction * 66, cy + 14 + i * 8), (x + direction * 98, cy + 8 + i * 20)], INK, 2)
    poly([(x - 12, cy + 13), (x + 1, cy + 13), (x - 6, cy + 19)], INK)
    for i in (-1, 1):
        arc(x - 6 + 9 * i, cy + 18, 10, 9, 0, 180, INK, 3)
    for sx, sy, r in ((570, 197, 12), (585, 231, 7), (834, 196, 10), (794, 173, 7)):
        star(sx, sy, r + 2 * math.sin(4 * t + sx))


BREAKS = [0, 6, 13, 19, 27, 32, 38, 45, 50, 53, 58, 65, 69, 74, len(WORDS)]


def layout(group):
    for size in range(50, 34, -1):
        f = font(size)
        lines = [[]]
        x = 0
        for word in group:
            width = f.getlength(word["text"]) / SCALE
            if x + width > 405:
                x = 0
                lines.append([])
            lines[-1].append((x + 46, word))
            x += width + f.getlength(" ") / SCALE
        if len(lines) <= 3:
            return size, lines
    raise ValueError("Caption too wide")


CUES = []
for first, last in zip(BREAKS, BREAKS[1:]):
    group = WORDS[first:last]
    start, end = group[0]["start"], group[-1]["end"]
    CUES.append((start, end, group[0]["speaker"], *layout(group)))


def caption(frame):
    t = frame / FPS
    index = max(i for i, c in enumerate(CUES) if t >= c[0])
    start, end, who, size, lines = CUES[index]
    color = LILAC if who == "Alex" else LIME
    if t >= end and index + 1 < len(CUES) and CUES[index + 1][0] - end >= .4:
        for j in range(3):
            oval(57 + j * 26, 267 - 4 * math.sin(t * 8 + j), 6, 6, LILAC)
    else:
        label(46, 157, who, 25, color)
        for j in range(5):
            h = 4 + 15 * abs(math.sin(int(t * 12.5) * .8 + j * 1.85))
            box(116 + j * 6, 157 - h / 2, 119 + j * 6, 157 + h / 2, color, 1)
        top = 278 - (len(lines) - 1) * size * .58
        for i, row in enumerate(lines):
            for x, word in row:
                c = color if word["start"] <= t < word["end"] else CREAM
                d.text(p(x, top + i * size * 1.16), word["text"], font=font(size), fill=c, anchor="lm")

    label(452, 464, f"00:{frame // FPS:02}:{frame % FPS:02}", 20, PALE, MONO, "rm")


base = Image.new("RGB", p(W, H), BG)
d = ImageDraw.Draw(base)
draw_shop()


def paint(index):
    global d
    img = base.copy()
    d = ImageDraw.Draw(img)

    cat((index - index % 2 + .5) / FPS)
    caption(index)
    return img.resize((W, H), Image.Resampling.LANCZOS)


if __name__ == "__main__":
    if len(sys.argv) == 2:
        for i in (0, 56, 112, 164, 254, 287, 412, 592, 741):
            paint(i).save(Path(sys.argv[1]) / f"frame-{i}.png")
    else:
        for i in range(FPS * 30):
            sys.stdout.buffer.write(paint(i).tobytes())
