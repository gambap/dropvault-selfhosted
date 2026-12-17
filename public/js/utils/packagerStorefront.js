import { escapeHtml } from './packagerText.js';

export const STOREFRONT_CSS = `
*{box-sizing:border-box;margin:0;padding:0}
:root{--green:#176b3a;--green-dark:#0d4d2a;--yellow:#ffd600;--cream:#fffdf4;--ink:#20241f;--muted:#6b716a;--red:#d61f2c}
html{overflow-x:hidden;-webkit-text-size-adjust:100%}
body{min-height:100vh;min-height:100dvh;background:var(--cream);color:var(--ink);font-family:Arial,"Noto Sans Hebrew",sans-serif;line-height:1.45;direction:rtl;overflow-x:hidden}
body.modal-open{overflow:hidden}
button,input{font:inherit}button{touch-action:manipulation;-webkit-tap-highlight-color:transparent}
.demo-strip{background:#1f2937;color:#fff;text-align:center;padding:7px 16px;font-size:12px;font-weight:700;letter-spacing:.02em}
.store-header{background:var(--green);color:#fff;box-shadow:0 3px 16px rgba(0,0,0,.16)}
.store-header-inner{width:min(1180px,calc(100% - 32px));margin:auto;min-height:82px;display:flex;align-items:center;justify-content:space-between;gap:24px}
.store-brand{font-size:30px;font-weight:900;letter-spacing:-1px}.store-branch{font-size:14px;color:#d7f5df;margin-top:2px}
.store-nav{display:flex;gap:22px;font-size:14px;font-weight:700}.store-nav span{opacity:.92}
.hero{background:linear-gradient(130deg,#ffe436,#ffd000);border-bottom:1px solid #eab308}
.hero-inner{width:min(1180px,calc(100% - 32px));margin:auto;padding:34px 0;display:flex;align-items:center;justify-content:space-between;gap:30px}
.hero h1{font-size:clamp(32px,6vw,58px);line-height:1;font-weight:950;color:var(--green-dark);letter-spacing:-2px}
.hero p{margin-top:10px;font-size:18px;font-weight:700;color:#5b4b00}.hero-badge{background:var(--red);color:#fff;border-radius:999px;padding:14px 22px;font-size:17px;font-weight:900;white-space:nowrap;transform:rotate(-3deg);box-shadow:0 6px 0 #9f1239}
.content{width:min(1180px,calc(100% - 32px));margin:28px auto 48px}
.section-title{display:flex;align-items:end;justify-content:space-between;gap:18px;margin-bottom:18px}.section-title h2{font-size:26px;color:var(--green-dark)}.section-title p{color:var(--muted);font-size:14px}
.products{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
.product{position:relative;background:#fff;border:1px solid #e7e5d8;border-radius:18px;overflow:hidden;box-shadow:0 5px 18px rgba(39,52,38,.08);min-height:330px;display:flex;flex-direction:column;transition:transform .15s ease,box-shadow .15s ease}
.product:hover{transform:translateY(-3px);box-shadow:0 10px 26px rgba(39,52,38,.14)}
.product.featured{border:3px solid var(--yellow)}
.deal-tag{position:absolute;top:12px;right:12px;background:var(--red);color:#fff;border-radius:999px;padding:5px 10px;font-size:12px;font-weight:900;z-index:1}
.product-art{height:145px;display:grid;place-items:center;background:linear-gradient(145deg,#f7f7f1,#fff);font-size:70px;border-bottom:1px solid #efeee6}.product-art.materna{background:linear-gradient(145deg,#e9f7ff,#fff8e2)}
.product-body{padding:16px;display:flex;flex-direction:column;flex:1}.product-kicker{font-size:12px;color:var(--green);font-weight:800}.product h3{font-size:18px;margin-top:3px;min-height:52px}.price-row{display:flex;align-items:end;gap:8px;margin-top:auto}.price{font-size:31px;font-weight:950;color:var(--red);line-height:1}.price small{font-size:15px}.old-price{color:#888;text-decoration:line-through;font-size:13px}
.offer-btn{margin-top:14px;width:100%;min-height:46px;border:0;border-radius:11px;padding:11px 14px;background:var(--green);color:#fff;font-weight:900;cursor:pointer}.offer-btn:hover{background:var(--green-dark)}
.product-note{margin-top:10px;color:#777;font-size:11px}
.store-footer{background:#123d26;color:#d7f5df;padding:28px 16px;text-align:center;font-size:13px}
.pkg-modal{position:fixed;inset:0;z-index:50;background:rgba(15,23,20,.72);backdrop-filter:blur(4px);padding:20px;display:grid;place-items:center;direction:rtl}
.pkg-modal[hidden]{display:none}
.pkg-card{position:relative;width:min(680px,100%);max-height:calc(100vh - 40px);max-height:calc(100dvh - 40px);overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;background:#fff;border-radius:20px;padding:26px;box-shadow:0 28px 90px rgba(0,0,0,.38);border-top:8px solid var(--yellow)}
.pkg-close{position:absolute;left:18px;top:16px;width:44px;height:44px;border:0;border-radius:50%;background:#f1f5f2;color:#26352b;font-size:22px;cursor:pointer}
.pkg-eyebrow{color:var(--green);font-size:13px;font-weight:900;margin-bottom:4px}.pkg-card h2{font-size:24px;padding-left:44px;word-break:break-word}.pkg-desc{color:var(--muted);font-size:14px;margin-top:7px;white-space:pre-wrap;word-break:break-word}
.pkg-svg-wrap{margin:18px 0 14px}.pkg-svg-container{width:100%;height:auto;display:block;border-radius:14px}
.pkg-disclosure{background:#fff8db;border:1px solid #facc15;border-radius:12px;padding:12px 14px;margin:16px 0;font-size:13px;color:#713f12;font-weight:700}
.pkg-meta{background:#f7faf7;border:1px solid #e3e9e4;border-radius:12px;padding:13px 15px;display:grid;gap:8px;margin-bottom:17px}
.pkg-meta-row{display:flex;justify-content:space-between;gap:12px;font-size:12px;border-bottom:1px solid #e5e7e5;padding-bottom:7px}.pkg-meta-row:last-child{border-bottom:none;padding-bottom:0}.pkg-meta-k{color:#647067;font-weight:700;flex-shrink:0}.pkg-meta-v{direction:ltr;color:#253129;font-family:ui-monospace,Consolas,monospace;text-align:left;word-break:break-all}
.pkg-pwd-box{margin-bottom:16px}.pkg-pwd-box label{display:block;font-size:13px;font-weight:800;color:#34453a;margin-bottom:6px}.pkg-pwd-row{display:flex;gap:8px;direction:ltr}.pkg-pwd-row input{min-width:0;flex:1;background:#fff;border:1px solid #bbc7be;border-radius:10px;padding:11px 12px;color:#17251b;font-size:16px;font-family:ui-monospace,Consolas,monospace;outline:none}.pkg-pwd-row input:focus{border-color:var(--green);box-shadow:0 0 0 3px rgba(23,107,58,.16)}.pkg-toggle-btn{min-width:64px;min-height:46px;background:#eef4ef;border:1px solid #cbd7cd;color:#25402e;border-radius:10px;padding:0 14px;cursor:pointer;font-size:12px;font-weight:800}
.pkg-dl-btn{width:100%;min-height:50px;background:var(--green);color:#fff;border:none;border-radius:12px;padding:13px 18px;font-size:16px;font-weight:900;cursor:pointer;box-shadow:0 6px 18px rgba(23,107,58,.2)}.pkg-dl-btn:hover{background:var(--green-dark)}.pkg-dl-btn:disabled{opacity:.55;cursor:not-allowed}.pkg-status{margin-top:11px;min-height:20px;font-size:12px;color:#64748b;text-align:center;direction:ltr;overflow-wrap:anywhere}.pkg-status[data-kind="error"]{color:#dc2626}.pkg-status[data-kind="ok"]{color:#15803d}.pkg-footer{margin-top:14px;padding-top:11px;border-top:1px solid #e5e7eb;font-size:11px;color:#6b7280;text-align:center}
@media(max-width:900px){.products{grid-template-columns:repeat(2,minmax(0,1fr))}.store-nav{display:none}}
@media(max-width:560px){
  .demo-strip{padding:6px max(12px,env(safe-area-inset-left)) 6px max(12px,env(safe-area-inset-right));font-size:11px}
  .store-header-inner,.hero-inner,.content{width:min(100% - 24px,1180px)}
  .store-header-inner{min-height:64px}.store-brand{font-size:25px}.store-branch{font-size:12px}
  .hero-inner{align-items:flex-start;flex-direction:column;padding:22px 0;gap:18px}.hero h1{font-size:36px;letter-spacing:-1px}.hero p{font-size:15px}.hero-badge{font-size:13px;padding:10px 16px;box-shadow:0 4px 0 #9f1239}
  .content{margin:22px auto 34px}.section-title{align-items:start;flex-direction:column;gap:8px;margin-bottom:14px}.section-title h2{font-size:23px}.products{grid-template-columns:1fr;gap:13px}
  .product{min-height:0;border-radius:16px}.product-art{height:112px;font-size:58px}.product-body{padding:14px}.product h3{min-height:0;font-size:17px;margin-bottom:18px}.price{font-size:29px}
  .store-footer{padding:22px 14px calc(22px + env(safe-area-inset-bottom))}
  .pkg-modal{padding:8px 0 0;place-items:end center}
  .pkg-card{width:100%;max-height:calc(100vh - 8px);max-height:calc(100dvh - 8px);border-radius:20px 20px 0 0;padding:22px 16px calc(18px + env(safe-area-inset-bottom));border-top-width:6px}
  .pkg-close{position:sticky;z-index:2;float:left;left:auto;top:0;margin:-8px 0 0 0}.pkg-eyebrow{padding-top:2px}.pkg-card h2{font-size:22px;padding-left:48px}
  .pkg-disclosure{padding:11px 12px;margin:14px 0;font-size:12px}.pkg-meta{padding:12px;margin-bottom:14px}.pkg-meta-row{flex-direction:column;gap:3px}.pkg-meta-v{text-align:right;max-width:100%}
  .pkg-pwd-row{gap:6px}.pkg-toggle-btn{padding:0 12px}.pkg-footer{padding-bottom:2px}
}
@media(max-width:360px){.hero h1{font-size:32px}.pkg-card{padding-right:12px;padding-left:12px}.pkg-pwd-row{flex-direction:column}.pkg-toggle-btn{width:100%}}
@media(hover:none){.product:hover{transform:none;box-shadow:0 5px 18px rgba(39,52,38,.08)}}

/* Compact storefront and attachment layout, including iOS Safari. */
:root{--green:#155b36;--green-dark:#10462a;--yellow:#f8cf24;--cream:#f7f7f1;--ink:#1c3024}
.store-header{box-shadow:none}.store-header-inner{min-height:76px}.store-brand{letter-spacing:-.04em}
.hero{background:linear-gradient(115deg,#f9db43 0%,#ffe986 100%);border:0}
.hero-inner{padding:42px 0}.hero h1{line-height:1.12;letter-spacing:-.035em}.hero p{color:#554b21;font-weight:500}
.hero-badge{transform:none;box-shadow:none;border-radius:12px;background:#165d36;padding:12px 18px}
.content{margin-top:32px}.section-title h2{letter-spacing:-.025em}
.products{gap:18px}.product,.product.featured{border:1px solid #e4e8dd;border-radius:19px;box-shadow:0 5px 20px #193d2610;min-width:0}
.product.featured{outline:2px solid #f4cf40;outline-offset:-3px}.product-art{height:150px;background:#edf3e9;border:0;font-size:66px}.product-art.materna{background:#e7f2e6}
.product-body{padding:17px}.product h3{font-size:17px;line-height:1.35;min-height:48px}.deal-tag{top:10px;right:10px;border-radius:7px;padding:6px 10px;box-shadow:0 2px 7px #0002}
.price{font-size:30px;letter-spacing:-.04em}.offer-btn{border-radius:10px}
.pkg-card{max-width:580px;border:0;border-radius:22px;padding:28px;min-width:0}
.pkg-eyebrow{font-size:13px;margin:2px 0 8px}.pkg-card h2{font-size:22px;line-height:1.3;overflow-wrap:anywhere;min-width:0;padding-left:54px}
.pkg-close{top:20px;left:20px;background:#eef2ed}
.pkg-svg-wrap{display:flex;align-items:center;gap:12px;margin:16px 0 12px;padding:10px 12px;background:#f5f8f4;border:1px solid #e2ebe1;border-radius:13px;min-width:0;overflow:hidden}
.pkg-svg-container{width:48px;height:48px;flex:none;border-radius:0}.pkg-svg-label{font-size:13px;font-weight:800;color:#28573b;overflow-wrap:anywhere}
.pkg-disclosure{margin:12px 0;background:#fff8e4;border-color:#ead897;color:#5f4821;font-size:13px;line-height:1.45;overflow-wrap:anywhere}
.pkg-meta{margin:0 0 16px;padding:11px 14px;background:#f7f9f7}
.pkg-meta-row{align-items:baseline;min-width:0;line-height:1.5}
.pkg-meta-v{min-width:0;max-width:72%;overflow-wrap:anywhere;word-break:normal;text-align:left;unicode-bidi:plaintext}
.pkg-pwd-box{margin:16px 0}.pkg-dl-btn{min-height:52px}
@media(max-width:900px){.products{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:560px){
  .demo-strip{font-size:10px;line-height:1.3}
  .store-header-inner{min-height:64px}.store-brand{font-size:25px}
  .hero-inner{padding:26px 0;gap:12px}.hero h1{font-size:34px}.hero p{font-size:14px;line-height:1.4}.hero-badge{font-size:12px;padding:8px 11px}
  .section-title{gap:5px}.section-title h2{font-size:23px}.section-title p{font-size:12px}
  .products{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .product{border-radius:14px}.product-art{height:105px;font-size:47px}.product-body{padding:12px;min-width:0}
  .product-kicker{font-size:11px}.product h3{font-size:14px;min-height:56px;margin:4px 0 12px}
  .price-row{flex-wrap:wrap;gap:2px 7px}.price{font-size:23px;white-space:nowrap}.price small{font-size:13px}.old-price{font-size:11px}
  .deal-tag{font-size:10px;padding:4px 7px}.offer-btn{margin-top:10px;padding:9px 5px;min-height:42px;font-size:12px}.product-note{font-size:10px;line-height:1.3}
  .pkg-modal{padding:0;place-items:end center}.pkg-card{width:100%;max-width:none;max-height:calc(100dvh - 20px);border-radius:20px 20px 0 0;padding:22px 18px calc(18px + env(safe-area-inset-bottom))}
  .pkg-close{position:absolute;float:none;top:15px;left:16px;margin:0;width:40px;height:40px}
  .pkg-card h2{font-size:21px;line-height:1.25;padding-left:45px}
  .pkg-svg-wrap{margin:13px 0 10px;padding:8px 10px}.pkg-svg-container{width:40px;height:40px}
  .pkg-disclosure{font-size:12px;margin:10px 0;padding:10px 12px}
  .pkg-meta{padding:10px 12px;margin-bottom:13px;gap:7px}.pkg-meta-row{flex-direction:row;align-items:flex-start;gap:8px;font-size:11px}.pkg-meta-k{flex:0 0 78px}.pkg-meta-v{max-width:calc(100% - 86px);text-align:left;direction:ltr}
  .pkg-pwd-box{margin:12px 0}.pkg-footer{font-size:10px}
}
@media(max-width:360px){.products{gap:8px}.product-body{padding:10px}.product h3{font-size:13px}.price{font-size:21px}.pkg-pwd-row{flex-direction:row}.pkg-toggle-btn{width:auto}}
`;

