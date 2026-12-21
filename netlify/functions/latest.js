// GET /api/latest?room=XXXX
// Serverless source of the current caption for a room. The edge function
// /api/stream reads Blobs directly and only falls back to this endpoint if that
// is unavailable in the edge runtime.
import { store, json, cleanRoom, ROOM_RE } from "../lib/common.js";

export default async (req) => {
  const url = new URL(req.url);
  const room = cleanRoom(url.searchParams.get("room"));
  if (!ROOM_RE.test(room)) return json({ ok: false, error: "bad_room" }, { status: 400 });

  try {
    const s = store();
    const [meta, latest] = await Promise.all([
      s.get(`meta:${room}`, { type: "json" }),
      s.get(`latest:${room}`, { type: "json" }),
    ]);
    if (!meta) return json({ ok: false, error: "not_found" }, { status: 404 });
    return json({ ok: true, room, seq: Number(latest?.seq) || 0, item: latest || null });
  } catch {
    return json({ ok: false, error: "server_error" }, { status: 500 });
  }
};

export const config = { path: "/api/latest" };
