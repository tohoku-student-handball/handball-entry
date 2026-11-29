// 「記録用紙 ランニングスコア」（日本ハンドボール協会の公式記録Excelのランニングスコア印刷シート）と
// 同じ配置の用紙を、A4縦の SVG（画像）として組み立てる。PDF にするのは pdf.ts。
// 単位はすべて mm（A4 = 210 × 297）。
import { excelTime, scoreFromEvents, sortEvents, type ScoresheetData } from "./scoresheet";
import type { EventKind, MatchEvent, ScoresheetPerson } from "./types";

export const PAGE_W = 210;
export const PAGE_H = 297;

const ROW = 3.35;
const MINT = "#c9f5df";
const LINE = "#333";
const WEEK = "日月火水木金土";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** ランニングスコアの「結果」欄の記号 */
const MARK: Record<EventKind, string> = {
  goal: "",
  "7m_goal": "○",
  "7m_miss": "×",
  warning: "W",
  suspension: "S",
  disqualification: "D",
  dq_report: "DR",
  timeout: "T",
};
const PERIOD_ROW: Record<number, string> = { 1: "前　半", 2: "後　半", 3: "延長1前", 4: "延長1後", 5: "延長2前", 6: "延長2後", 7: "7mTC" };

/** ランニングスコアの1行（区切りの行、または記録の行） */
export interface RunningRow {
  period?: number;
  side?: "A" | "B";
  number?: string;
  mark?: string;
  /** その時点の得点（得点した側だけ） */
  score?: number;
  time?: string;
}

/** 記録を、ランニングスコアの行に並べる */
export function runningRows(d: ScoresheetData): RunningRow[] {
  const rows: RunningRow[] = [];
  const sorted = sortEvents(d.events);
  const periods = [...new Set([1, 2, ...sorted.map((e) => e.period)])].sort((a, b) => a - b);
  let a = 0;
  let b = 0;
  let tcA = 0;
  let tcB = 0;
  for (const p of periods) {
    rows.push({ period: p });
    for (const e of sorted.filter((x) => x.period === p)) {
      const side = e.teamId === d.match.homeTeamId ? "A" : "B";
      const goal = e.kind === "goal" || e.kind === "7m_goal";
      let score: number | undefined;
      if (goal) {
        if (p === 7) score = side === "A" ? ++tcA : ++tcB;
        else score = side === "A" ? ++a : ++b;
      }
      rows.push({ side, number: e.kind === "timeout" ? "" : e.number, mark: MARK[e.kind], score, time: excelTime(e.gameSeconds) });
    }
  }
  return rows;
}

/** 名簿の欄：得点・警告・退場・失格の時間 */
function personStats(events: MatchEvent[], entryId: string) {
  const mine = sortEvents(events.filter((e) => e.entryId === entryId && e.period < 7));
  const t = (e: MatchEvent) => `${Math.floor(e.gameSeconds / 60)}:${String(e.gameSeconds % 60).padStart(2, "0")}`;
  return {
    goals: mine.filter((e) => e.kind === "goal" || e.kind === "7m_goal").length,
    warning: mine.find((e) => e.kind === "warning"),
    suspensions: mine.filter((e) => e.kind === "suspension"),
    dq: mine.find((e) => e.kind === "disqualification" || e.kind === "dq_report"),
    report: mine.some((e) => e.kind === "dq_report"),
    t,
  };
}

class Svg {
  parts: string[] = [];
  rect(x: number, y: number, w: number, h: number, opt: { fill?: string; stroke?: string; sw?: number } = {}) {
    this.parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${opt.fill ?? "none"}" stroke="${opt.stroke ?? LINE}" stroke-width="${opt.sw ?? 0.2}"/>`);
  }
  fill(x: number, y: number, w: number, h: number, color: string) {
    this.parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}" stroke="none"/>`);
  }
  line(x1: number, y1: number, x2: number, y2: number, sw = 0.2) {
    this.parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${LINE}" stroke-width="${sw}"/>`);
  }
  text(x: number, y: number, s: string | number | undefined, opt: { size?: number; anchor?: "start" | "middle" | "end"; bold?: boolean; spacing?: number; maxW?: number } = {}) {
    if (s === undefined || s === "") return;
    const str = String(s);
    const size = opt.size ?? 2.3;
    // 長い名前は枠に収まるよう横幅を縮める
    const est = [...str].reduce((n, ch) => n + (ch.charCodeAt(0) > 0xff ? 1 : 0.55), 0) * size;
    const fit = opt.maxW && est > opt.maxW ? ` textLength="${opt.maxW}" lengthAdjust="spacingAndGlyphs"` : "";
    this.parts.push(
      `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${opt.anchor ?? "start"}"${opt.bold ? ' font-weight="bold"' : ""}${opt.spacing ? ` letter-spacing="${opt.spacing}"` : ""}${fit}>${esc(str)}</text>`,
    );
  }
  /** 枠の中央に書く */
  cell(x: number, y: number, w: number, h: number, s: string | number | undefined, opt: { size?: number; bold?: boolean; anchor?: "start" | "middle" } = {}) {
    const size = opt.size ?? 2.3;
    const anchor = opt.anchor ?? "middle";
    this.text(anchor === "middle" ? x + w / 2 : x + 1, y + h / 2 + size * 0.36, s, { size, bold: opt.bold, anchor, maxW: w - 1 });
  }
  toString() {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_W}mm" height="${PAGE_H}mm" viewBox="0 0 ${PAGE_W} ${PAGE_H}" ` +
      `font-family="'Hiragino Kaku Gothic ProN','Hiragino Sans','Yu Gothic','Meiryo','Noto Sans JP','Noto Sans CJK JP',sans-serif">` +
      `<rect width="${PAGE_W}" height="${PAGE_H}" fill="#fff"/>${this.parts.join("")}</svg>`
    );
  }
}

