// Cloudflare Worker for lanes.dk.
// Serves the static site, posts contact form enquiries to a Microsoft Teams
// channel, lists open call times and books a call.
// Secrets (never stored in the repository):
//   TEAMS_WEBHOOK_URL  the Teams channel webhook
//   CAL_API_KEY        Cal.com API key; without it a chosen time is sent as a wish to confirm

const ALLOWED_ORIGINS = new Set([
  "https://lanes.dk",
  "https://www.lanes.dk",
]);

const LIMITS = { name: 120, email: 200, company: 160, team_size: 40, message: 4000 };

// The booking engine behind the form. The page only talks to /api/slots and
// /api/contact, so the engine can be swapped without touching the page.
const CAL = {
  user: "danni-hedegaard-dahl-wfqbt9",
  event: "30min",
  timeZone: "Europe/Copenhagen",
  minNoticeHours: 12,
  daysAhead: 21,
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // one canonical address: https://lanes.dk (www and plain http redirect)
    if (url.hostname === "www.lanes.dk" || (url.protocol === "http:" && url.hostname === "lanes.dk")) {
      url.protocol = "https:";
      url.hostname = "lanes.dk";
      return Response.redirect(url.toString(), 301);
    }

    if (url.pathname === "/api/contact") return handleContact(request, env);
    if (url.pathname === "/api/slots") return handleSlots(request, env, ctx);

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

  // A chosen time: book it when the engine is set up, otherwise pass it on as a wish.
  const slot = validSlot(data.slot);
  let booked = false;
  // Which page the form was sent from, e.g. /da/sales-automation
  const page = typeof data.page === "string" && /^\/[\w\-./]{0,120}$/.test(data.page) ? data.page : "";

  if (slot && env.CAL_API_KEY) booked = await bookCall(env, f, slot, data.lang, page);

  if (!env.TEAMS_WEBHOOK_URL) return json({ ok: true, booked, teams: false });

  const facts = [
    { title: "Name", value: f.name },
    { title: "Email", value: f.email },
  ];
  if (f.company) facts.push({ title: "Company", value: f.company });
  if (f.team_size) facts.push({ title: "People in sales", value: f.team_size });
  if (slot) facts.push({ title: booked ? "Booked call" : "Wished time (confirm it)", value: formatSlot(slot) });
  if (page) facts.push({ title: "Sent from", value: "lanes.dk" + page });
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
          { type: "TextBlock", text: booked ? "New booked call from lanes.dk" : "New enquiry from lanes.dk", weight: "Bolder", size: "Medium" },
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
  if (!res.ok) return json({ ok: false, booked, error: "Teams returned " + res.status }, 502);
  return json({ ok: true, booked });
}

// Open call times for the form, as a flat list of ISO start times.
async function handleSlots(request, env, ctx) {
  if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405);

  const cache = caches.default;
  const key = new Request(new URL("/api/slots", request.url).toString());
  const hit = await cache.match(key);
  if (hit) return hit;

  const now = Date.now();
  const start = new Date(now).toISOString().slice(0, 10);
  const end = new Date(now + CAL.daysAhead * 864e5).toISOString().slice(0, 10);
  const api = new URL("https://api.cal.com/v2/slots");
  api.search = new URLSearchParams({ eventTypeSlug: CAL.event, username: CAL.user, start, end, timeZone: CAL.timeZone });

  let slots = [];
  try {
    const headers = { "cal-api-version": "2024-09-04" };
    if (env.CAL_API_KEY) headers.Authorization = `Bearer ${env.CAL_API_KEY}`;
    const res = await fetch(api, { headers });
    if (!res.ok) return json({ ok: false, error: "Calendar returned " + res.status }, 502);
    const body = await res.json();
    const earliest = now + CAL.minNoticeHours * 36e5;
    slots = Object.values(body.data || {}).flat()
      .map((s) => s && s.start)
      .filter((s) => s && Date.parse(s) >= earliest)
      .sort();
  } catch {
    return json({ ok: false, error: "Calendar unavailable" }, 502);
  }

  const out = new Response(JSON.stringify({ ok: true, timeZone: CAL.timeZone, duration: 30, slots }), {
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" },
  });
  ctx.waitUntil(cache.put(key, out.clone()));
  return out;
}

// A start time we are willing to book: a real date, in the future, within the booking window.
function validSlot(value) {
  if (typeof value !== "string" || value.length > 40) return null;
  const t = Date.parse(value);
  if (!Number.isFinite(t)) return null;
  const now = Date.now();
  if (t < now + 60 * 6e4 || t > now + (CAL.daysAhead + 7) * 864e5) return null;
  return new Date(t).toISOString();
}

async function bookCall(env, f, slot, lang, page) {
  try {
    const res = await fetch("https://api.cal.com/v2/bookings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cal-api-version": "2024-08-13",
        Authorization: `Bearer ${env.CAL_API_KEY}`,
      },
      body: JSON.stringify({
        start: slot,
        eventTypeSlug: CAL.event,
        username: CAL.user,
        attendee: { name: f.name, email: f.email, timeZone: CAL.timeZone, language: lang === "da" ? "da" : "en" },
        bookingFieldsResponses: { notes: [f.company, f.message, page && "Sendt fra: lanes.dk" + page].filter(Boolean).join("\n\n").slice(0, 1000) },
        metadata: { source: "lanes.dk", page: page.slice(0, 100) },
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function formatSlot(iso) {
  return new Intl.DateTimeFormat("da-DK", { timeZone: CAL.timeZone, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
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