const products = [
    { cls: 'materna', emoji: '🍼', kicker: 'לתינוקות', name: 'מטרנה אקסטרה קר 700 גרם', price: '69.90', old: '79.90', tag: 'מבצע חם', interactive: true },
    { emoji: '🧷', kicker: 'תינוקות', name: 'חיתולי האגיס מגוון מידות', price: '2 ב־99', old: '119.80', tag: '2 יחידות' },
    { emoji: '🥤', kicker: 'משקאות', name: 'קוקה קולה שישייה 1.5 ליטר', price: '29.90', old: '36.90', tag: 'חיסכון' },
    { emoji: '🍗', kicker: 'קפואים', name: 'שניצל עוף משפחתי', price: '29.90', old: '34.90', tag: 'לק״ג' },
    { emoji: '🧺', kicker: 'ניקיון', name: 'אבקת כביסה 6 ק״ג', price: '24.90', old: '31.90', tag: 'השבוע' },
    { emoji: '🥫', kicker: 'מזווה', name: 'רביעיית טונה בשמן', price: '19.90', old: '24.90', tag: '4 יחידות' },
    { emoji: '🍅', kicker: 'פירות וירקות', name: 'עגבניות מובחרות', price: '2.90', old: '4.90', tag: 'לק״ג' },
    { emoji: '☕', kicker: 'קפה ותה', name: 'קפה נמס 200 גרם', price: '15.90', old: '21.90', tag: 'מחיר מיוחד' },
];

