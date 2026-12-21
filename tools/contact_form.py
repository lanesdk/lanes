"""Copy the booking form from the front page into every page's contact block.

The form lives in one place: between the contact-form markers in index.html
(English) and da/index.html (Danish). Run this after changing it there:

    python3 tools/contact_form.py

Pages get the form in their <section class="... contact" id="contact"> block,
in place of the "Book a call" button, and every link to the front page's form
is pointed at the form on the page itself.
"""
import glob
import os
import re
import sys
import textwrap

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
START, END = "<!-- contact-form:start -->", "<!-- contact-form:end -->"
SKIP = {"index.html", "brand.html", "illustrations.html", "heroes.html", "logo-animations.html",
        "svarklar.html", "malfast.html", "404.html", "privacy.html", "terms.html"}
FRONT_LINKS = re.compile(r'href="(?:\./|\.\./|/|/da/|index\.html|\.\./index\.html)?#contact"')


def card_from(front_html):
    a = front_html.rfind("\n", 0, front_html.index(START)) + 1
    b = front_html.index(END) + len(END)
    return textwrap.dedent(front_html[a:b])


def is_danish(html):
    return 'lang="da"' in html[:400]


def apply(html, card):
    """Return the page with the form in its contact block (unchanged if it has none)."""
    sec = html.find('id="contact"')
    if sec < 0:
        return html
    sec = html.rfind("<section", 0, sec)
    end = html.index("</section>", sec)
    block = html[sec:end]
    if START in block:  # already has the form: refresh it
        m = re.search(r"\n([ \t]*)" + re.escape(START) + ".*?" + re.escape(END), block, re.S)
    else:  # first time: the form takes the place of the button row
        m = re.search(r'\n([ \t]*)<div class="btn-row( contact-cta)?">.*?</div>', block, re.S)
    if not m:
        return html
    block = block[:m.start()] + "\n" + textwrap.indent(card, m.group(1)) + block[m.end():]
    html = html[:sec] + block + html[end:]
    return FRONT_LINKS.sub('href="#contact"', html)


def main():
    cards = {}
    for lang, front in (("en", "index.html"), ("da", "da/index.html")):
        cards[lang] = card_from(open(os.path.join(ROOT, front), encoding="utf-8").read())
    changed = 0
    for path in sorted(glob.glob(os.path.join(ROOT, "*.html")) + glob.glob(os.path.join(ROOT, "da", "*.html"))):
        if os.path.basename(path) in SKIP:
            continue
        html = open(path, encoding="utf-8").read()
        new = apply(html, cards["da" if is_danish(html) else "en"])
        if new != html:
            open(path, "w", encoding="utf-8").write(new)
            changed += 1
            if "-v" in sys.argv:
                print(os.path.relpath(path, ROOT))
    print(f"{changed} pages updated")


if __name__ == "__main__":
    main()
