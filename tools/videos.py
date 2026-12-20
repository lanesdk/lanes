#!/usr/bin/env python3
"""Video blocks for lanes.dk, built from tools/videos.json. Standard library only.

  python3 tools/videos.py build     write the video blocks into the pages, rebuild da/videoer.html
  python3 tools/videos.py thumbs    (re)make /video/<slug>.jpg and -640.jpg from ../video/videoer thumbnails

A video is "public" when tools/videos.json says so. `python3 youtube/yt.py site` in the video
folder updates that flag from YouTube and then runs build, so a video only becomes playable on the
site (and only gets VideoObject markup) once it is public on YouTube. Until then the block shows the
thumbnail with "Video kommer snart".

Blocks live between <!-- lanes-video:<slug> --> and <!-- /lanes-video --> markers. The generator
only replaces what is between markers, so the rest of each page is never touched.
"""
import html, json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFEST = os.path.join(ROOT, "tools", "videos.json")
SRC = os.path.join(os.path.dirname(ROOT), "video", "videoer")
SITE = "https://lanes.dk"
esc = lambda s: html.escape(s, quote=True)


def load():
    return json.load(open(MANIFEST, encoding="utf-8"))


def mmss(sec):
    sec = round(sec)
    return f"{sec // 60}:{sec % 60:02d}"


def iso(sec):
    sec = round(sec)
    return f"PT{sec // 60}M{sec % 60}S"


def frame(v, eager=False):
    s, live = v["slug"], v.get("public") and v.get("youtube")
    lazy = "" if eager else 'loading="lazy" '
    img = (f'<img src="../video/{s}.jpg" srcset="../video/{s}-640.jpg 640w, ../video/{s}.jpg 1280w" '
           f'sizes="(max-width: 760px) 100vw, 720px" width="1280" height="720" alt="{esc(v["alt"])}" '
           f'{lazy}decoding="async" />')
    if live:
        btn = (f'<button class="video-play" type="button" data-youtube="{esc(v["youtube"])}" '
               f'data-title="{esc(v["title"])}" aria-label="Afspil video: {esc(v["title"])}">'
               f'<span class="video-play-icon" aria-hidden="true"></span></button>')
    else:
        btn = '<span class="video-soon">Video kommer snart</span>'
    return f'<div class="video-frame{" is-soon" if not live else ""}">{img}{btn}</div>'


def ld(v):
    return {"@type": "VideoObject", "name": v["title"], "description": v["summary"],
            "thumbnailUrl": [f"{SITE}/video/{v['slug']}.jpg"], "uploadDate": v["published"],
            "duration": iso(v["seconds"]), "embedUrl": f"https://www.youtube.com/embed/{v['youtube']}",
            "inLanguage": "da", "publisher": {"@type": "Organization", "name": "lanes", "url": SITE + "/"}}


def block(v):
    return (f'<figure class="video-figure">\n            {frame(v)}\n'
            f'            <figcaption><span class="video-len">Video · {mmss(v["seconds"])}</span> {esc(v["title"])}</figcaption>\n'
            f'          </figure>')


def put_ld(page, items):
    """Replace or remove the page's video JSON-LD (id="ld-video")."""
    page = re.sub(r'\n  <script type="application/ld\+json" id="ld-video">.*?</script>', "", page, flags=re.S)
    if not items:
        return page
    data = items[0] if len(items) == 1 else {"@graph": items}
    data = {"@context": "https://schema.org", **data}
    tag = f'\n  <script type="application/ld+json" id="ld-video">\n{json.dumps(data, ensure_ascii=False, indent=2)}\n  </script>'
    i = page.index('  <link rel="stylesheet" href="../styles.css')
    return page[:i].rstrip("\n") + tag + "\n" + page[i:]


def build():
    vids = load()
    by_page = {}
    for v in vids:
        if v.get("page"):
            by_page.setdefault(v["page"], []).append(v)
    for p, vs in by_page.items():
        f = os.path.join(ROOT, "da", p + ".html")
        page = open(f, encoding="utf-8").read()
        for v in vs:
            pat = re.compile(r"(<!-- lanes-video:%s -->).*?(<!-- /lanes-video -->)" % re.escape(v["slug"]), re.S)
            if not pat.search(page):
                sys.exit(f"No marker for {v['slug']} in da/{p}.html")
            page = pat.sub(lambda m: m.group(1) + "\n          " + block(v) + "\n          " + m.group(2), page)
        page = put_ld(page, [ld(v) for v in vs if v.get("public") and v.get("youtube")])
        open(f, "w", encoding="utf-8").write(page)
    hub(vids)
    live = sum(1 for v in vids if v.get("public") and v.get("youtube"))
    print(f"Built {len(by_page)} pages and da/videoer.html: {live} of {len(vids)} videos public")


def hub(vids):
    f = os.path.join(ROOT, "da", "videoer.html")
    page = open(f, encoding="utf-8").read()
    cards = []
    for v in vids:
        more = (f'\n              <a class="video-card-link" href="{v["page"]}">{esc(v["more"])} <span aria-hidden="true">→</span></a>'
                if v.get("page") else "")
        cards.append(f'''          <li class="video-card">
            {frame(v)}
            <div class="video-card-body">
              <p class="video-len">{mmss(v["seconds"])}</p>
              <h3>{esc(v["title"])}</h3>
              <p>{esc(v["summary"])}</p>{more}
            </div>
          </li>''')
    page = re.sub(r"(<!-- lanes-videos -->).*?(<!-- /lanes-videos -->)",
                  lambda m: m.group(1) + "\n" + "\n".join(cards) + "\n          " + m.group(2), page, flags=re.S)
    page = put_ld(page, [ld(v) for v in vids if v.get("public") and v.get("youtube")])
    open(f, "w", encoding="utf-8").write(page)


def thumbs():
    os.makedirs(os.path.join(ROOT, "video"), exist_ok=True)
    for v in load():
        s = v["slug"]; src = os.path.join(SRC, s, f"{s}-thumbnail-16x9.png")
        for w, out in ((1280, f"{s}.jpg"), (640, f"{s}-640.jpg")):
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", src, "-vf", f"scale={w}:-2", "-q:v", "3",
                            os.path.join(ROOT, "video", out)], check=True)
    print("Thumbnails written to /video/")


if __name__ == "__main__":
    {"build": build, "thumbs": thumbs}.get(sys.argv[1] if len(sys.argv) > 1 else "", lambda: print(__doc__))()
