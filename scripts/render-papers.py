"""[DÉMO] Render the simulated exam papers to JPEGs that look printed, photocopied and photographed.
Usage: python3 scripts/render-papers.py   (needs: pip install playwright pillow && playwright install chromium)
Run `pnpm --filter @exetat/db demo:papers` first to produce the HTML."""
import glob, os, random
from playwright.sync_api import sync_playwright
from PIL import Image, ImageFilter, ImageEnhance, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAPERS = os.path.join(ROOT, "packages/db/demo/papers")
KATEX_CSS = glob.glob(os.path.join(ROOT, "node_modules/.pnpm/katex@*/node_modules/katex/dist/katex.min.css"))[0]

def scanned(src, dst, seed):
    rnd = random.Random(seed)
    im = Image.open(src).convert("L")
    im = ImageEnhance.Contrast(im).enhance(1.25)                       # photocopy contrast
    noise = Image.effect_noise(im.size, 18).convert("L")                # toner / sensor noise
    im = Image.blend(im, noise, 0.07)
    im = im.filter(ImageFilter.GaussianBlur(0.6))
    im = im.rotate(rnd.uniform(-1.6, 1.6), resample=Image.BICUBIC, expand=True, fillcolor=235)   # not quite straight
    w, h = im.size                                                       # uneven lighting from a phone photo
    shade = Image.linear_gradient("L").resize((w, h)).rotate(rnd.choice([0, 90, 180, 270]), expand=False)
    im = Image.composite(im, ImageEnhance.Brightness(im).enhance(0.86), ImageOps.invert(shade).point(lambda v: 255 if v > 90 else v * 2))
    paper = Image.new("RGB", im.size, (246, 241, 228))                   # slightly yellow paper
    ink = ImageOps.colorize(im, black=(25, 25, 30), white=(246, 241, 228))
    Image.blend(paper, ink, 0.97).save(dst, "JPEG", quality=72, optimize=True)

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 794, "height": 1123}, device_scale_factor=1.5)
    for i, f in enumerate(sorted(glob.glob(os.path.join(PAPERS, "html/*.html")))):
        page.goto("file://" + f)
        page.add_style_tag(path=KATEX_CSS)
        page.wait_for_timeout(200)
        tmp = f"/tmp/{os.path.basename(f)}.png"
        page.screenshot(path=tmp, full_page=True)
        out = os.path.join(PAPERS, os.path.basename(f).replace(".html", ".jpg"))
        scanned(tmp, out, seed=i)
        print("→", os.path.relpath(out, ROOT), f"{os.path.getsize(out) // 1024} KB")
    b.close()