// ランニングスコアの2つの列（左・右）の位置
const BLOCKS = [
  { x: 95, rows: 54 },
  { x: 147, rows: 44 },
];
const RUN_TOP = 50;
const RUN_COLS = [7, 6, 6, 12, 6, 6, 7]; // 背番号・結果・得点・時間・得点・結果・背番号

function drawRunningBlock(g: Svg, x: number, rowsCap: number, rows: RunningRow[]) {
  const w = RUN_COLS.reduce((a, b) => a + b, 0);
  const xs = RUN_COLS.reduce<number[]>((acc, c) => [...acc, acc[acc.length - 1] + c], [x]);
  // 見出し
  g.fill(x, RUN_TOP, w, ROW * 2, MINT);
  g.rect(x, RUN_TOP, w, ROW * 2);
  g.line(x, RUN_TOP + ROW, x + w, RUN_TOP + ROW);
  g.cell(xs[0], RUN_TOP, xs[3] - xs[0], ROW, "A");
  g.cell(xs[4], RUN_TOP, xs[7] - xs[4], ROW, "B");
  g.line(xs[3], RUN_TOP, xs[3], RUN_TOP + ROW);
  g.line(xs[4], RUN_TOP, xs[4], RUN_TOP + ROW);
  ["背番", "結果", "得点", "時間", "得点", "結果", "背番"].forEach((h, i) => g.cell(xs[i], RUN_TOP + ROW, RUN_COLS[i], ROW, h, { size: 1.7 }));
  for (let i = 1; i < 7; i++) g.line(xs[i], RUN_TOP + ROW, xs[i], RUN_TOP + ROW * 2);
  // 行
  const top = RUN_TOP + ROW * 2;
  for (let r = 0; r < rowsCap; r++) {
    const y = top + r * ROW;
    if (r % 2 === 0) g.fill(x, y, w, ROW, MINT);
    const row = rows[r];
    if (!row) continue;
    if (row.period) {
      g.cell(xs[3], y, RUN_COLS[3], ROW, PERIOD_ROW[row.period], { size: 2.1 });
      continue;
    }
    const left = row.side === "A";
    const [num, mark, score] = left ? [0, 1, 2] : [6, 5, 4];
    g.cell(xs[num], y, RUN_COLS[num], ROW, row.number);
    g.cell(xs[mark], y, RUN_COLS[mark], ROW, row.mark, { size: row.mark === "DR" ? 1.8 : 2.3 });
    g.cell(xs[score], y, RUN_COLS[score], ROW, row.score);
    if (row.time) {
      g.cell(xs[3], y, RUN_COLS[3] / 2, ROW, row.time.slice(0, 2));
      g.cell(xs[3] + RUN_COLS[3] / 2, y, RUN_COLS[3] / 2, ROW, row.time.slice(2));
    }
  }
  g.rect(x, top, w, rowsCap * ROW);
}

