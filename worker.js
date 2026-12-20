// Cloudflare Worker for lanes.dk.
// Serves the static site, and posts contact form enquiries to a Microsoft Teams
// channel. The Teams webhook URL is a Worker secret (TEAMS_WEBHOOK_URL), never
// stored in the repository.

const ALLOWED_ORIGINS = new Set([
  "https://lanes.dk",
  "https://www.lanes.dk",
]);

const LIMITS = { name: 120, email: 200, company: 160, team_size: 40, message: 4000 };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // one canonical address: https://lanes.dk (www and plain http redirect)
    if (url.hostname === "www.lanes.dk" || (url.protocol === "http:" && url.hostname === "lanes.dk")) {
      url.protocol = "https:";
      url.hostname = "lanes.dk";
      return Response.redirect(url.toString(), 301);
    }

    if (url.pathname === "/api/contact") return handleContact(request, env);

    // The front page follows the browser's language: Danish browsers go to /da/.
    // Only the front page, only for visitors arriving from outside (clicking "EN"
    // on a lanes.dk page keeps you on English), and never for crawlers without a
    // language preference, so search engines still see the English page.
    if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) {
      if (prefersDanish(request) && !fromOwnSite(request, url)) {
        return new Response(null, {
          status: 302,
          headers: { Location: "/da/" + url.search, Vary: "Accept-Language", "Cache-Control": "private, no-store" },
        });
      }
      const home = await env.ASSETS.fetch(request);
      const out = new Response(home.body, home);
      out.headers.append("Vary", "Accept-Language");
      return out;
    }

    // Cloudflare's asset handling redirects /page.html -> /page and /page/ -> /page
    // with a temporary 307. These are permanent, so tell search engines that.
    const res = await env.ASSETS.fetch(request);
    if (res.status === 307 || res.status === 308) {
      const location = res.headers.get("Location");
      if (location) {
        const target = new URL(location, url);
        if (target.origin === url.origin) return Response.redirect(target.toString(), 301);
      }
    }
    return res;
  },
};

async function handleContact(request, env) {
  if (request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);

  const origin = request.headers.get("Origin") || "";
  const sameHost = origin === new URL(request.url).origin;
  if (!ALLOWED_ORIGINS.has(origin) && !sameHost) return json({ ok: false, error: "Forbidden" }, 403);

  if (!env.TEAMS_WEBHOOK_URL) return json({ ok: false, error: "Not configured" }, 503);

  let data;
  try {
    const text = await request.text();
    if (text.length > 10000) return json({ ok: false, error: "Too large" }, 413);
    data = JSON.parse(text);
  } catch {
    return json({ ok: false, error: "Bad request" }, 400);
  }

  // Bots fill the hidden field; pretend it worked and stop.
  if (data.website) return json({ ok: true });

  const f = {};
  for (const [key, max] of Object.entries(LIMITS)) {
    f[key] = String(data[key] ?? "").trim().slice(0, max);
  }
  if (!f.name || !f.email || !f.message) return json({ ok: false, error: "Missing fields" }, 400);

  const facts = [
    { title: "Name", value: f.name },
    { title: "Email", value: f.email },
  ];
  if (f.company) facts.push({ title: "Company", value: f.company });
  if (f.team_size) facts.push({ title: "People in sales", value: f.team_size });
  facts.push({ title: "Page language", value: data.lang === "da" ? "Danish" : "English" });

  const card = {
    type: "message",
    attachments: [{
      contentType: "application/vnd.microsoft.card.adaptive",
      contentUrl: null,
      content: {
        $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
        type: "AdaptiveCard",
        version: "1.4",
        body: [
          { type: "TextBlock", text: "New enquiry from lanes.dk", weight: "Bolder", size: "Medium" },
          { type: "FactSet", facts },
          { type: "TextBlock", text: f.message, wrap: true, spacing: "Medium" },
        ],
        actions: [
          { type: "Action.OpenUrl", title: "Reply by email", url: `mailto:${encodeURIComponent(f.email)}?subject=${encodeURIComponent("Re: your enquiry to lanes")}` },
        ],
      },
    }],
  };

  const res = await fetch(env.TEAMS_WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(card),
  });
  if (!res.ok) return json({ ok: false, error: "Teams returned " + res.status }, 502);
  return json({ ok: true });
}

// True when the browser ranks Danish above English (e.g. "da,en;q=0.8").
function prefersDanish(request) {
  const header = request.headers.get("Accept-Language") || "";
  let da = 0, en = 0;
  for (const part of header.split(",")) {
    const [tag, ...params] = part.trim().toLowerCase().split(";");
    const qp = params.find((p) => p.trim().startsWith("q="));
    const q = qp ? parseFloat(qp.trim().slice(2)) || 0 : 1;
    const base = tag.split("-")[0];
    if (base === "da") da = Math.max(da, q);
    if (base === "en") en = Math.max(en, q);
  }
  return da > 0 && da > en;
}

function fromOwnSite(request, url) {
  const ref = request.headers.get("Referer");
  if (!ref) return false;
  try { return new URL(ref).hostname.endsWith("lanes.dk") || new URL(ref).host === url.host; } catch { return false; }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
