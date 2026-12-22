#!/usr/bin/env python3
"""Urupês print sheets: thank-you card (97×119 mm) and price tag (40×50 mm) on A4.

  python3 build.py                        # 91,90 / 4x 22,97
  python3 build.py 129,90 32,47           # another price
  python3 build.py "" ""                  # blank tags, to fill in by hand

Needs numpy, Pillow and Playwright (Chromium). Writes the PDFs next to this file.
Lettering and brand marks in art.json are traced from the original printed card.
"""
import base64, io, json, os, subprocess, sys
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ART = json.load(open(os.path.join(HERE, "art.json")))
ICONS = json.load(open(os.path.join(HERE, "icons.json")))
PRICE, PART = (sys.argv[1:3] if len(sys.argv) > 2 else ("91,90", "22,97"))
INK, RED = "#171415", "#d42a22"

def font(family, weight, name):
    data = base64.b64encode(open(f"{HERE}/fonts/{name}.woff2", "rb").read()).decode()
    return (f"@font-face{{font-family:'{family}';font-weight:{weight};"
            f"src:url(data:font/woff2;base64,{data}) format('woff2')}}")

def paper():
    """Heathered light-grey stock: short horizontal streaks, fixed seed."""
    w, h = 1146, 1406  # 97×119 mm at 300 dpi
    rng = np.random.default_rng(7)
    def layer(sx, sy):
        n = rng.standard_normal((h // sy + 1, w // sx + 1)).astype(np.float32)
        return np.asarray(Image.fromarray(n).resize((w, h), Image.BICUBIC))
    v = 227 + 5.0 * layer(22, 3) + 2.5 * layer(60, 6) + 2.0 * layer(3, 2)
    rgb = np.clip(np.dstack([v + 1, v, v - 1]), 0, 255).astype(np.uint8)
    buf = io.BytesIO(); Image.fromarray(rgb).save(buf, "JPEG", quality=92)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()

def text(x, y, s, size, fam="Tinos", weight=400, fill=INK, width=None, anchor="middle"):
    w = f' textLength="{width}" lengthAdjust="spacingAndGlyphs"' if width else ""
    return (f'<text x="{x}" y="{y}" font-family="{fam}" font-weight="{weight}" '
            f'font-size="{size}" fill="{fill}" text-anchor="{anchor}"{w}>{s}</text>')

def logo_box(x, y, w, h, stroke, colour, gap_y, gap_x, gap=1.0):
    """The wordmark frame, open at one spot on the left and one on the bottom."""
    return (f'<path fill="none" stroke="{colour}" stroke-width="{stroke}" stroke-linecap="butt" d="'
            f'M{x} {y+gap_y} V{y} H{x+w} V{y+h} H{x+gap_x+gap} '
            f'M{x+gap_x} {y+h} H{x} V{y+gap_y+gap}"/>')

def icon(name, x, y, size=2.05):
    """Official glyph (Simple Icons, 24×24 grid)."""
    return f'<path transform="translate({x} {y}) scale({size/24:.5f})" fill="{INK}" d="{ICONS[name]}"/>'

def logo(name, x, y, w, h):
    """Official file from logos/ (SVG or PNG), fitted and centred in a box; None if absent."""
    for ext, mime in (("svg", "svg+xml"), ("png", "png")):
        path = f"{HERE}/logos/{name}.{ext}"
        if os.path.exists(path):
            data = base64.b64encode(open(path, "rb").read()).decode()
            return f'<image x="{x}" y="{y}" width="{w}" height="{h}" href="data:image/{mime};base64,{data}"/>'

def brands():
    """Each brand uses logos/<name>.svg|png when present, else the version rebuilt from the card."""
    traced = lambda key: f'<g fill="{INK}">{ART[key]}</g>'
    return "".join([
        logo("calvin-klein-jeans", 9.6, 97.2, 11.2, 6.2)
        or traced("ck") + text(15.15, 102.7, "Calvin Klein Jeans", 1.35, "Mont", 700, width=10.2),
        logo("individual", 23.5, 98.2, 15, 4)
        or traced("individual_mark") + text(32.3, 101.0, "INDIVIDUAL", 1.35, "Mont", 700, width=11.0),
        traced("highstil_mark"), logo("highstil", 42.85, 101.2, 10, 1.05),
        logo("pierre-cardin", 57.5, 97.8, 12.8, 4.8) or traced("pierre"),
        logo("levis", 74.6, 98.1, 10.4, 4.4),
    ])

def card():
    s = [f'<image href="{paper()}" width="97" height="119" preserveAspectRatio="none"/>']
    # frame with scooped corners
    x0, y0, x1, y1, r = 3.4, 3.2, 93.6, 115.8, 4
    s.append(f'<path fill="none" stroke="{INK}" stroke-width=".55" d="M{x0+r} {y0} H{x1-r} '
             f'A{r} {r} 0 0 0 {x1} {y0+r} V{y1-r} A{r} {r} 0 0 0 {x1-r} {y1} H{x0+r} '
             f'A{r} {r} 0 0 0 {x0} {y1-r} V{y0+r} A{r} {r} 0 0 0 {x0+r} {y0} Z"/>')
    s.append(logo_box(27.2, 7.6, 42.6, 19.6, .8, INK, 7.2, 35.2, 1.4))
    s.append(text(48.5, 21.3, "URUPÊS", 9.7, width=34.6))
    s.append(f'<g transform="translate(.5 0)" fill="{INK}">{ART["script"]}</g>')
    s.append(f'<g transform="translate(.5 0)" fill="{RED}">{ART["heart"]}</g>')
    # brand strip
    s.append(f'<rect x="9.25" y="96.3" width="78.5" height="7.9" fill="none" stroke="{INK}" stroke-width=".3"/>')
    s.append('<g transform="translate(.6 0)">' + brands() + '</g>')
    s.append(text(48.5, 108.8, "Rua Carneiro de Souza, 136 - Centro, Taubaté / SP.", 2.75, "Mont", 500, width=71.4))
    # social line
    y = 113.2
    s.append(icon("facebook", 24.5, y - 1.95) + icon("instagram", 26.75, y - 1.95))
    s.append(text(29.0, y, "@lojaurupes", 2.75, "Mont", 500, width=18.3, anchor="start"))
    s.append(icon("whatsapp", 51.7, y - 1.95))
    s.append(text(54.3, y, "12 99604-1234", 2.75, "Mont", 500, width=18.2, anchor="start"))
    return "".join(s)

def money(cx, y, value):
    if not value: return ""
    width = min(len(value) * 4.0, 23)  # squeeze long prices so they stay in the box
    return text(cx, y, value, 7.9, "Mont", 700, width=width if len(value) > 5 else None)

def tag():
    s = ['<rect width="40" height="50" fill="#dcdce0"/>',
         f'<rect width="40" height="15.6" fill="{INK}"/>',
         f'<rect y="48" width="40" height="2" fill="{INK}"/>',
         logo_box(9.5, 3.8, 21, 8.8, .35, "#f4f1ea", 3.1, 17.6, .6),
         text(20, 9.95, "URUPÊS", 4.2, fill="#f4f1ea", width=16.2),
         text(20, 19.8, "VALOR", 2.3, weight=700, width=7.3),
         text(20, 34.4, "PARCELADO", 2.3, weight=700, width=13.6)]
    for top in (20.7, 35.3):
        s.append(f'<rect x="2.3" y="{top}" width="35.4" height="8.9" rx="2.2" fill="#fbfaf6" stroke="{INK}" stroke-width=".25"/>')
    s += [text(4.3, 28.1, "R$", 2.3, weight=700, anchor="start"),
          text(4.3, 42.7, "4X R$", 2.3, weight=700, anchor="start"),
          money(22.3, 28.0, PRICE), money(23.8, 42.6, PART)]
    return "".join(s)

def crop_marks(xs, ys, box, length):
    bx0, by0, bx1, by1 = box
    d = "".join(f"M{x} {by0-.6}v{-length}M{x} {by1+.6}v{length}" for x in xs)
    d += "".join(f"M{bx0-.6} {y}h{-length}M{bx1+.6} {y}h{length}" for y in ys)
    return f'<path d="{d}" stroke="#000" stroke-width=".1" fill="none"/>'

def sheet(name, art, w, h, places, marks):
    body = [f'<defs><g id="a"><svg width="{w}" height="{h}" viewBox="0 0 {w} {h}" overflow="hidden">{art}</svg></g></defs>']
    for x, y, rot in places:
        tf = f"translate({x+h} {y}) rotate(90)" if rot else f"translate({x} {y})"
        body.append(f'<use href="#a" transform="{tf}"/>')
        bw, bh = (h, w) if rot else (w, h)
        body.append(f'<rect x="{x}" y="{y}" width="{bw}" height="{bh}" fill="none" stroke="#999" stroke-width=".1"/>')
    body.append(crop_marks(*marks))
    css = font("Tinos", 400, "tinos-latin-400-normal") + font("Tinos", 700, "tinos-latin-700-normal") + font("Mont", 500, "montserrat-latin-500-normal") + font("Mont", 700, "montserrat-latin-700-normal")
    html = (f'<!doctype html><meta charset="utf-8"><style>{css}@page{{size:A4;margin:0}}html,body{{margin:0}}'
            f'svg{{display:block}}*{{-webkit-print-color-adjust:exact}}</style>'
            f'<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297">{"".join(body)}</svg>')
    path = os.path.join(HERE, name + ".html")
    open(path, "w").write(html)
    js = ("const{chromium}=require('playwright');(async()=>{const b=await chromium.launch(),p=await b.newPage();"
          "await p.goto('file://'+process.argv[1]);await p.evaluate(()=>document.fonts.ready);"
          "await p.pdf({path:process.argv[2],preferCSSPageSize:true,printBackground:true});await b.close()})()")
    subprocess.run(["node", "-e", js, path, os.path.join(HERE, name + ".pdf")], check=True)
    os.remove(path)
    print(f"{name}.pdf: {len(places)} per A4")

# Cards: 2 × 2
sheet("urupes-gratidao-A4", card(), 97, 119,
      [(8 + c * 97, 29.5 + r * 119, False) for r in range(2) for c in range(2)],
      ([8, 105, 202], [29.5, 148.5, 267.5], (8, 29.5, 202, 267.5), 6))
# Tags: 5 × 5 upright + a row of 4 turned sideways = 29
sheet("urupes-preco-A4", tag(), 40, 50,
      [(5 + c * 40, 3.5 + r * 50, False) for r in range(5) for c in range(5)]
      + [(5 + c * 50, 253.5, True) for c in range(4)],
      ([5 + 40 * c for c in range(6)], [3.5 + 50 * r for r in range(6)] + [293.5], (5, 3.5, 205, 293.5), 2.5))