function drawRoster(g: Svg, y0: number, teamName: string, people: ScoresheetPerson[], events: MatchEvent[]) {
  const x = 18;
  const cols = [7, 27, 5, 7, 16, 7, 4]; // No・氏名・G・W・2'・D・DR
  const xs = cols.reduce<number[]>((acc, c) => [...acc, acc[acc.length - 1] + c], [x]);
  const w = xs[7] - x;
  const players = people.filter((p) => p.kind === "player").sort((a, b) => Number(a.number) - Number(b.number));
  const staff = people.filter((p) => p.kind === "staff").sort((a, b) => a.number.localeCompare(b.number));
  // 見出し
  g.fill(x, y0, w, ROW, MINT);
  ["No.", teamName, "G", "W", "2'", "D", "DR"].forEach((h, i) => g.cell(xs[i], y0, cols[i], ROW, h, { size: i === 1 ? 2.3 : 2.1, bold: i === 1 }));
  const playerRows = 17;
  const staffRows = 5;
  for (let r = 0; r < playerRows + staffRows; r++) {
    const y = y0 + ROW * (r + 1);
    if (r % 2 === 0) g.fill(x, y, w, ROW, MINT);
    const isStaff = r >= playerRows;
    const p = isStaff ? staff[r - playerRows] : players[r];
    if (isStaff && r === playerRows) g.line(x, y, x + w, y, 0.3);
    if (!p) {
      if (isStaff && r === playerRows) g.cell(xs[0], y, cols[0] + 4, ROW, "監督A", { size: 1.9, anchor: "start" });
      continue;
    }
    const st = personStats(events, p.entryId);
    g.cell(xs[0], y, cols[0], ROW, isStaff ? `役員${p.number}` : p.number, { size: isStaff ? 1.8 : 2.3 });
    g.cell(xs[1], y, cols[1], ROW, `${p.name}${p.captain ? "（c）" : ""}`, { size: 2.3 });
    if (!isStaff && st.goals) g.cell(xs[2], y, cols[2], ROW, st.goals);
    if (st.warning) g.cell(xs[3], y, cols[3], ROW, st.t(st.warning), { size: 1.8 });
    if (st.suspensions.length) g.cell(xs[4], y, cols[4], ROW, st.suspensions.map(st.t).join(" "), { size: 1.7 });
    if (st.dq) g.cell(xs[5], y, cols[5], ROW, st.t(st.dq), { size: 1.8 });
    if (st.report) g.cell(xs[6], y, cols[6], ROW, "○", { size: 1.9 });
  }
  const h = ROW * (playerRows + staffRows + 1);
  g.rect(x, y0, w, h);
  for (let i = 1; i < 7; i++) g.line(xs[i], y0, xs[i], y0 + h);
  g.line(x, y0 + ROW, x + w, y0 + ROW);
  return y0 + h;
}

/** ランニングスコアの用紙（SVG）。記録が多くて1枚に入らないときは2枚以上になる */
export function runningSheetPages(d: ScoresheetData): string[] {
  const rows = runningRows(d);
  const perPage = BLOCKS.reduce((n, b) => n + b.rows, 0);
  const pages: string[] = [];
  for (let start = 0; start === 0 || start < rows.length; start += perPage) pages.push(drawPage(d, rows.slice(start, start + perPage), start / perPage + 1));
  return pages;
}

