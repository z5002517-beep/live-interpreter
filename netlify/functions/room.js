// POST /api/room
// Opens a room for the presenter. First call creates the room with the given PIN;
// later calls with the same PIN resume it. A different PIN is rejected so nobody
// else can take over an existing room code.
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

export default async (req) => {
  if (req.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, { status: 405 });
  }
  const body = await readJsonBody(req);
  if (!body) return json({ ok: false, error: "bad_json" }, { status: 400 });

  const room = cleanRoom(body.room);
  const pin = String(body.pin ?? "").trim();

  if (!ROOM_RE.test(room)) return json({ ok: false, error: "invalid_room" }, { status: 400 });
  if (!PIN_RE.test(pin)) return json({ ok: false, error: "invalid_pin" }, { status: 400 });

  const s = store();
  const metaKey = `meta:${room}`;
  const hash = await pinHash(room, pin);
  const meta = await s.get(metaKey, { type: "json" });

  if (!meta) {
    const now = Date.now();
    await s.setJSON(metaKey, { room, pinHash: hash, createdAt: now, v: 1 });
    return json({ ok: true, room, created: true, createdAt: now });
  }

  if (!safeEqual(meta.pinHash, hash)) {
    // slow down PIN guessing a little
    await sleep(250);
    return json({ ok: false, error: "bad_pin" }, { status: 401 });
  }

  return json({ ok: true, room, created: false, createdAt: meta.createdAt || null });
};

export const config = { path: "/api/room" };
