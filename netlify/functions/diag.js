// TEMPORARY diagnostic endpoint — removed after checking free translation endpoints from Netlify.
export default async () => {
  const out = {};
  const probe = async (name, url, opts = {}) => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const res = await fetch(url, { ...opts, signal: ctrl.signal });
      clearTimeout(timer);
      const text = await res.text().catch(() => "");
      out[name] = { status: res.status, ct: res.headers.get("content-type"), body: text.slice(0, 180) };
    } catch (e) {
      out[name] = { error: String((e && e.message) || e) };
    }
  };
  const q = "안녕하세요";
  const qe = encodeURIComponent(q);
  const ua =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
  const H = { headers: { "user-agent": ua, accept: "application/json,text/plain,*/*" } };
  const jsonPost = (data) => ({ method: "POST", headers: { "content-type": "application/json", accept: "application/json", "user-agent": ua }, body: JSON.stringify(data) });

  await probe("simplytranslate", `https://simplytranslate.org/api/translate/?engine=google&from=ko&to=en&text=${qe}`, H);
  await probe("st_tokhmi", `https://st.tokhmi.xyz/api/translate/?engine=google&from=ko&to=en&text=${qe}`, H);
  await probe("lingva_garuda", `https://lingva.garudalinux.org/api/v1/ko/en/${qe}`, H);
  await probe("lingva_lunar", `https://lingva.lunar.icu/api/v1/ko/en/${qe}`, H);
  await probe("libre_terraprint", "https://translate.terraprint.co/translate", jsonPost({ q, source: "ko", target: "en", format: "text" }));
  await probe("libre_de", "https://libretranslate.de/translate", jsonPost({ q, source: "ko", target: "en", format: "text" }));
  await probe("libre_vern", "https://lt.vern.cc/translate", jsonPost({ q, source: "ko", target: "en", format: "text" }));
  await probe("libre_fedilab", "https://translate.fedilab.app/translate", jsonPost({ q, source: "ko", target: "en", format: "text" }));
  await probe("mymemory_de", `https://api.mymemory.translated.net/get?q=${qe}&langpair=ko|en&de=liveinterpreter%40example.com`);
  return new Response(JSON.stringify(out, null, 1), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
};
export const config = { path: "/api/diag" };
