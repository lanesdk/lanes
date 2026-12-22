"""Short intro text above the contact form, one place for every page.

The contact section starts either with a statement (<p class="statement">)
or a heading with a lede (<p class="contact-lede">). This sets the short
text for each page. Run: python3 tools/contact_intro.py
"""
import glob
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# statement pages: the whole statement. Pages not named get the default.
STATEMENT = {
    "en": {
        "_default": "<strong>Is your team spending its days on work that should run itself?</strong> We can do something about that.",
        "ai-consultant-aalborg": "<strong>Got an AI project that needs a hand?</strong> Tell us what you’re missing.",
        "machine-learning": "<strong>Got an idea for machine learning?</strong> Tell us about the task and your data.",
        "built-with-ai": "<strong>Built something that needs to go live?</strong> Tell us briefly what it does.",
    },
    "da": {
        "_default": "<strong>Bruger jeres team dagene på opgaver, der burde klare sig selv?</strong> Det kan vi gøre noget ved.",
        "ai-konsulent-aalborg": "<strong>Har I et AI-projekt, der mangler en hånd?</strong> Fortæl os, hvad I mangler.",
        "maskinlaering": "<strong>Har I en idé til maskinlæring?</strong> Fortæl os om opgaven og jeres data.",
        "built-with-ai": "<strong>Har I bygget noget, der skal i drift?</strong> Fortæl os kort, hvad det kan.",
    },
}

# heading pages: only the lede under the heading
LEDE = {
    "en": {
        "index": "Then we’ll find what’s worth automating.",
        "articles": "Tell us what slows your team down.",
        "a-third-of-sales-work": "Let’s find the steps that could run on their own.",
        "ask-the-questions-first": "Show us how a request reaches you.",
        "draw-your-own-swimlane": "Two days, and you have a plan.",
        "duplicate-customers": "Tell us where your customer data lives.",
        "how-we-estimate-time": "Tell us which process eats the most time.",
        "when-is-it-worth-fixing": "Tell us what takes too long.",
        "missing-information": "Show us where requests get stuck.",
        "not-the-intern": "Tell us which of your systems talk to each other.",
        "one-post-four-languages": "Tell us about the task.",
        "services": "Tell us about your problem, and we will guide you from there.",
        "industries": "Tell us about your problem, and we will tell you honestly whether we are the right fit.",
        "tender-documents": "Show us a tender you’ve bid on.",
        "the-first-hour": "Let’s find where the first hour goes.",
        "weekend-planning": "Tell us what has to be planned.",
        "what-sales-time-costs": "Let’s find where the time goes.",
        "when-ai-is-the-wrong-tool": "We’ll tell you honestly where it fits.",
    },
    "da": {
        "index": "Så finder vi det, der er værd at automatisere.",
        "articles": "Fortæl, hvad der bremser jeres team.",
        "videoer": "Fortæl, hvad der bremser jeres team.",
        "a-third-of-sales-work": "Lad os finde de trin, der kan køre af sig selv.",
        "ask-the-questions-first": "Vis os, hvordan en henvendelse når frem til jer.",
        "draw-your-own-swimlane": "To dage, og I har en plan.",
        "duplicate-customers": "Fortæl os, hvor jeres kundedata ligger.",
        "how-we-estimate-time": "Fortæl os, hvilken proces der sluger mest tid.",
        "when-is-it-worth-fixing": "Fortæl os, hvad der tager for lang tid.",
        "missing-information": "Vis os, hvor forespørgslerne bliver hængende.",
        "not-the-intern": "Fortæl os, hvilke systemer der taler sammen hos jer.",
        "one-post-four-languages": "Fortæl os om opgaven.",
        "services": "Fortæl os om jeres problem, så guider vi jer videre.",
        "industries": "Fortæl os om jeres problem, så siger vi ærligt, om vi er de rette.",
        "tender-documents": "Vis os et udbud, I har budt på.",
        "the-first-hour": "Lad os finde ud af, hvor den første time bliver af.",
        "weekend-planning": "Fortæl os, hvad der skal planlægges.",
        "what-sales-time-costs": "Lad os finde ud af, hvor tiden bliver af.",
        "when-ai-is-the-wrong-tool": "Vi siger ærligt, hvor AI passer ind.",
    },
}

# product pages with their own offer keep their text
SKIP = {"malfast", "svarklar"}


def split_statement(text):
    """'<strong>Question?</strong> Rest.' -> ('Question?', 'Rest.')"""
    m = re.match(r"\s*<strong>(.*?)</strong>\s*(.*)", text, re.S)
    return (m.group(1).strip(), m.group(2).strip()) if m else (text, "")


def head(title, lede):
    return ('<div class="contact-head">\n        <h2 class="contact-title">' + title + '</h2>\n'
            '        <p class="contact-lede">' + lede + '</p>\n      </div>')


def apply(rel, s):
    """Return the page text with the short intro set.

    Every page uses a heading with a lede. Pages listed in LEDE keep their
    own heading and only get the lede; all others get heading and lede from
    STATEMENT (split at the bold question)."""
    lang = "da" if rel.startswith("da/") else "en"
    slug = os.path.basename(rel)[:-5]
    if slug in SKIP:
        return s
    i = s.find('id="contact"')
    if i < 0:
        return s
    j = s.find("</section>", i)
    sec = s[i:j]
    if slug in LEDE[lang]:
        m = re.search(r'(<p class="contact-lede">)(.*?)(</p>)', sec, re.S)
        if m:
            sec = sec[:m.start(2)] + LEDE[lang][slug] + sec[m.end(2):]
    else:
        title, lede = split_statement(STATEMENT[lang].get(slug, STATEMENT[lang]["_default"]))
        m = re.search(r'<p class="statement">.*?</p>', sec, re.S) or re.search(r'<div class="contact-head">.*?</div>', sec, re.S)
        if m:
            sec = sec[:m.start()] + head(title, lede) + sec[m.end():]
    return s[:i] + sec + s[j:]


if __name__ == "__main__":
    os.chdir(ROOT)
    changed = 0
    for rel in sorted(glob.glob("*.html") + glob.glob("da/*.html")):
        s = open(rel, encoding="utf-8").read()
        t = apply(rel, s)
        if t != s:
            open(rel, "w", encoding="utf-8").write(t)
            changed += 1
    print(f"{changed} pages updated")
