// 説明書のPDF（画面の写真つき）を作る（エンジニア向け）。
// 使い方：npm run preview:build && npm run manuals:build  → public/manuals/team.pdf・scorer.pdf・office.pdf
// 試作品（preview/index.html）を手元で開いて画面を撮影し、src/lib/manuals.ts の本文と合わせてPDFにします。
import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

// 本文を読み込む
const out = await build({ entryPoints: ["src/lib/manuals.ts"], bundle: true, format: "esm", write: false, logLevel: "error" });
const { MANUALS } = await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"));

// 試作品を配る小さなサーバー
const html = readFileSync("preview/index.html");
const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(html);
});
await new Promise((r) => server.listen(0, r));
const BASE = `http://localhost:${server.address().port}/`;

const browser = await chromium.launch();
const shots = {};
const phone = await browser.newContext({ ...devices["iPhone 13"] });
const ipad = await browser.newContext({ ...devices["iPad (gen 7) landscape"] });

async function open(page, hash) {
  await page.goto(BASE + "#" + hash);
  await page.waitForTimeout(500);
}
async function toLeague(page) {
  await open(page, "men");
  await page.selectOption("#tournament-switch", { label: "令和9年度 東北学生ハンドボール春季リーグ戦" });
  await page.waitForTimeout(400);
}
const snap = async (page, name, opts = {}) => {
  shots[name] = (await page.screenshot({ type: "jpeg", quality: 80, ...opts })).toString("base64");
};
const hideBanner = (page) => page.addStyleTag({ content: ".demo-wrap{display:none!important}" });

// ---- チーム担当者（スマホ） ----
{
  const p = await phone.newPage();
  await toLeague(p);
  for (const [name, hash] of [["team-home", "men"], ["team-roster", "men--roster"], ["team-entry", "men--entry"], ["team-submit", "men--submit"], ["team-payment", "men--payment"], ["team-matches", "men--matches"]]) {
    await open(p, hash);
    await hideBanner(p);
    await snap(p, name);
  }
  await open(p, "men--matches");
  await p.locator('a:has-text("メンバーを")').first().click();
  await p.waitForTimeout(500);
  await hideBanner(p);
  await p.locator(".lineup-table").first().scrollIntoViewIfNeeded();
  await snap(p, "team-lineup");
  await p.close();
}
// ---- 記録員（iPad） ----
{
  const p = await ipad.newPage();
  await toLeague(p);
  await open(p, "scorer");
  await hideBanner(p);
  await snap(p, "scorer-list");
  await p.locator('a:has-text("記録する")').first().click();
  await p.waitForTimeout(600);
  await hideBanner(p);
  await p.fill("#game-clock", "12:34");
  await p.locator("#game-clock").blur();
  await p.locator(".clock-bar").scrollIntoViewIfNeeded();
  await p.evaluate(() => window.scrollBy(0, -80));
  await snap(p, "scorer-record");
  await p.locator(".team-panel").nth(1).locator(".person-btn").nth(4).click();
  await p.waitForTimeout(300);
  await snap(p, "scorer-action");
  await p.locator('.action-sheet button:has-text("得点")').first().click();
  await p.waitForTimeout(300);
  await p.locator('h3:has-text("入力の完了と確定")').scrollIntoViewIfNeeded();
  await p.evaluate(() => window.scrollBy(0, 200));
  await snap(p, "scorer-footer");
  await p.close();
}
// ---- 主催者（パソコン） ----
{
  const pc = await browser.newContext({ viewport: { width: 1100, height: 820 }, deviceScaleFactor: 1.5 });
  const p = await pc.newPage();
  await toLeague(p);
  await open(p, "office--users");
  await hideBanner(p);
  await p.click('summary:has-text("参加大学をまとめて登録")');
  await p.fill("#bulk-universities", "東北福祉大学\tトウホクフクシダイガク\t男子1部\t女子A\n盛岡大学\tモリオカダイガク\t男子2部（オープン）\t");
  await p.locator('summary:has-text("参加大学をまとめて登録")').scrollIntoViewIfNeeded();
  await snap(p, "office-users");
  await open(p, "office--matches");
  await hideBanner(p);
  await snap(p, "office-matches");
  await pc.close();
}
await phone.close();
await ipad.close();

