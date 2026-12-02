"""After `expo export` (web): make the laptop/phone web version installable on a phone's Home Screen and able to receive
notifications. Adds the web app manifest, the Home Screen icons and the notification service worker (web/sw.js) to the built
site, and links them from index.html. An iPhone receives web notifications only for a web app added to the Home Screen."""
import json, shutil, sys
from pathlib import Path
from PIL import Image

dist = Path(sys.argv[1] if len(sys.argv) > 1 else "dist")
app = Path(__file__).resolve().parent.parent
base = "/al-swati-erp/"
icon = Image.open(app / "assets" / "icon.png").convert("RGBA")
def square(size, pad=0.0):
    bg = Image.new("RGBA", (size, size), (14, 107, 92, 255))  # the app's green behind the logo
    inner = int(size * (1 - 2 * pad))
    im = icon.resize((inner, inner), Image.LANCZOS)
    bg.alpha_composite(im, ((size - inner) // 2, (size - inner) // 2))
    return bg.convert("RGB")
square(180).save(dist / "apple-touch-icon.png")
square(192).save(dist / "icon-192.png")
square(512).save(dist / "icon-512.png")
square(512, 0.1).save(dist / "icon-512-maskable.png")
(dist / "manifest.json").write_text(json.dumps({
    "name": "AL-Swati", "short_name": "AL-Swati", "id": base, "start_url": base, "scope": base,
    "display": "standalone", "background_color": "#0E6B5C", "theme_color": "#0E6B5C",
    "icons": [
        {"src": base + "icon-192.png", "sizes": "192x192", "type": "image/png"},
        {"src": base + "icon-512.png", "sizes": "512x512", "type": "image/png"},
        {"src": base + "icon-512-maskable.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
    ],
}, indent=1))
shutil.copy(app / "web" / "sw.js", dist / "sw.js")
page = dist / "index.html"
html = page.read_text()
tags = (f'<link rel="manifest" href="{base}manifest.json"><link rel="apple-touch-icon" href="{base}apple-touch-icon.png">'
        '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">'
        '<meta name="apple-mobile-web-app-title" content="AL-Swati"><meta name="apple-mobile-web-app-status-bar-style" content="default">')
if 'rel="manifest"' not in html:
    html = html.replace("</head>", tags + "</head>", 1)
page.write_text(html)
print("web app: manifest, icons and notification worker added")
