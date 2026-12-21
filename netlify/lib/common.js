// Shared helpers for the Live Interpreter Netlify Functions.
// All access to Netlify Blobs goes through a strongly consistent store so that a
// broadcast is visible to the edge stream endpoint immediately.
import { getStore as blobsGetStore } from "@netlify/blobs";

export const STORE_NAME = "live-interpreter";

// Languages the audience can pick (ko = original).
export const ALL_LANGS = ["ko", "en", "zh-CN", "ja", "vi", "th"];
export const TARGET_LANGS = ["en", "zh-CN", "ja", "vi", "th"];

export const ROOM_RE = /^[A-Z0-9]{3,10}$/;
export const PIN_RE = /^[A-Za-z0-9]{4,12}$/;
export const MAX_TEXT = 2000;

export function store() {
  return blobsGetStore({ name: STORE_NAME, consistency: "strong" });
}

/**
 * JSON response helper.
 * cdn: value for Netlify-CDN-Cache-Control (e.g. "public, s-maxage=3"); when given,
 * the browser is told to revalidate (max-age=0) while Netlify's CDN caches briefly.
 * When omitted the response is never cached.
 */
export function json(data, { status = 200, cdn = null, headers = {} } = {}) {
  const h = { "content-type": "application/json; charset=utf-8", ...headers };
  if (cdn) {
    h["Netlify-CDN-Cache-Control"] = cdn;
    h["Cache-Control"] = "public, max-age=0, must-revalidate";
  } else {
    h["Cache-Control"] = "no-store";
  }
  return new Response(JSON.stringify(data), { status, headers: h });
}

export async function readJsonBody(req) {
  if (!req.body) {
    try {
      return await req.json();
    } catch {
      return null;
    }
  }
  try {
    const data = await req.json();
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

export function cleanRoom(v) {
  return String(v ?? "").trim().toUpperCase();
}

export function cleanText(v, max = MAX_TEXT) {
  return String(v ?? "")
    // strip control characters (keep newline/tab as space)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export async function pinHash(room, pin) {
  const data = new TextEncoder().encode(`live-interpreter|${room}|${pin}|v1`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a, b) {
  const x = String(a ?? "");
  const y = String(b ?? "");
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
