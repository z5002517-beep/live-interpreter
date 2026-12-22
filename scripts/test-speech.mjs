// Regression test: Android Chrome Web Speech API duplicate / truncated finals.
// Replays the 38 final results from the real 2026-12-22 transcript (room MV8B) against the
// presenter mic (mock SpeechRecognition) and checks how many sentences actually get sent.
//
// Usage (needs playwright-core + a chromium build):
//   node scripts/test-speech.mjs
//   PUBLIC_ROOT=/path/to/public SKIP_ASSERTS=1 node scripts/test-speech.mjs   # baseline
// Env: PUBLIC_ROOT (default ../public), PORT (default 4173), SKIP_ASSERTS=1,
//      CHROMIUM_PATH, PLAYWRIGHT_CORE (path to a playwright-core install).
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
function loadPlaywright() {
  const candidates = [
    "playwright-core",
    process.env.PLAYWRIGHT_CORE,
    "/workspace/tmp/li-test/node_modules/playwright-core",
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../node_modules/playwright-core"),
  ].filter(Boolean);
  for (const c of candidates) { try { return require(c); } catch {} }
  throw new Error("playwright-core not found (npm i -D playwright-core, or set PLAYWRIGHT_CORE=/path)");
}
const { chromium } = loadPlaywright();

// This environment keeps the chromium shared libraries under /workspace/sysroot.
function launchEnv() {
  const extra = ["/workspace/sysroot/usr/lib/x86_64-linux-gnu", "/workspace/sysroot/lib/x86_64-linux-gnu"].filter((p) => fs.existsSync(p));
  if (!extra.length) return undefined;
  const cur = process.env.LD_LIBRARY_PATH ? process.env.LD_LIBRARY_PATH.split(":") : [];
  return { ...process.env, LD_LIBRARY_PATH: [...cur, ...extra].filter(Boolean).join(":") };
}

function findChromium() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH;
  const roots = ["/workspace/.pw-browsers", path.join(process.env.HOME || "", ".cache/ms-playwright")];
  for (const r of roots) {
    if (!fs.existsSync(r)) continue;
    for (const d of fs.readdirSync(r).filter((x) => x.startsWith("chromium_headless_shell") || x.startsWith("chromium-")).sort().reverse()) {
      const cands = [
        path.join(r, d, "chrome-headless-shell-linux64", "chrome-headless-shell"),
        path.join(r, d, "chrome-linux", "chrome"),
        path.join(r, d, "chrome-linux64", "chrome"),
      ];
      for (const c of cands) if (fs.existsSync(c)) return c;
    }
  }
  return undefined; // let playwright-core use its default
}

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_ROOT = path.resolve(process.env.PUBLIC_ROOT || path.join(SCRIPT_DIR, "../public"));
const PORT = Number(process.env.PORT || 4173);
const BASE = `http://127.0.0.1:${PORT}`;
const SKIP_ASSERTS = process.env.SKIP_ASSERTS === "1";

/* ---------- 38 final results from 통역대본_MV8B_20261222_0854 ---------- */
const TRANSCRIPT = [
  "안녕하세요", "안녕하세요", "안녕하세요 오늘", "오늘은", "대해서", "대해서 배우도록", "대해서 배우도록 하겠습니다", "대해서 배우도록 하겠습니다",
  "제일", "제일", "제일", "제일 조선인에", "제일 조선인에 대해서", "제일 조선인에 대해서", "제일 조선인에 대해서", "제일 조선인에 대해서",
  "제일 조선인에 대해서 우리는", "제일 조선인에 대해서 우리는", "제일 조선인에 대해서 우리는 어떻게", "제일 조선인에 대해서 우리는 어떻게", "제일 조선인에 대해서 우리는 어떻게",
  "제일 조선인에 대해서 우리는 어떻게 생각해야", "제일 조선인에 대해서 우리는 어떻게 생각해야 할까요",
  "한국에", "한국에", "한국에", "한국에 입장은", "한국에 입장은", "한국에 입장은", "한국에 입장은 무엇인지", "한국에 입장은 무엇인지", "한국에 입장은 무엇인지 알아볼까", "한국에 입장은 무엇인지 알아볼까 합니다",
  "한국의", "한국의 결혼", "한국의 결혼 문화는", "한국의 결혼 문화는", "나왔을까요",
];

