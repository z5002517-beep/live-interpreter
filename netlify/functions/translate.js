// POST /api/translate
// Body: { text, engine: "free" | "gemini" | "openai", apiKey?, model?, fallback? }
// The API key (if any) is used once for this request only and is never stored.
import { json, readJsonBody, cleanText, MAX_TEXT } from "../lib/common.js";
import { runTranslation } from "../lib/translate-core.js";

export default async (req) => {
  if (req.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, { status: 405 });
  }
  const body = await readJsonBody(req);
  if (!body) return json({ ok: false, error: "bad_json" }, { status: 400 });

  const text = cleanText(body.text, MAX_TEXT);
  if (!text) return json({ ok: false, error: "empty_text" }, { status: 400 });

  const result = await runTranslation({
    text,
    engine: body.engine,
    apiKey: body.apiKey,
    model: body.model,
    fallback: body.fallback,
  });

  if (!result.ok) {
    return json({ ok: false, error: result.error || "translation_failed" }, { status: 502 });
  }
  return json(result);
};

export const config = { path: "/api/translate" };
