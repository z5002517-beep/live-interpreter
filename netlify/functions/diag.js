// TEMPORARY diagnostic endpoint — removed after checking free translation endpoints from Netlify.
export default async () => {
  const out = {};
  const run = async (name, fn) => {
    try { out[name] = await fn(); } catch (e) { out[name] = { error: String((e && e.message) || e) }; }
  };
  const ua =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
  const text = "안녕하세요, 오늘 수업에서는 국제관계 이론의 세 가지 틀을 살펴보겠습니다.";

  await run("chrome_translateHtml", async () => {
    const res = await fetch("https://translate-pa.googleapis.com/v1/translateHtml", {
      method: "POST",
      headers: {
        "content-type": "application/json+protobuf",
        "X-Goog-API-Key": "AIzaSyATBXajvzQLTDHEQbcpq0Ihe0vWDJevrM0",
        "user-agent": ua,
      },
      body: JSON.stringify([[[text], "ko", "en"], "te"]),
    });
    return { status: res.status, ct: res.headers.get("content-type"), body: (await res.text()).slice(0, 200) };
  });

  await run("mymemory_long", async () => {
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=ko|en`
    );
    const j = await res.json();
    return {
      status: res.status,
      translated: j?.responseData?.translatedText,
      match: j?.responseData?.match,
      quotaFinished: j?.quotaFinished,
      responseStatus: j?.responseStatus,
    };
  });

  await run("mymemory_ja", async () => {
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=ko|ja`
    );
    const j = await res.json();
    return { status: res.status, translated: j?.responseData?.translatedText, quotaFinished: j?.quotaFinished };
  });

  await run("mymemory_th", async () => {
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=ko|th`
    );
    const j = await res.json();
    return { status: res.status, translated: j?.responseData?.translatedText, quotaFinished: j?.quotaFinished };
  });

  return new Response(JSON.stringify(out, null, 1), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
};
export const config = { path: "/api/diag" };
