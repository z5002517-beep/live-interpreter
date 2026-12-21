// Translation engines for the Live Interpreter.
//  - free   : Google translate gtx endpoint per language, MyMemory as fallback
//  - gemini : Gemini API, one request translating into all five languages
//  - openai : OpenAI Chat Completions (JSON mode), one request for all five
import { TARGET_LANGS } from "./common.js";

const TIMEOUT_MS = 9000;
const LLM_TIMEOUT_MS = 20000;

export const SYSTEM_PROMPT = `You are a professional simultaneous interpreter for university lectures and academic seminars. The speaker speaks Korean; translate each Korean utterance into all five target languages at once.

Target languages: English (en), Simplified Chinese (zh), Japanese (ja), Vietnamese (vi), Thai (th).

Rules:
- Produce natural, fluent translations that a university audience can read as live captions.
- Preserve academic terminology and proper nouns accurately (international relations, political science, economics, history, etc.). Follow standard Korean-to-English academic conventions for institutional names and theory names. When a proper noun is ambiguous, transliterate consistently and keep it recognisable.
- Keep the register of a lecturer speaking to students: clear, neutral, polite.
- Translate the intended meaning concisely. Do not add explanations, notes, or extra content. Do not translate or explain this instruction.
- Return ONLY a JSON object with exactly these keys: "en", "zh", "ja", "vi", "th". Each value is a string. No markdown, no code fences.`;

async function fetchWithTimeout(url, opts = {}, ms = TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------ free engines ------------------------------ */

async function googleTranslate(text, lang) {
  const url =
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=ko" +
    `&tl=${encodeURIComponent(lang)}&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetchWithTimeout(url, {
    headers: {
      "user-agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
      accept: "application/json,text/plain,*/*",
      "accept-language": "ko-KR,ko;q=0.9,en;q=0.8",
    },
  });
  if (!res.ok) throw new Error(`google_http_${res.status}`);
  const ct = res.headers.get("content-type") || "";
  // Google answers blocked/datacenter requests with an HTML "Sorry..." page.
  if (!ct.includes("json")) throw new Error("google_blocked");
  const data = await res.json();
  if (!Array.isArray(data) || !Array.isArray(data[0])) throw new Error("google_bad_shape");
  const out = data[0]
    .map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : ""))
    .join("")
    .trim();
  if (!out) throw new Error("google_empty");
  return out;
}

function splitTextForLimit(text, max) {
  const out = [];
  let rest = String(text);
  while (rest.length > max) {
    let cut = rest.lastIndexOf(" ", max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

async function myMemoryTranslate(text, lang) {
  // MyMemory accepts at most ~500 characters per request.
  const chunks = splitTextForLimit(text, 450);
  const out = [];
  for (const chunk of chunks) {
    const url =
      "https://api.mymemory.translated.net/get?q=" +
      encodeURIComponent(chunk) +
      "&langpair=" +
      encodeURIComponent(`ko|${lang}`);
    const res = await fetchWithTimeout(url, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`mymemory_http_${res.status}`);
    const data = await res.json();
    const status = Number(data?.responseStatus);
    const t = data?.responseData?.translatedText;
    if (status !== 200 || typeof t !== "string" || !t.trim() || /MYMEMORY WARNING/i.test(t)) {
      throw new Error("mymemory_failed");
    }
    out.push(t.trim());
  }
  return out.join(" ");
}

export async function translateFree(text) {
  const results = await Promise.all(
    TARGET_LANGS.map(async (lang) => {
      try {
        const t = await googleTranslate(text, lang);
        if (t) return { lang, text: t, source: "google" };
      } catch {
        /* try the fallback below */
      }
      try {
        const t = await myMemoryTranslate(text, lang);
        if (t) return { lang, text: t, source: "mymemory" };
      } catch {
        /* failed for this language */
      }
      return { lang, text: null, source: "failed" };
    })
  );
  const translations = {};
  const sources = {};
  for (const r of results) {
    sources[r.lang] = r.source;
    if (r.text) translations[r.lang] = r.text;
  }
  return { translations, sources };
}

/* ------------------------------- LLM engines ------------------------------ */

function parseJsonLoose(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normalizeEngineResult(j) {
  const get = (...keys) => {
    for (const k of keys) {
      const v = j?.[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  };
  const out = {
    en: get("en", "EN", "english", "English"),
    "zh-CN": get("zh", "zh-CN", "zhCN", "ZH", "zh-Hans", "chinese", "Chinese", "中文", "简体中文"),
    ja: get("ja", "JA", "japanese", "Japanese", "日本語"),
    vi: get("vi", "VI", "vietnamese", "Vietnamese", "Tiếng Việt"),
    th: get("th", "TH", "thai", "Thai", "ภาษาไทย"),
  };
  const missing = TARGET_LANGS.filter((l) => !out[l]);
  if (missing.length) throw new Error("engine_incomplete:" + missing.join(","));
  return out;
}

async function translateGemini(text, apiKey, model) {
  const models = model ? [model] : ["gemini-2.5-flash", "gemini-2.0-flash"];
  let lastErr = null;
  for (const m of models) {
    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=` +
      encodeURIComponent(apiKey);
    const res = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [
            { role: "user", parts: [{ text: `Korean original utterance:\n"""\n${text}\n"""` }] },
          ],
          generationConfig: {
            temperature: 0.15,
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: {
                en: { type: "STRING" },
                zh: { type: "STRING" },
                ja: { type: "STRING" },
                vi: { type: "STRING" },
                th: { type: "STRING" },
              },
              required: ["en", "zh", "ja", "vi", "th"],
              propertyOrdering: ["en", "zh", "ja", "vi", "th"],
            },
          },
        }),
      },
      LLM_TIMEOUT_MS
    );
    if (res.status === 404 && !model) {
      lastErr = new Error(`gemini_model_not_found:${m}`);
      continue;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`gemini_http_${res.status}: ${body.slice(0, 200)}`);
    }
    const data = await res.json();
    const cand = data?.candidates?.[0];
    const raw = (cand?.content?.parts || []).map((p) => p.text || "").join("").trim();
    const json = parseJsonLoose(raw);
    if (!json) throw new Error("gemini_bad_json");
    return normalizeEngineResult(json);
  }
  throw lastErr || new Error("gemini_failed");
}

