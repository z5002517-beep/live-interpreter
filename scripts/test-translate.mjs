// Local check of the translation pipeline (free mode) and the /api/translate handler.
// Usage: node scripts/test-translate.mjs
import handler from "../netlify/functions/translate.js";
import { runTranslation, translateFree } from "../netlify/lib/translate-core.js";

const text = "안녕하세요, 오늘 수업에서는 국제관계 이론의 세 가지 틀을 살펴보겠습니다.";

console.log("== runTranslation(free) ==");
const r = await runTranslation({ text, engine: "free" });
console.log(JSON.stringify(r, null, 2));

console.log("\n== /api/translate handler (free) ==");
const req = new Request("http://localhost/api/translate", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text, engine: "free" }),
});
const res = await handler(req);
console.log("status", res.status, "cache-control:", res.headers.get("cache-control"));
console.log(await res.text());

console.log("\n== /api/translate handler (gemini without key → missing_api_key, no fallback) ==");
const req2 = new Request("http://localhost/api/translate", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text, engine: "gemini", apiKey: "", fallback: false }),
});
const res2 = await handler(req2);
console.log("status", res2.status, await res2.text());

console.log("\n== /api/translate handler (gemini with bad key, fallback on → free) ==");
const req3 = new Request("http://localhost/api/translate", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text, engine: "gemini", apiKey: "invalid-key-test", fallback: true }),
});
const res3 = await handler(req3);
const j3 = await res3.json();
console.log("status", res3.status, "ok:", j3.ok, "engine:", j3.engine, "fallback:", j3.fallback, "warning:", j3.warning);

process.exit(0);
