// Reuse the in-app copy for public, script-free links without starting a guest session.
export function policyPages(html) {
  const source = html.toString('utf8');
  const styles = source.match(/<style id="policyStyles">[\s\S]*?<\/style>/)?.[0];
  const fonts = source.match(/<style>@font-face[\s\S]*?<\/style>/)?.[0];
  const icon = source.match(/<link rel="icon"[^>]+>/)?.[0] || '';
  const topics = new Map([
    ['terms','سفارش'], ['cancellation','لغو'], ['refund','بازپرداخت'], ['privacy','حریم خصوصی'],
  ]);
  const pages = new Map();
  for (const [id,title] of topics) {
    const start = source.indexOf('<article id="' + id + '">');
    const end = source.indexOf('</article>',start);
    if (!styles || !fonts || start < 0 || end < 0) throw Error('Missing policy template: '+id);
    const links = [...topics].map(([key,label]) =>
      '<a href="/'+key+'"'+(key === id ? ' aria-current="page"' : '')+'>'+label+'</a>').join('');
    pages.set('/'+id, Buffer.from(`<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>زادروز | ${title}</title>
${icon}${fonts}${styles}
<style>body{margin:0;padding:24px 0;background:#fff4e6;border-top:5px solid #006c68} .policies{margin:auto} .policies .policyText{overflow:visible}</style>
</head><body><main class="policies">
<header><div><small>زادروز · نسخهٔ آزمایشی</small><h2>قوانین و حریم خصوصی</h2></div><a href="/">خانه</a></header>
<nav aria-label="موضوع قوانین">${links}</nav>
<div class="policyText">${source.slice(start,end+'</article>'.length)}</div>
</main></body></html>`));
  }
  return pages;
}