// ---- PDF ----
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const css = `
  @page { size: A4; margin: 14mm 14mm 16mm; }
  body { font-family: 'Noto Sans CJK JP', 'Noto Sans JP', sans-serif; color: #1d2430; font-size: 10.5pt; line-height: 1.75; margin: 0; }
  h1 { font-size: 19pt; margin: 0 0 2mm; color: #1f5fae; }
  .aud { color: #5b6573; margin: 0 0 4mm; }
  .intro { background: #eef4fb; border-radius: 3mm; padding: 3mm 4mm; margin-bottom: 4mm; }
  .url { font-weight: bold; }
  h2 { font-size: 13pt; border-left: 2mm solid #1f5fae; padding-left: 3mm; margin: 7mm 0 2mm; break-after: avoid; }
  section { break-inside: avoid; }
  .side { display: flex; gap: 6mm; align-items: flex-start; }
  .side .txt { flex: 1; min-width: 0; }
  .side .shot { margin: 0; flex: none; }
  ol, ul { margin: 0 0 2mm; padding-left: 6mm; }
  li { margin: 1mm 0; }
  .tip { background: #fff5db; border-radius: 2mm; padding: 2mm 3mm; margin: 2mm 0; font-size: 9.5pt; }
  .shot { text-align: center; margin: 3mm 0 1mm; }
  .shot img { border: 0.3mm solid #c9d1dc; border-radius: 2mm; }
  .phone img { width: 58mm; } .ipad img { width: 150mm; } .pc img { width: 165mm; }
`;
mkdirSync("public/manuals", { recursive: true });
const page = await browser.newPage();
for (const m of MANUALS) {
  const kind = m.id === "scorer" ? "ipad" : m.id === "office" ? "pc" : "phone";
  const body = m.sections
    .map((s) => {
      const txt = [];
      if (s.steps) txt.push(`<ol>${s.steps.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>`);
      if (s.notes) txt.push(`<ul>${s.notes.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`);
      for (const t of s.tips ?? []) txt.push(`<p class="tip">${esc(t)}</p>`);
      const img = s.shot && shots[s.shot] ? `<div class="shot ${kind}"><img src="data:image/jpeg;base64,${shots[s.shot]}"></div>` : "";
      // スマホの写真は文章の横に、iPad・パソコンの写真は文章の下に
      const inner = img && kind === "phone" ? `<div class="side"><div class="txt">${txt.join("")}</div>${img}</div>` : txt.join("") + img;
      return `<section><h2>${esc(s.title)}</h2>${inner}</section>`;
    })
    .join("");
  await page.setContent(
    `<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>${css}</style></head><body>
     <h1>${esc(m.title)}</h1><p class="aud">対象：${esc(m.audience)}</p>
     <p class="intro">${esc(m.intro)}<br>システムのURL：<span class="url">https://handball-entry.vercel.app</span>（画面右上の「使い方」からも、この説明を見られます）</p>
     ${body}</body></html>`,
    { waitUntil: "load" },
  );
  const pdf = await page.pdf({
    format: "A4",
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate: `<div style="width:100%;font-size:8pt;color:#777;text-align:center;font-family:sans-serif;">${esc(m.title)}　<span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
    margin: { top: "14mm", bottom: "16mm", left: "14mm", right: "14mm" },
  });
  writeFileSync(`public/manuals/${m.id}.pdf`, pdf);
  console.log(`public/manuals/${m.id}.pdf を作成しました（${Math.round(pdf.length / 1024)}KB）`);
}
await browser.close();
server.close();