function buildProducts() {
    return products.map((product) => `
      <article class="product ${product.interactive ? 'featured' : ''}">
        <span class="deal-tag">${escapeHtml(product.tag)}</span>
        <div class="product-art ${product.cls || ''}" aria-hidden="true">${product.emoji}</div>
        <div class="product-body">
          <div class="product-kicker">${escapeHtml(product.kicker)}</div>
          <h3>${escapeHtml(product.name)}</h3>
          <div class="price-row"><span class="price">${escapeHtml(product.price)}<small>${product.price.includes('ב־') ? '' : ' ₪'}</small></span><span class="old-price">${escapeHtml(product.old)} ₪</span></div>
          ${product.interactive ? '<button type="button" class="offer-btn" id="materna-offer" data-open-package>לצפייה במבצע</button>' : '<div class="product-note">עד גמר המלאי · בכפוף לתקנון</div>'}
        </div>
      </article>`).join('');
}

export function buildStorefrontBody({
    pageTitle, description, safeFilename, safeMime, sizeLabel, sha256,
    passwordSection, buttonText, svgSection,
}) {
    return `
  <div class="demo-strip">עמוד הדגמה פנימי · אינו אתר רשמי של אושר עד</div>
  <header class="store-header">
    <div class="store-header-inner">
      <div><div class="store-brand">אושר עד</div><div class="store-branch">סניף לוד · אזור התעשייה הצפוני</div></div>
      <nav class="store-nav" aria-label="ניווט מבצעים"><span>מבצעי השבוע</span><span>מחלקות</span><span>שעות פתיחה</span></nav>
    </div>
  </header>
  <section class="hero">
    <div class="hero-inner"><div><h1>מבצעים שווים בלוד</h1><p>כל מה שצריך לבית ולמשפחה, במחירים מיוחדים השבוע</p></div><div class="hero-badge">רק עד יום חמישי!</div></div>
  </section>
  <main class="content">
    <div class="section-title"><div><h2>המבצעים שלנו</h2><p>לחצו על מבצע המטרנה לפרטים נוספים</p></div><p>המחירים בעמוד זה מיועדים להדגמה פנימית בלבד</p></div>
    <section class="products" aria-label="רשימת מבצעים">${buildProducts()}</section>
  </main>
  <footer class="store-footer">עמוד הדגמה פנימי · המחירים והמבצעים אינם אמיתיים · אין קשר לאושר עד</footer>

  <div class="pkg-modal" id="pkg-modal" hidden>
    <section class="pkg-card" id="pkg-modal-card" role="dialog" aria-modal="true" aria-labelledby="pkg-title">
      <button type="button" class="pkg-close" id="pkg-modal-close" aria-label="סגירה">×</button>
      <div class="pkg-eyebrow">קובץ מצורף למבצע</div>
      <h2 id="pkg-title">${escapeHtml(pageTitle)}</h2>
      ${description ? `<p class="pkg-desc" id="pkg-desc">${escapeHtml(description)}</p>` : ''}
      ${svgSection}
      <div class="pkg-disclosure">הקובץ שיישמר במכשיר: <strong dir="ltr">${escapeHtml(safeFilename)}</strong>. יש לפתוח אותו באופן ידני.</div>
      <section class="pkg-meta" aria-label="פרטי הקובץ המצורף">
        <div class="pkg-meta-row"><span class="pkg-meta-k">שם הקובץ</span><span class="pkg-meta-v" id="pkg-meta-name">${escapeHtml(safeFilename)}</span></div>
        <div class="pkg-meta-row"><span class="pkg-meta-k">סוג הקובץ</span><span class="pkg-meta-v" id="pkg-meta-mime">${escapeHtml(safeMime)}</span></div>
        <div class="pkg-meta-row"><span class="pkg-meta-k">גודל</span><span class="pkg-meta-v">${escapeHtml(sizeLabel)}</span></div>
        <div class="pkg-meta-row"><span class="pkg-meta-k">SHA-256</span><span class="pkg-meta-v" id="pkg-meta-sha">${escapeHtml(sha256)}</span></div>
      </section>
      ${passwordSection}
      <button type="button" class="pkg-dl-btn" id="pkg-download-btn">${escapeHtml(buttonText)}</button>
      <div class="pkg-status" id="pkg-status" role="status" aria-live="polite"></div>
      <footer class="pkg-footer">הורדה מפורשת בלבד · אימות SHA-256 לפני שמירת הקובץ</footer>
    </section>
  </div>`;
}