/* The transcripts' send timestamps (2s apart) are the serialized translation queue, not the
   recognition rate: Android Chrome emitted these finals in bursts while the sentence was being
   spoken. Replay each burst 250ms apart with a 2.6s silence between sentences (the speaker's
   real pauses). */
const GROUPS = [
  { start: 0,     items: TRANSCRIPT.slice(0, 8) },
  { start: 4400,  items: TRANSCRIPT.slice(8, 23) },
  { start: 10500, items: TRANSCRIPT.slice(23, 33) },
  { start: 15400, items: TRANSCRIPT.slice(33, 38) },
];
const STEP = 250;
const TAIL_WAIT = 2600; // after last event of the last group (flush timer 1.8s)

/* ------------------------------ mock server (serves PUBLIC_ROOT, mimics /api/*) ------------------------------ */
const rooms = new Map(); const latest = new Map(); const items = new Map(); const calls = [];
const hash = (room, pin) => createHash("sha256").update(`${room}|${pin}`).digest("hex");
const json = (res, status, obj) => { res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
const readBody = (req) => new Promise((resolve) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { try { resolve(JSON.parse(b || "{}")); } catch { resolve(null); } }); });
const MIME = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = url.pathname;
  if (p === "/api/room" && req.method === "POST") {
    const b = await readBody(req); const room = String(b.room || "").toUpperCase(); const pin = String(b.pin || "");
    if (!rooms.has(room)) { rooms.set(room, { pinHash: hash(room, pin) }); return json(res, 200, { ok: true, room, created: true }); }
    if (rooms.get(room).pinHash !== hash(room, pin)) return json(res, 401, { ok: false, error: "bad_pin" });
    return json(res, 200, { ok: true, room, created: false });
  }
  if (p === "/api/translate" && req.method === "POST") {
    const b = await readBody(req);
    calls.push(["translate", b.text]);
    const t = { en: "EN: " + b.text, "zh-CN": "ZH: " + b.text, ja: "JA: " + b.text, vi: "VI: " + b.text, th: "TH: " + b.text };
    return json(res, 200, { ok: true, engine: "free", requested: "free", fallback: false, translations: t });
  }
  if (p === "/api/broadcast" && req.method === "POST") {
    const b = await readBody(req); const room = String(b.room || "").toUpperCase();
    if (!rooms.has(room)) return json(res, 404, { ok: false, error: "not_found" });
    const seq = (latest.get(room)?.seq || 0) + 1;
    const item = { seq, ts: Date.now(), ko: b.ko, translations: b.translations || {}, engine: b.engine || "free" };
    latest.set(room, item); if (!items.has(room)) items.set(room, new Map()); items.get(room).set(seq, item);
    calls.push(["broadcast", seq, b.ko]);
    return json(res, 200, { ok: true, room, item });
  }
  if (p === "/api/history" && req.method === "GET") {
    const room = String(url.searchParams.get("room") || "").toUpperCase();
    if (!rooms.has(room)) return json(res, 404, { ok: false, error: "not_found" });
    const seq = latest.get(room)?.seq || 0; const list = [];
    for (let i = 1; i <= seq; i++) { const it = items.get(room)?.get(i); if (it) list.push(it); }
    return json(res, 200, { ok: true, room, latestSeq: seq, items: list });
  }
  if (p === "/api/history" && req.method === "POST") {
    const b = await readBody(req); const room = String(b.room || "").toUpperCase();
    if (!rooms.has(room)) return json(res, 404, { ok: false, error: "not_found" });
    if (rooms.get(room).pinHash !== hash(room, b.pin || "")) return json(res, 401, { ok: false, error: "bad_pin" });
    const seq = latest.get(room)?.seq || 0; const list = [];
    for (let i = 1; i <= seq; i++) { const it = items.get(room)?.get(i); if (it) list.push(it); }
    return json(res, 200, { ok: true, room, latestSeq: seq, items: list });
  }
  if (p === "/api/stream" && req.method === "GET") {
    const room = String(url.searchParams.get("room") || "").toUpperCase();
    if (!rooms.has(room)) return json(res, 404, { ok: false, error: "not_found" });
    const it = latest.get(room) || null;
    return json(res, 200, { ok: true, room, seq: it?.seq || 0, item: it });
  }
  if (p === "/__calls") return json(res, 200, calls);
  if (p === "/__reset") { calls.length = 0; return json(res, 200, { ok: true }); }
  let file = p === "/" ? "/index.html" : p;
  const full = path.join(PUBLIC_ROOT, path.normalize(file).replace(/^(\.\.[/\\])+/, ""));
  if (!full.startsWith(PUBLIC_ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404); return res.end("not found"); }
  res.writeHead(200, { "content-type": MIME[path.extname(full)] || "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(full).pipe(res);
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

/* ------------------------------ helpers ------------------------------ */
const checks = [];
function check(name, ok, detail = "") { checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`); }
const getCalls = async () => (await fetch(BASE + "/__calls")).json();
const sentTexts = async (from = 0) => (await getCalls()).slice(from).filter((c) => c[0] === "translate").map((c) => c[1]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 6000, step = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (await fn()) return true; await sleep(step); }
  return false;
}

const browser = await chromium.launch({
  executablePath: findChromium(),
  headless: true,
  env: launchEnv(),
  args: ["--no-sandbox", "--lang=ko-KR"],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "ko-KR", acceptDownloads: true });
const errors = [];
const page = await ctx.newPage();
page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));

// Mock SpeechRecognition: final results are pushed by the test via window.__emitSpeech.
await page.addInitScript(() => {
  class MockSR {
    constructor() {
      window.__srInstances = window.__srInstances || [];
      window.__srInstances.push(this);
      this.lang = ""; this.continuous = false; this.interimResults = false; this.maxAlternatives = 1;
    }
    start() { this.started = true; if (typeof this.onstart === "function") this.onstart(); }
    stop() { this.started = false; if (typeof this.onend === "function") this.onend(); }
    abort() { this.started = false; }
  }
  window.SpeechRecognition = MockSR;
  window.webkitSpeechRecognition = MockSR;
  window.__activeSR = () => window.__srInstances[window.__srInstances.length - 1];
  window.__emitSpeech = (items) => {
    const sr = window.__activeSR();
    const results = items.map((it) => { const alt = [{ transcript: it.text, confidence: 0.9 }]; alt.isFinal = !!it.final; return alt; });
    sr.onresult({ resultIndex: 0, results });
    return document.querySelector("#interim").textContent;
  };
});

await page.goto(`${BASE}/?presenter=1`);
await page.waitForSelector("#pSetup:not([hidden])");
await page.fill("#setupRoom", "SPCH");
await page.fill("#setupPin", "2468");
await page.click("#createRoomBtn");
await page.waitForSelector("#pSession:not([hidden])");
await page.waitForFunction(() => document.querySelector("#micStatus").textContent.includes("마이크 꺼짐"));

const t0 = Date.now();
const calls0 = (await getCalls()).length;

/* ---------- 1) replay the 38 finals ---------- */
await page.click("#micBtn");
await page.waitForFunction(() => document.querySelector("#micStatus").textContent.includes("마이크 켜짐"));
const micStatusText = await page.textContent("#micStatus");

let interimSample = "";
let replay = [];
for (const g of GROUPS) {
  for (let i = 0; i < g.items.length; i++) {
    const at = g.start + i * STEP;
    const wait = at - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
    const text = g.items[i];
    const inter = await page.evaluate((t) => window.__emitSpeech([{ text: t, final: true }]), text);
    replay.push(text);
    if (text === "제일 조선인에 대해서") interimSample = inter;
  }
}
const waitTail = GROUPS[GROUPS.length - 1].start + (GROUPS[GROUPS.length - 1].items.length - 1) * STEP + TAIL_WAIT - (Date.now() - t0);
if (waitTail > 0) await sleep(waitTail);

// wait until the mock server saw all broadcasts (queue drains quickly on localhost)
await waitFor(async () => (await getCalls()).slice(calls0).filter((c) => c[0] === "broadcast").length >= 4, 3000);
await sleep(300);
const replaySent = (await getCalls()).slice(calls0).filter((c) => c[0] === "translate").map((c) => c[1]);
const replayBroadcasts = (await getCalls()).slice(calls0).filter((c) => c[0] === "broadcast").map((c) => c[2]);
const entryCountAfterReplay = await page.textContent("#entryCount");

console.log("\n=== Replay of 38 transcript finals ===");
console.log("replayed finals:", replay.length);
console.log("sent sentences (" + replaySent.length + "):");
replaySent.forEach((s, i) => console.log(`  ${i + 1}. ${s}`));
console.log("broadcast count:", replayBroadcasts.length, "| entryCount:", entryCountAfterReplay);
console.log("micStatus:", micStatusText);
console.log("interim sample:", JSON.stringify(interimSample));

const EXPECTED = [
  "안녕하세요 오늘은 대해서 배우도록 하겠습니다",
  "제일 조선인에 대해서 우리는 어떻게 생각해야 할까요",
  "한국에 입장은 무엇인지 알아볼까 합니다",
  "한국의 결혼 문화는 나왔을까요",
];
check("38 finals → 4 complete sentences", replaySent.length === 4, `got ${replaySent.length}`);
check("sentences match expected complete sentences", JSON.stringify(replaySent) === JSON.stringify(EXPECTED));
check("interim shows pending buffer while listening", interimSample.startsWith("… 듣고 있음: 제일 조선인에 대해서"), JSON.stringify(interimSample));
check("micStatus explains sentence grouping", micStatusText.includes("한 문장씩 묶어"));

const beforeExtra = (await getCalls()).length;

/* ---------- 2) recent-duplicate block + manual input exception ---------- */
await page.evaluate(() => window.__emitSpeech([{ text: "오늘도 감사합니다", final: true }]));
await sleep(1100);
let extra = (await getCalls()).slice(beforeExtra).filter((c) => c[0] === "translate").map((c) => c[1]);
check("sentence with ending flushes after 0.8s silence", extra.length === 1 && extra[0] === "오늘도 감사합니다", JSON.stringify(extra));
await sleep(900);
// identical final comes back after the flush (queue re-emission): buffer flushes but enqueueSend drops it (8s)
await page.evaluate(() => window.__emitSpeech([{ text: "오늘도 감사합니다", final: true }]));
await sleep(1200);
extra = (await getCalls()).slice(beforeExtra).filter((c) => c[0] === "translate").map((c) => c[1]);
check("identical resend within 8s is blocked", extra.length === 1, JSON.stringify(extra));

// manual text input is exempt (allowDup)
await page.fill("#textInput", "오늘도 감사합니다");
await page.click("#sendBtn");
await waitFor(async () => (await getCalls()).slice(beforeExtra).filter((c) => c[0] === "translate").length >= 2, 3000);
extra = (await getCalls()).slice(beforeExtra).filter((c) => c[0] === "translate").map((c) => c[1]);
check("manual input of the same text is allowed (allowDup)", extra.length === 2, JSON.stringify(extra));

/* ---------- 3) stopMic flushes the pending buffer once ---------- */
const beforeStop = (await getCalls()).length;
await page.evaluate(() => window.__emitSpeech([{ text: "잠시 멈추기 전 문장입니다", final: true }]));
await sleep(60);
await page.click("#micBtn");
await sleep(1200);
let extra2 = (await getCalls()).slice(beforeStop).filter((c) => c[0] === "translate").map((c) => c[1]);
check("stopMic flushes pending sentence once", extra2.length === 1 && extra2[0] === "잠시 멈추기 전 문장입니다", JSON.stringify(extra2));
check("no interim text left after stop", (await page.textContent("#interim")) === "");

/* ---------- 4) 자동 전송 off → buffer goes to the input box ---------- */
await page.click("#micBtn"); // restart mic
await page.waitForFunction(() => document.querySelector("#micStatus").textContent.includes("마이크 켜짐"));
await page.click('label.switch:has(#autoSend)');
if (await page.isChecked("#autoSend")) await page.evaluate(() => { const c = document.querySelector("#autoSend"); c.checked = false; c.dispatchEvent(new Event("change")); });
check("autoSend switched off", !(await page.isChecked("#autoSend")));
const beforeAutoOff = (await getCalls()).length;
await page.evaluate(() => window.__emitSpeech([{ text: "입력창으로 가는 문장", final: true }]));
await sleep(2200);
const taVal = await page.inputValue("#textInput");
extra = (await getCalls()).slice(beforeAutoOff).filter((c) => c[0] === "translate").map((c) => c[1]);
check("autoSend off → buffered sentence lands in #textInput", taVal.includes("입력창으로 가는 문장") && extra.length === 0, JSON.stringify({ taVal, extra }));
await page.fill("#textInput", "");
await page.evaluate(() => { const c = document.querySelector("#autoSend"); c.checked = true; c.dispatchEvent(new Event("change")); });
check("autoSend switched back on", await page.isChecked("#autoSend"));

/* ---------- 5) recognition onend flushes buffer and restarts ---------- */
const beforeEnd = (await getCalls()).length;
const instBefore = await page.evaluate(() => window.__srInstances.length);
await page.evaluate(() => window.__emitSpeech([{ text: "인식 종료 직전 문장", final: true }]));
await sleep(80);
await page.evaluate(() => window.__activeSR().onend());
await sleep(900);
extra = (await getCalls()).slice(beforeEnd).filter((c) => c[0] === "translate").map((c) => c[1]);
const instAfter = await page.evaluate(() => window.__srInstances.length);
const statusAfterEnd = await page.textContent("#micStatus");
check("onend flushes remaining buffer", extra.length === 1 && extra[0] === "인식 종료 직전 문장", JSON.stringify(extra));
check("onend auto-restarts recognition", instAfter === instBefore + 1 && statusAfterEnd.includes("마이크 켜짐"), JSON.stringify({ instBefore, instAfter, statusAfterEnd }));

/* ---------- 6) transcript download still works ---------- */
const dlPromise = page.waitForEvent("download");
await page.click("#downloadScriptBtn");
const dl = await dlPromise;
const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), "li-speech-"));
const dlPath = path.join(dlDir, dl.suggestedFilename());
await dl.saveAs(dlPath);
const txt = fs.readFileSync(dlPath, "utf8");
const sentAll = await sentTexts(0);
const koLines = txt.split(/\r?\n/).filter((l) => l.startsWith("KO: ")).map((l) => l.slice(4));
check("transcript .txt contains every sent sentence in order", JSON.stringify(koLines) === JSON.stringify(sentAll), `file=${koLines.length} sent=${sentAll.length}`);
check("transcript header reflects sentence count", txt.includes(`문장 수: ${sentAll.length}`), dl.suggestedFilename());

console.log("\nerrors:", errors.length ? errors : "none");
check("no page errors", errors.length === 0);

await browser.close();
server.close();

const failed = checks.filter((c) => !c.ok);
console.log(`\nSUMMARY (${PUBLIC_ROOT}): ${checks.length - failed.length}/${checks.length} passed; replay ${replay.length} finals → ${replaySent.length} sentences`);
if (failed.length && !SKIP_ASSERTS) process.exitCode = 1;
