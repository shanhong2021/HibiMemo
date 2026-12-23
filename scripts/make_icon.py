# -*- coding: utf-8 -*-
"""Draw the HibiMemo app icon with Pillow (no external assets needed)."""
from PIL import Image, ImageDraw, ImageFilter
import math, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024  # design space
SS = 2    # supersample


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(len(a)))


def gradient(size, top, bottom):
    w, h = size
    img = Image.new("RGBA", size)
    px = img.load()
    for y in range(h):
        t = y / max(1, h - 1)
        # ease in-out
        tt = t * t * (3 - 2 * t)
        c = lerp(top, bottom, tt)
        for x in range(w):
            px[x, y] = c + (255,)
    return img


def rounded_mask(size, box, radius):
    m = Image.new("L", size, 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle(box, radius=radius, fill=255)
    return m


def paste_rotated(base, layer, center, angle):
    rot = layer.rotate(angle, resample=Image.BICUBIC, expand=True)
    x = int(center[0] - rot.width / 2)
    y = int(center[1] - rot.height / 2)
    base.alpha_composite(rot, (x, y))


def make_icon(size=1024):
    W = H = size
    k = size / S
    canvas = Image.new("RGBA", (W, H), (0, 0, 0, 0))

    # ---- background rounded square with warm gradient -------------------
    margin = int(56 * k)
    bg_size = size - margin * 2
    grad = gradient((bg_size, bg_size), (255, 154, 136), (247, 178, 103))
    mask = rounded_mask((bg_size, bg_size), (0, 0, bg_size - 1, bg_size - 1), int(226 * k))
    bg = Image.new("RGBA", (bg_size, bg_size), (0, 0, 0, 0))
    bg.paste(grad, (0, 0), mask)

    # soft highlight in the top-left
    hi = Image.new("RGBA", (bg_size, bg_size), (0, 0, 0, 0))
    hd = ImageDraw.Draw(hi)
    hd.ellipse([-int(190 * k), -int(300 * k), int(520 * k), int(300 * k)], fill=(255, 255, 255, 38))
    hd.ellipse([int(560 * k), int(600 * k), int(1200 * k), int(1120 * k)], fill=(255, 255, 255, 20))
    bg.alpha_composite(Image.composite(hi, Image.new("RGBA", hi.size, (0, 0, 0, 0)), mask))
    canvas.alpha_composite(bg, (margin, margin))

    # tiny sparkles in the corners
    d = ImageDraw.Draw(canvas)

    def sparkle(cx, cy, r, color, alpha=235):
        pts = []
        for i in range(8):
            ang = i * math.pi / 4
            rr = r if i % 2 == 0 else r * 0.28
            pts.append((cx + math.cos(ang) * rr, cy + math.sin(ang) * rr))
        d.polygon(pts, fill=color + (alpha,))

    sparkle(int(822 * k), int(208 * k), int(42 * k), (255, 252, 240))
    sparkle(int(872 * k), int(296 * k), int(18 * k), (255, 252, 240), 210)
    sparkle(int(160 * k), int(806 * k), int(24 * k), (255, 252, 240), 200)

    # ---- sticky note (shadow + paper) ----------------------------------
    nw, nh = int(590 * k), int(650 * k)
    note = Image.new("RGBA", (nw + int(160 * k), nh + int(160 * k)), (0, 0, 0, 0))
    ox, oy = int(80 * k), int(70 * k)
    nd = ImageDraw.Draw(note)
    # shadow layer
    sh = Image.new("RGBA", note.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    sd.rounded_rectangle([ox + int(6 * k), oy + int(28 * k), ox + nw + int(6 * k), oy + nh + int(28 * k)],
                         radius=int(46 * k), fill=(109, 42, 30, 120))
    sh = sh.filter(ImageFilter.GaussianBlur(int(30 * k)))
    note.alpha_composite(sh)

    # paper body
    nd.rounded_rectangle([ox, oy, ox + nw, oy + nh], radius=int(46 * k), fill=(255, 248, 228, 255))
    # inner warm bottom band (folded-up corner feel)
    band_h = int(86 * k)
    band = Image.new("RGBA", note.size, (0, 0, 0, 0))
    bd = ImageDraw.Draw(band)
    bd.rounded_rectangle([ox, oy + nh - band_h, ox + nw, oy + nh], radius=int(46 * k), fill=(255, 235, 199, 255))
    bd.rectangle([ox, oy + nh - band_h, ox + nw, oy + nh - int(46 * k)], fill=(255, 235, 199, 255))
    # clip band to note mask
    nmask = rounded_mask(note.size, (ox, oy, ox + nw, oy + nh), int(46 * k))
    note.alpha_composite(Image.composite(band, Image.new("RGBA", note.size, (0, 0, 0, 0)), nmask))

    nd = ImageDraw.Draw(note)
    # subtle edge
    nd.rounded_rectangle([ox + 2, oy + 2, ox + nw - 2, oy + nh - 2], radius=int(46 * k),
                         outline=(236, 196, 151, 150), width=max(2, int(4 * k)))

    # hand-written-ish lines
    line_x = ox + int(78 * k)
    line_y = oy + int(160 * k)
    nd.rounded_rectangle([line_x, line_y, line_x + int(300 * k), line_y + int(42 * k)],
                         radius=int(21 * k), fill=(226, 79, 65, 255))
    nd.rounded_rectangle([line_x, line_y + int(98 * k), line_x + int(392 * k), line_y + int(132 * k)],
                         radius=int(17 * k), fill=(112, 88, 74, 255))
    nd.rounded_rectangle([line_x, line_y + int(182 * k), line_x + int(340 * k), line_y + int(216 * k)],
                         radius=int(17 * k), fill=(151, 124, 104, 255))
    nd.rounded_rectangle([line_x, line_y + int(266 * k), line_x + int(230 * k), line_y + int(300 * k)],
                         radius=int(17 * k), fill=(184, 158, 136, 255))

    # small heart doodle on the left
    hx, hy, hs = line_x + int(18 * k), line_y + int(382 * k), int(30 * k)
    heart = []
    for i in range(80):
        t = 2 * math.pi * i / 80
        x = 16 * math.sin(t) ** 3
        y = -(13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t))
        heart.append((hx + x * hs / 16, hy + y * hs / 16))
    nd.polygon(heart, fill=(240, 118, 110, 255))

    # cute Done stamp (red-coral circle + cream check)
    cx, cy, cr = ox + nw - int(150 * k), oy + nh - int(158 * k), int(92 * k)
    nd.ellipse([cx - cr - int(8 * k), cy - cr - int(8 * k), cx + cr + int(8 * k), cy + cr + int(8 * k)],
               fill=(255, 248, 228, 255))
    nd.ellipse([cx - cr, cy - cr, cx + cr, cy + cr], fill=(226, 79, 65, 255))
    nd.ellipse([cx - cr + int(12 * k), cy - cr + int(12 * k), cx + cr - int(12 * k), cy + cr - int(12 * k)],
               outline=(255, 255, 255, 90), width=max(2, int(5 * k)))
    # check mark
    p1 = (cx - int(42 * k), cy + int(2 * k))
    p2 = (cx - int(12 * k), cy + int(34 * k))
    p3 = (cx + int(48 * k), cy - int(34 * k))
    nd.line([p1, p2, p3], fill=(255, 249, 234, 255), width=int(26 * k), joint="curve")
    for p in (p1, p2, p3):
        nd.ellipse([p[0] - int(13 * k), p[1] - int(13 * k), p[0] + int(13 * k), p[1] + int(13 * k)],
                   fill=(255, 249, 234, 255))

    note_rot = note.rotate(-5, resample=Image.BICUBIC, expand=True)
    canvas.alpha_composite(note_rot, (int((size - note_rot.width) / 2) - int(6 * k) + ox - ox,
                                      int((size - note_rot.height) / 2) - int(10 * k) + oy - oy))

    # ---- washi tape on top ---------------------------------------------
    tw, th = int(300 * k), int(86 * k)
    tape = Image.new("RGBA", (tw + 40, th + 40), (0, 0, 0, 0))
    td = ImageDraw.Draw(tape)
    # zig-zag ends
    pts = [(20, 20)]
    teeth = 5
    for i in range(teeth + 1):
        pts.append((20 + (i % 2) * 12, 20 + th * i / teeth))
    pts.append((20 + tw, 20 + th))
    for i in range(teeth + 1):
        pts.append((20 + tw - ((i) % 2) * 12, 20 + th - th * i / teeth))
    pts.append((20, 20))
    td.polygon(pts, fill=(111, 199, 184, 235))
    # stripes
    stripe = Image.new("RGBA", tape.size, (0, 0, 0, 0))
    std = ImageDraw.Draw(stripe)
    for sx in range(-th, tw + 20, 62):
        x0 = 20 + int(sx * k / k)
        std.polygon([(x0, 20), (x0 + 22, 20), (x0 + 22 + int(46 * k), 20 + th), (x0 + int(46 * k), 20 + th)],
                    fill=(255, 255, 255, 62))
    # clip stripes to tape shape
    tmask = Image.new("L", tape.size, 0)
    ImageDraw.Draw(tmask).polygon(pts, fill=255)
    tape.alpha_composite(Image.composite(stripe, Image.new("RGBA", tape.size, (0, 0, 0, 0)), tmask))
    paste_rotated(canvas, tape, (int(512 * k), int(172 * k)), 4)

    return canvas.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    os.makedirs(os.path.join(ROOT, "assets"), exist_ok=True)
    big = make_icon(1024)
    big.save(os.path.join(ROOT, "build", "icon.png"))
    # multi-size ico
    sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    big.save(os.path.join(ROOT, "build", "icon.ico"), format="ICO", sizes=sizes)
    big.resize((256, 256), Image.LANCZOS).save(os.path.join(ROOT, "assets", "icon.png"))
    big.resize((64, 64), Image.LANCZOS).save(os.path.join(ROOT, "assets", "icon-64.png"))
    print("icons written")