function drawPage(d: ScoresheetData, rows: RunningRow[], pageNo: number): string {
  const g = new Svg();
  const m = d.match;
  const sc = scoreFromEvents(d.events, m.homeTeamId, m.awayTeamId);

  // ---- 表題 ----
  g.text(35, 21, "Japan Handball Association", { size: 2.6 });
  g.text(117, 16.5, "記　録　用　紙", { size: 4, anchor: "middle", spacing: 1.5 });
  g.text(117, 21.5, "ラ ン ニ ン グ ス コ ア", { size: 3.5, anchor: "middle", spacing: 1 });
  g.rect(144, 11.5, 52, 10.5, { sw: 0.3 });
  g.line(154, 11.5, 154, 22);
  g.text(149, 16, "試合", { size: 2, anchor: "middle" });
  g.text(149, 19, "番号", { size: 2, anchor: "middle" });
  g.cell(154, 11.5, 42, 10.5, m.matchNo, { size: 4.5 });
  if (pageNo > 1) g.text(196, 9.5, `（${pageNo}枚目）`, { size: 2.2, anchor: "end" });
  g.fill(28, 22, 168, 1.2, "#777");

  // ---- 年月日・会場・大会名 ----
  g.rect(18, 25.5, 178, 11, { sw: 0.3 });
  g.line(18, 31, 196, 31);
  g.line(33, 25.5, 33, 36.5);
  g.cell(18, 25.5, 15, 5.5, "年月日", { size: 2.2 });
  g.cell(18, 31, 15, 5.5, "大会名", { size: 2.2 });
  if (m.startsAt) {
    const j = new Date(new Date(m.startsAt).getTime() + 9 * 3600_000);
    g.text(36, 29.2, `${j.getUTCFullYear()}　年　　${j.getUTCMonth() + 1}　月　　${j.getUTCDate()}　日　（${WEEK[j.getUTCDay()]}）`, { size: 2.4 });
  }
  g.line(95, 25.5, 95, 31);
  g.line(107, 25.5, 107, 31);
  g.cell(95, 25.5, 12, 5.5, "会場名", { size: 2.2 });
  g.text(108, 29.2, m.venue, { size: 2.4, maxW: 86 });
  g.text(34, 34.7, d.tournamentName, { size: 2.4, maxW: 160 });

  // ---- チーム名・得点 ----
  g.rect(18, 39.5, 108, 7.5, { sw: 0.3 });
  const tx = [18, 24, 61, 69, 78, 86, 120, 126];
  for (const x of tx.slice(1, -1)) g.line(x, 39.5, x, 47);
  g.cell(18, 39.5, 6, 7.5, "A", { size: 2.2 });
  g.cell(24, 39.5, 37, 7.5, d.homeName, { size: 2.6 });
  g.cell(61, 39.5, 8, 7.5, sc.homeScore, { size: 4, bold: true });
  g.cell(69, 39.5, 9, 7.5, "VS", { size: 2.4 });
  g.cell(78, 39.5, 8, 7.5, sc.awayScore, { size: 4, bold: true });
  g.cell(86, 39.5, 34, 7.5, d.awayName, { size: 2.6 });
  g.cell(120, 39.5, 6, 7.5, "B", { size: 2.2 });
  g.rect(137, 39.5, 59, 7.5, { sw: 0.3 });
  g.line(152, 39.5, 152, 47);
  g.cell(137, 39.5, 15, 7.5, d.gender === "men" ? "男子" : "女子", { size: 2.4 });
  g.cell(152, 39.5, 44, 7.5, "リーグ", { size: 2.4 });

  // ---- スローオフ・ピリオドごとの得点 ----
  g.rect(18, 50, 37, 7);
  g.text(19, 53, "スローオフ", { size: 2.1 });
  const thr = d.info.throwOff === "A" ? d.homeName : d.info.throwOff === "B" ? d.awayName : "";
  g.cell(18, 53, 37, 4, thr, { size: 2.2 });
  const per = (p: number, team: string) => d.events.filter((e) => e.teamId === team && e.period === p && (e.kind === "goal" || e.kind === "7m_goal")).length;
  const periodRows: [string, number][] = [["前半", 1], ["後半", 2]];
  if (d.info.extra >= 2) periodRows.push(["第1延長前", 3], ["第1延長後", 4]);
  if (d.info.extra >= 3) periodRows.push(["第2延長前", 5], ["第2延長後", 6]);
  if (d.info.extra >= 1) periodRows.push(["7mTC", 7]);
  periodRows.forEach(([label, p], i) => {
    const y = 47 + i * ROW;
    g.rect(61, y, 30, ROW);
    g.text(60, y + 2.4, label, { size: 1.8, anchor: "end" });
    g.cell(61, y, 30, ROW, `${per(p, m.homeTeamId)}　－　${per(p, m.awayTeamId)}`, { size: 2.2 });
  });

  // ---- 名簿 ----
  const people = (team: string) => d.roster.filter((p) => p.teamId === team);
  const yA = drawRoster(g, 70, d.homeName, people(m.homeTeamId), d.events);
  const yB = drawRoster(g, yA + 1.5, d.awayName, people(m.awayTeamId), d.events);
  // 審判員・TD・MO
  const staffY = yB + 1.5;
  ([["Ref", d.info.referees], ["ＴＤ", d.info.tds], ["ＭＯ", [d.info.mo]]] as [string, string[]][]).forEach(([label, names], i) => {
    const y = staffY + i * ROW;
    g.fill(18, y, 73, ROW, i % 2 === 0 ? MINT : "#fff");
    g.cell(18, y, 10, ROW, label, { size: 2 });
    g.cell(28, y, 31, ROW, names[0] ?? "", { size: 2.2 });
    g.cell(59, y, 32, ROW, names[1] ?? "", { size: 2.2 });
  });
  g.rect(18, staffY, 73, ROW * 3);

  // ---- ランニングスコア ----
  let used = 0;
  for (const b of BLOCKS) {
    drawRunningBlock(g, b.x, b.rows, rows.slice(used, used + b.rows));
    used += b.rows;
  }
  const memoY = RUN_TOP + ROW * (2 + BLOCKS[1].rows) + 2;
  g.rect(147, memoY, 50, staffY + ROW * 3 - memoY);
  g.text(148, memoY + 3, "特記事項", { size: 2.1 });
  if (sc.homeSevenTc + sc.awaySevenTc > 0) g.text(148, memoY + 7, `7mTC　${sc.homeSevenTc} － ${sc.awaySevenTc}`, { size: 2.2 });

  // ---- 下の線 ----
  const footY = staffY + ROW * 3 + 3;
  g.fill(18, footY, 178, 1.2, "#777");
  g.text(190, footY + 5, "（公財）日本ハンドボール協会", { size: 2.4, anchor: "end", spacing: 0.3 });
  g.text(18, footY + 5, "結果：○ 7mT得点　× 7mT失敗　W 警告　S 退場　D 失格　DR 報告書付き失格　T タイムアウト", { size: 1.9 });
  return g.toString();
}
