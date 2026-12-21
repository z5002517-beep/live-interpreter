// GET /api/stream?room=XXXX
// Edge Function with manual CDN caching (1 second).
// All audience members of a room poll the exact same URL, so Netlify's CDN serves
// cached responses (which do not consume Edge Function invocations) and the
// Blobs store is read at most about once per second per edge location.
// The response always carries the latest item; clients compare `seq` locally,
// never putting a per-client cursor in the URL (that would fragment the cache).
import { getStore } from "@netlify/blobs";

const STORE = "live-interpreter";
const ROOM_RE = /^[A-Z0-9]{3,10}$/;

export default async function stream(req, context) {
  const url = new URL(req.url);
  const room = (url.searchParams.get("room") || "").trim().toUpperCase();
  if (!ROOM_RE.test(room)) {
    return json({ ok: false, error: "bad_room" }, 400, "public, s-maxage=5");
  }

  try {
    const store = getStore({ name: STORE, consistency: "strong" });
    const [meta, latest] = await Promise.all([
      store.get(`meta:${room}`, { type: "json", consistency: "strong" }),
      store.get(`latest:${room}`, { type: "json", consistency: "strong" }),
    ]);
    if (!meta) {
      return json({ ok: false, error: "not_found" }, 404, "public, s-maxage=1");
    }
    return json(
      { ok: true, room, seq: Number(latest?.seq) || 0, item: latest || null },
      200,
      "public, s-maxage=1"
    );
  } catch (err) {
    // Fallback: the serverless function reads Blobs (same result, extra hop only
    // on a cache miss).
    try {
      const res = await fetch(new URL(`/api/latest?room=${encodeURIComponent(room)}`, url.origin).toString());
      if (res.status === 404) {
        return json({ ok: false, error: "not_found" }, 404, "public, s-maxage=1");
      }
      if (!res.ok) throw new Error("latest_" + res.status);
      const payload = await res.json();
      return json(payload, 200, "public, s-maxage=1");
    } catch (e2) {
      return json({ ok: false, error: "server_error" }, 500, "no-store");
    }
  }
}

function json(data, status, cdn) {
  const headers = { "content-type": "application/json; charset=utf-8" };
  if (cdn === "no-store") {
    headers["Cache-Control"] = "no-store";
  } else {
    headers["Netlify-CDN-Cache-Control"] = cdn;
    headers["Cache-Control"] = "public, max-age=0, must-revalidate";
  }
  return new Response(JSON.stringify(data), { status, headers });
}

export const config = { path: "/api/stream", cache: "manual" };
