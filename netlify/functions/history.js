// GET  /api/history?room=XXXX&limit=40   → audience backlog (public, no PIN)
// POST /api/history { room, pin, limit } → presenter full transcript (PIN required)
import {
  store,
  json,
  readJsonBody,
  cleanRoom,
  ROOM_RE,
  PIN_RE,
  pinHash,
  safeEqual,
  sleep,
} from "../lib/common.js";

async function fetchRange(s, room, from, to, chunk = 100) {
  if (to < from) return [];
  const out = [];
  for (let start = from; start <= to; start += chunk) {
    const end = Math.min(to, start + chunk - 1);
    const keys = [];
    for (let i = start; i <= end; i++) keys.push(`item:${room}:${i}`);
    const vals = await Promise.all(keys.map((k) => s.get(k, { type: "json" }).catch(() => null)));
    for (const v of vals) if (v) out.push(v);
  }
  return out;
}

export default async (req) => {
  const url = new URL(req.url);
  const s = store();

  if (req.method === "GET") {
    const room = cleanRoom(url.searchParams.get("room"));
    const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get("limit") || "40", 10) || 40));
    if (!ROOM_RE.test(room)) return json({ ok: false, error: "invalid_room" }, { status: 400 });

    const [meta, latest] = await Promise.all([
      s.get(`meta:${room}`, { type: "json" }),
      s.get(`latest:${room}`, { type: "json" }),
    ]);
    if (!meta) return json({ ok: false, error: "not_found" }, { status: 404, cdn: "public, s-maxage=2" });

    const latestSeq = Number(latest?.seq) || 0;
    const items = await fetchRange(s, room, Math.max(1, latestSeq - limit + 1), latestSeq);
    // Short CDN cache: hundreds of students joining at once share one lookup.
    return json({ ok: true, room, latestSeq, items }, { cdn: "public, s-maxage=3" });
  }

  if (req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body) return json({ ok: false, error: "bad_json" }, { status: 400 });
    const room = cleanRoom(body.room);
    const pin = String(body.pin ?? "").trim();
    const limit = Math.min(1000, Math.max(1, parseInt(body.limit || "1000", 10) || 1000));
    if (!ROOM_RE.test(room)) return json({ ok: false, error: "invalid_room" }, { status: 400 });
    if (!PIN_RE.test(pin)) return json({ ok: false, error: "invalid_pin" }, { status: 400 });

    const meta = await s.get(`meta:${room}`, { type: "json" });
    if (!meta) return json({ ok: false, error: "not_found" }, { status: 404 });
    const hash = await pinHash(room, pin);
    if (!safeEqual(meta.pinHash, hash)) {
      await sleep(250);
      return json({ ok: false, error: "bad_pin" }, { status: 401 });
    }

    const latest = await s.get(`latest:${room}`, { type: "json" });
    const latestSeq = Number(latest?.seq) || 0;
    const items = await fetchRange(s, room, Math.max(1, latestSeq - limit + 1), latestSeq);
    return json({ ok: true, room, latestSeq, items });
  }

  return json({ ok: false, error: "method_not_allowed" }, { status: 405 });
};

export const config = { path: "/api/history" };
