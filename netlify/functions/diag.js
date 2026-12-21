// TEMPORARY diagnostic endpoint — removed after checking free translation endpoints from Netlify.
export default async () => {
  const out = {};
  const probe = async (name, url, opts = {}) => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(url, { ...opts, signal: ctrl.signal });
      clearTimeout(timer);
      const text = await res.text().catch(() => "");
      out[name] = { status: res.status, ct: res.headers.get("content-type"), body: text.slice(0, 200) };
    } catch (e) {
      out[name] = { error: String((e && e.message) || e) };
    }
  };
  const q = encodeURIComponent("안녕하세요");
  const ua =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
  await probe("gtx_headers", `https://translate.googleapis.com/translate_a/single?client=gtx&sl=ko&tl=en&dt=t&q=${q}`, {
    headers: { "user-agent": ua, accept: "application/json,text/plain,*/*", "accept-language": "ko-KR,ko;q=0.9" },
  });
  await probe("gtx_plain", `https://translate.googleapis.com/translate_a/single?client=gtx&sl=ko&tl=en&dt=t&q=${q}`);
  await probe("gtx_t", `https://translate.googleapis.com/translate_a/t?client=gtx&sl=ko&tl=en&q=${q}`, { headers: { "user-agent": ua } });
  await probe("clients5", `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=ko&tl=en&q=${q}`, { headers: { "user-agent": ua } });
  await probe("gtranslate", `https://translate.google.com/translate_a/single?client=gtx&sl=ko&tl=en&dt=t&q=${q}`, { headers: { "user-agent": ua } });
  await probe("lingva_ml", `https://lingva.ml/api/v1/ko/en/${q}`, { headers: { "user-agent": ua } });
  await probe("mymemory", `https://api.mymemory.translated.net/get?q=${q}&langpair=ko|en`);
  await probe("edge_auth", "https://edge.microsoft.com/translate/auth");
  return new Response(JSON.stringify(out, null, 1), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
};
export const config = { path: "/api/diag" };
