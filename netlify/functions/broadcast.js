// POST /api/broadcast
// Stores one translated utterance for the room. Each broadcast gets the next
// sequence number and is written as an immutable item blob plus the `latest`
// pointer that the edge stream endpoint serves to the audience.
import {
  store,
  json,
  readJsonBody,
  cleanRoom,
  cleanText,
  TARGET_LANGS,
  ROOM_RE,
  PIN_RE,
  MAX_TEXT,
  pinHash,
  safeEqual,
  sleep,
} from "../lib/common.js";

export default async (req) => {
  if (req.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, { status: 405 });
  }
  const body = await readJsonBody(req);
  if (!body) return json({ ok: false, error: "bad_json" }, { status: 400 });

  const room = cleanRoom(body.room);
  const pin = String(body.pin ?? "").trim();
  const ko = cleanText(body.ko, MAX_TEXT);

  if (!ROOM_RE.test(room)) return json({ ok: false, error: "invalid_room" }, { status: 400 });
  if (!PIN_RE.test(pin)) return json({ ok: false, error: "invalid_pin" }, { status: 400 });
  if (!ko) return json({ ok: false, error: "empty_text" }, { status: 400 });

  const trIn = body.translations && typeof body.translations === "object" ? body.translations : {};
  const translations = {};
  for (const lang of TARGET_LANGS) {
    const t = cleanText(trIn[lang], MAX_TEXT);
    if (t) translations[lang] = t;
  }

  const s = store();
  const meta = await s.get(`meta:${room}`, { type: "json" });
  if (!meta) return json({ ok: false, error: "not_found" }, { status: 404 });

  const hash = await pinHash(room, pin);
  if (!safeEqual(meta.pinHash, hash)) {
    await sleep(250);
    return json({ ok: false, error: "bad_pin" }, { status: 401 });
  }

  const latest = await s.get(`latest:${room}`, { type: "json" });
  const seq = (Number(latest?.seq) || 0) + 1;
  const item = {
    seq,
    ts: Date.now(),
    ko,
    translations,
    engine: cleanText(body.engine, 24) || "free",
  };

  await Promise.all([
    s.setJSON(`item:${room}:${seq}`, item),
    s.setJSON(`latest:${room}`, item),
  ]);

  return json({ ok: true, room, item });
};

export const config = { path: "/api/broadcast" };
