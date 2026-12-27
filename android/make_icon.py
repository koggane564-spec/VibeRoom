#!/usr/bin/env python3
"""Draw the VibeRoom launcher icon and write Android mipmaps + public/app-icon.png."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
S = 1024  # master size, downscaled with LANCZOS


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def gradient_image(size, stops):
    """Horizontal multi-stop gradient."""
    img = Image.new("RGB", (size, size))
    draw = ImageDraw.Draw(img)
    for x in range(size):
        t = x / max(1, size - 1)
        for i in range(len(stops) - 1):
            p0, c0 = stops[i]
            p1, c1 = stops[i + 1]
            if p0 <= t <= p1:
                local = (t - p0) / max(1e-6, p1 - p0)
                draw.line([(x, 0), (x, size)], fill=lerp(c0, c1, local))
                break
    return img


# 1. Rounded-square background with a diagonal violet → midnight gradient.
bg_grad = gradient_image(S, [(0.0, (33, 20, 66)), (0.5, (17, 12, 34)), (1.0, (40, 14, 38))])
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.225), fill=255)
icon = Image.new("RGBA", (S, S), (0, 0, 0, 0))
icon.paste(bg_grad, (0, 0), mask)

# 2. Soft glow blobs.
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
gd.ellipse([-0.20 * S, -0.22 * S, 0.52 * S, 0.48 * S], fill=(139, 92, 246, 210))
gd.ellipse([0.50 * S, 0.48 * S, 1.20 * S, 1.18 * S], fill=(236, 72, 153, 150))
gd.ellipse([0.05 * S, 0.62 * S, 0.58 * S, 1.12 * S], fill=(56, 189, 248, 70))
glow = glow.filter(ImageFilter.GaussianBlur(radius=S * 0.16))
icon = Image.alpha_composite(icon, Image.composite(glow, Image.new("RGBA", (S, S), (0, 0, 0, 0)), mask))

# 3. Orbital ring with two sync dots.
ring = Image.new("RGBA", (S, S), (0, 0, 0, 0))
rd = ImageDraw.Draw(ring)
cx = cy = S / 2
r = S * 0.365
bbox = [cx - r, cy - r, cx + r, cy + r]
width = int(S * 0.022)
rd.ellipse(bbox, outline=(255, 255, 255, 46), width=width)
rd.arc(bbox, start=-80, end=20, fill=(196, 181, 253, 170), width=width)
rd.arc(bbox, start=100, end=200, fill=(253, 164, 175, 150), width=width)


def dot(angle_deg, radius, color, dot_r):
    import math

    a = math.radians(angle_deg)
    x = cx + radius * math.cos(a)
    y = cy + radius * math.sin(a)
    rd.ellipse([x - dot_r, y - dot_r, x + dot_r, y + dot_r], fill=color)


dot(-28, r, (253, 164, 175, 255), S * 0.038)
dot(152, r, (167, 139, 250, 255), S * 0.030)
ring = ring.filter(ImageFilter.GaussianBlur(radius=S * 0.0015))
icon = Image.alpha_composite(icon, ring)

# 4. Rounded play triangle with violet → fuchsia → coral gradient.
tri_mask = Image.new("L", (S, S), 0)
td = ImageDraw.Draw(tri_mask)
pts = [(0.405 * S, 0.285 * S), (0.405 * S, 0.715 * S), (0.730 * S, 0.500 * S)]
line_w = int(S * 0.082)
td.polygon(pts, fill=255)
td.line(pts + [pts[0]], fill=255, width=line_w, joint="curve")
for px, py in pts:
    td.ellipse([px - line_w / 2, py - line_w / 2, px + line_w / 2, py + line_w / 2], fill=255)

tri_grad = gradient_image(S, [(0.0, (139, 92, 246)), (0.42, (192, 132, 252)), (0.60, (232, 121, 249)), (0.78, (251, 113, 133)), (1.0, (253, 164, 120))])
icon.paste(tri_grad, (0, 0), tri_mask)

# Subtle highlight on the triangle's upper-left edge.
highlight = Image.new("RGBA", (S, S), (0, 0, 0, 0))
hd = ImageDraw.Draw(highlight)
hd.line([(0.435 * S, 0.345 * S), (0.435 * S, 0.655 * S)], fill=(255, 255, 255, 70), width=int(S * 0.018))
highlight.putalpha(Image.composite(highlight.getchannel("A"), Image.new("L", (S, S), 0), tri_mask))
icon = Image.alpha_composite(icon, highlight)

# 5. Write output sizes.
targets = {
    ROOT / "public" / "app-icon.png": 512,
    ROOT / "android" / "res" / "mipmap-mdpi" / "ic_launcher.png": 48,
    ROOT / "android" / "res" / "mipmap-hdpi" / "ic_launcher.png": 72,
    ROOT / "android" / "res" / "mipmap-xhdpi" / "ic_launcher.png": 96,
    ROOT / "android" / "res" / "mipmap-xxhdpi" / "ic_launcher.png": 144,
    ROOT / "android" / "res" / "mipmap-xxxhdpi" / "ic_launcher.png": 192,
}
for path, size in targets.items():
    path.parent.mkdir(parents=True, exist_ok=True)
    icon.resize((size, size), Image.LANCZOS).save(path, "PNG", optimize=True)
    print("wrote", path, size)