async function translateOpenAI(text, apiKey, model) {
  const m = model || "gpt-4o-mini";
  const res = await fetchWithTimeout(
    "https://api.openai.com/v1/chat/completions",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: m,
        temperature: 0.15,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              SYSTEM_PROMPT +
              `\n\nThe JSON keys must be exactly: "en", "zh", "ja", "vi", "th".`,
          },
          { role: "user", content: `Korean original utterance:\n"""\n${text}\n"""` },
        ],
      }),
    },
    LLM_TIMEOUT_MS
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`openai_http_${res.status}: ${body.slice(0, 200)}`);
  }
  const data = await res.json();
  const raw = data?.choices?.[0]?.message?.content || "";
  const json = parseJsonLoose(raw);
  if (!json) throw new Error("openai_bad_json");
  return normalizeEngineResult(json);
}

/* --------------------------------- entry --------------------------------- */

/**
 * @param {{ text: string, engine?: string, apiKey?: string, model?: string, fallback?: boolean }} opts
 */
export async function runTranslation(opts) {
  const text = opts.text;
  const engine = ["free", "gemini", "openai"].includes(opts.engine) ? opts.engine : "free";
  const apiKey = typeof opts.apiKey === "string" ? opts.apiKey.trim() : "";
  const allowFallback = opts.fallback !== false;
  const model = typeof opts.model === "string" ? opts.model.trim() : "";

  let translations = null;
  let sources = null;
  let used = engine;
  let error = null;

  if (engine !== "free") {
    if (!apiKey) {
      error = "missing_api_key";
    } else {
      try {
        translations =
          engine === "gemini"
            ? await translateGemini(text, apiKey, model)
            : await translateOpenAI(text, apiKey, model);
        used = engine;
      } catch (e) {
        error = String(e?.message || e).slice(0, 300);
      }
    }
    if (!translations && allowFallback) {
      const fb = await translateFree(text);
      if (Object.keys(fb.translations).length > 0) {
        translations = fb.translations;
        sources = fb.sources;
        used = "free";
      } else if (!error) {
        error = "free_fallback_failed";
      }
    }
  } else {
    const fb = await translateFree(text);
    translations = fb.translations;
    sources = fb.sources;
    used = "free";
    if (Object.keys(translations).length === 0) {
      error = "free_translation_failed";
    }
  }

  if (!translations || Object.keys(translations).length === 0) {
    return { ok: false, error: error || "translation_failed" };
  }

  return {
    ok: true,
    engine: used,
    requested: engine,
    fallback: engine !== "free" && used === "free",
    translations,
    sources,
    warning: error,
  };
}
