// 公式記録の計算と、日本ハンドボール協会の公式記録Excel（ランニングスコア作成用）への書き出し。
// Excel は「入力欄の値だけ」を書き換え、計算式・書式・印刷範囲には手を付けません（docs/12）。
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import type { EventKind, Match, MatchEvent, RecordInfo, ScoresheetPerson } from "./types";
import { EVENT_LABEL } from "./types";

// ---------------------------------------------------------------------
// 時間と得点
// ---------------------------------------------------------------------

/** 前後半の長さ（分）。大学は30分ハーフ、延長は5分ハーフ */
export const HALF_MINUTES = 30;
export const EXTRA_MINUTES = 5;

/** 各ピリオドの開始時刻（秒） */
export function periodStart(period: number): number {
  const h = HALF_MINUTES * 60;
  const e = EXTRA_MINUTES * 60;
  return [0, 0, h, 2 * h, 2 * h + e, 2 * h + 2 * e, 2 * h + 3 * e, 2 * h + 4 * e][period] ?? 0;
}
export function periodEnd(period: number): number {
  return period === 7 ? periodStart(7) : periodStart(period + 1);
}

/** 秒 → "11:11" */
export function formatClock(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}
/** 秒 → Excel の時間欄（分秒4桁。例 "1111"） */
export function excelTime(sec: number): string {
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}${String(sec % 60).padStart(2, "0")}`;
}
/** "11:11"・"1111"・"11.11"・"11" を秒に。読めなければ null */
export function parseClock(text: string): number | null {
  const t = text.trim().replace(/[：.．]/g, ":");
  let m = t.match(/^(\d{1,3}):(\d{1,2})$/);
  if (!m && /^\d{3,4}$/.test(t)) m = [t, t.slice(0, -2), t.slice(-2)] as unknown as RegExpMatchArray;
  if (!m && /^\d{1,2}$/.test(t)) return Number(t) * 60;
  if (!m) return null;
  const s = Number(m[2]);
  if (s > 59) return null;
  return Number(m[1]) * 60 + s;
}

export function sortEvents<E extends Pick<MatchEvent, "period" | "gameSeconds" | "seq">>(events: E[]): E[] {
  return [...events].sort((a, b) => a.period - b.period || a.gameSeconds - b.gameSeconds || a.seq - b.seq);
}

const GOALS: EventKind[] = ["goal", "7m_goal"];

/** 記録から得点を数える（7mTC は最終得点に含めない） */
export function scoreFromEvents(events: MatchEvent[], homeTeamId: string, awayTeamId: string) {
  const count = (team: string, f: (e: MatchEvent) => boolean) => events.filter((e) => e.teamId === team && GOALS.includes(e.kind) && f(e)).length;
  return {
    homeFirst: count(homeTeamId, (e) => e.period === 1),
    awayFirst: count(awayTeamId, (e) => e.period === 1),
    homeScore: count(homeTeamId, (e) => e.period < 7),
    awayScore: count(awayTeamId, (e) => e.period < 7),
    homeSevenTc: count(homeTeamId, (e) => e.period === 7),
    awaySevenTc: count(awayTeamId, (e) => e.period === 7),
  };
}

/** 時間順に並べ、各記録の時点のスコア（ランニングスコア）を付ける */
export function runningScore(events: MatchEvent[], homeTeamId: string) {
  let h = 0;
  let a = 0;
  return sortEvents(events).map((e) => {
    if (GOALS.includes(e.kind) && e.period < 7) {
      if (e.teamId === homeTeamId) h++;
      else a++;
    }
    return { event: e, home: h, away: a };
  });
}

/** 個人ごとの警告・退場・失格の数（ルール上の注意を出すため） */
export function penaltyCounts(events: MatchEvent[], entryId: string) {
  const mine = events.filter((e) => e.entryId === entryId);
  return {
    warnings: mine.filter((e) => e.kind === "warning").length,
    suspensions: mine.filter((e) => e.kind === "suspension").length,
    disqualified: mine.some((e) => e.kind === "disqualification" || e.kind === "dq_report"),
  };
}

/** 入力の注意（止めはしないが、記録員に知らせる） */
export function eventWarnings(events: MatchEvent[], next: Pick<MatchEvent, "entryId" | "kind" | "teamId" | "period">): string[] {
  const out: string[] = [];
  if (next.entryId) {
    const c = penaltyCounts(events, next.entryId);
    if (c.disqualified) out.push("この人はすでに失格になっています。");
    if (next.kind === "warning" && c.warnings >= 1) out.push("この人は2回目の警告です（警告は1人1回まで）。");
    if (next.kind === "suspension" && c.suspensions >= 2) out.push("3回目の退場です。失格も記録してください。");
  }
  if (next.kind === "timeout") {
    const tos = events.filter((e) => e.kind === "timeout" && e.teamId === next.teamId);
    if (tos.length >= 3) out.push("このチームのタイムアウトは4回目です（1試合3回まで）。");
    else if (tos.filter((e) => e.period === next.period).length >= 2) out.push("このチームは同じ半分で3回目のタイムアウトです（1つの半分で2回まで）。");
  }
  return out;
}

// ---------------------------------------------------------------------
// Excel に書くセルの内容（ここまではExcelファイルを扱わない計算だけ）
// ---------------------------------------------------------------------
export type CellValue = string | number | { f: string } | null;
export interface ScoresheetCells {
  /** シート「試合情報とｻｲﾝ用①印刷」 */
  info: Record<string, CellValue>;
  /** シート「入力と①ｽｺｱ重ね印刷」 */
  input: Record<string, CellValue>;
}

export interface ScoresheetData {
  tournamentName: string;
  gender: "men" | "women";
  match: Pick<Match, "startsAt" | "venue" | "round" | "matchNo" | "homeTeamId" | "awayTeamId">;
  homeName: string;
  awayName: string;
  info: RecordInfo;
  roster: ScoresheetPerson[];
  events: MatchEvent[];
}

const PERIOD_ROW_LABEL: Record<number, string> = { 1: "前 半", 2: "後 半", 3: "延1前", 4: "延1後", 5: "延2前", 6: "延2後", 7: "7mTC" };
export const INPUT_FIRST_ROW = 10;
export const INPUT_LAST_ROW = 155;
const ROSTER_FIRST_ROW = 43;
const PLAYER_LAST_ROW = 106;
const STAFF_LAST_ROW = 72;

/** チーム略名（「〇〇大学」→「〇〇」） */
export function shortName(name: string) {
  const s = name.replace(/大学$/, "");
  return s || name;
}

const cols = (from: string, to: string) => {
  const out: string[] = [];
  for (let c = from.charCodeAt(0); c <= to.charCodeAt(0); c++) out.push(String.fromCharCode(c));
  return out;
};

export function buildScoresheetCells(d: ScoresheetData): ScoresheetCells {
  const info: Record<string, CellValue> = {};
  const input: Record<string, CellValue> = {};
  const { match: m } = d;
  const home = { id: m.homeTeamId, name: d.homeName, short: shortName(d.homeName) };
  const away = { id: m.awayTeamId, name: d.awayName, short: shortName(d.awayName) };

  // ---- 試合情報 ----
  // 年月日（テンプレートは「今日」になっているので、試合日にする。Excel の日付は 1899/12/30 からの日数）
  if (m.startsAt) {
    const serial = Math.floor((new Date(m.startsAt).getTime() + 9 * 3600_000) / 86_400_000) + 25569;
    for (const c of ["A2", "B1", "B2", "B3"]) info[c] = serial;
  }
  info.E1 = m.venue;
  info.E2 = d.tournamentName;
  info.E3 = d.gender === "men" ? "男子" : "女子";
  // 回戦の欄は「リーグ」とだけ表示する（数字を入れると「1リーグ」になるため）
  info.E4 = null;
  info.F4 = "リーグ";
  info.B5 = m.matchNo;
  info.E5 = d.info.prefecture;
  info.E6 = d.info.city;
  info.B8 = 1;
  info.B10 = 2;
  info.E8 = d.info.referees[0] ?? "";
  info.E9 = d.info.referees[1] ?? "";
  info.E10 = d.info.tds[0] ?? "";
  info.E11 = d.info.tds[1] ?? "";
  info.E12 = d.info.mo;
  info.B13 = d.info.throwOff === "A" ? "Ａチーム" : d.info.throwOff === "B" ? "Ｂチーム" : null;
  info.B14 = d.info.extra;
  // 大会の区分：学生・ブロック大会に○
  for (let r = 3; r <= 15; r++) info[`I${r}`] = null;
  info.I4 = "○";
  info.I12 = "○";

  // チーム一覧（A43:C）・審判員・TDの一覧（D・E）
  for (let r = ROSTER_FIRST_ROW; r <= ROSTER_FIRST_ROW + 29; r++) {
    for (const c of ["B", "C", "D", "E"]) info[`${c}${r}`] = null;
  }
  info.B43 = home.name;
  info.C43 = home.short;
  info.B44 = away.name;
  info.C44 = away.short;
  d.info.referees.forEach((n, i) => (info[`D${43 + i}`] = n || null));
  d.info.tds.forEach((n, i) => (info[`E${43 + i}`] = n || null));

  // 選手名簿（K〜O）・役員名簿（T〜X）
  for (let r = ROSTER_FIRST_ROW; r <= PLAYER_LAST_ROW; r++) for (const c of cols("K", "O")) info[`${c}${r}`] = null;
  for (let r = ROSTER_FIRST_ROW; r <= STAFF_LAST_ROW; r++) for (const c of cols("T", "X")) info[`${c}${r}`] = null;
  let pr = ROSTER_FIRST_ROW;
  let sr = ROSTER_FIRST_ROW;
  for (const t of [home, away]) {
    const people = d.roster.filter((p) => p.teamId === t.id);
    const players = people.filter((p) => p.kind === "player").sort((a, b) => Number(a.number) - Number(b.number));
    const staff = people.filter((p) => p.kind === "staff").sort((a, b) => a.number.localeCompare(b.number));
    for (const p of players) {
      if (pr > PLAYER_LAST_ROW) throw new Error("選手が多すぎて記録用紙に入りません。");
      info[`K${pr}`] = t.name;
      info[`L${pr}`] = t.short;
      info[`M${pr}`] = p.name;
      info[`N${pr}`] = p.captain ? "c" : null;
      info[`O${pr}`] = Number(p.number);
      pr++;
    }
    staff.forEach((p, i) => {
      if (sr > STAFF_LAST_ROW) throw new Error("役員が多すぎて記録用紙に入りません。");
      info[`T${sr}`] = t.name;
      info[`U${sr}`] = t.short;
      info[`V${sr}`] = p.name;
      info[`W${sr}`] = p.number === "A" ? "c" : null;
      info[`X${sr}`] = 101 + i;
      sr++;
    });
  }

  // ---- チームタイムアウト（入力シート上部の「タイムアウト（直接入力）」欄。完成スコアシート②③④の欄に反映される） ----
  // Aチーム：D6・E6・G6（1〜3回目）、F6＝2回目が前半か後半か。Bチーム：L6・M6・O6、N6
  const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  for (const [team, cols] of [[home.id, ["D6", "E6", "G6", "F6"]], [away.id, ["L6", "M6", "O6", "N6"]]] as const) {
    const tos = sortEvents(d.events.filter((e) => e.kind === "timeout" && e.teamId === team && e.period <= 2)).slice(0, 3);
    for (let i = 0; i < 3; i++) input[cols[i]] = tos[i] ? clock(tos[i].gameSeconds) : null;
    input[cols[3]] = tos[1] ? (tos[1].period === 1 ? "前" : "後") : null;
  }

  // ---- 試合中の記録 ----
  for (let r = INPUT_FIRST_ROW; r <= INPUT_LAST_ROW; r++) for (const c of cols("B", "G")) input[`${c}${r}`] = null;
  const rows: [CellValue, CellValue, CellValue, CellValue][] = [];
  const sorted = sortEvents(d.events);
  const periods = new Set([1, 2, ...sorted.map((e) => e.period)]);
  for (const period of [...periods].sort((a, b) => a - b)) {
    rows.push(["period", null, null, PERIOD_ROW_LABEL[period]]);
    for (const e of sorted.filter((x) => x.period === period)) {
      const team = e.teamId === home.id ? { f: "+C1" } : { f: "+K1" };
      const num = /^\d+$/.test(e.number) ? Number(e.number) : e.number || null;
      rows.push([team, num, EVENT_LABEL[e.kind], excelTime(e.gameSeconds)]);
    }
  }
  if (rows.length > INPUT_LAST_ROW - INPUT_FIRST_ROW + 1) throw new Error(`記録が多すぎて記録用紙（${INPUT_LAST_ROW - INPUT_FIRST_ROW + 1}行）に入りません。`);
  rows.forEach(([b, c, dd, e], i) => {
    const r = INPUT_FIRST_ROW + i;
    input[`B${r}`] = b;
    input[`C${r}`] = c;
    input[`D${r}`] = dd;
    input[`E${r}`] = e;
  });
  return { info, input };
}

// ---------------------------------------------------------------------
// Excel ファイル（xlsx＝中身はXMLのzip）の書き換え
// ---------------------------------------------------------------------
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function colNum(col: string) {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
function splitRef(ref: string) {
  const m = ref.match(/^([A-Z]+)(\d+)$/)!;
  return { col: m[1], row: Number(m[2]) };
}

function cellXml(ref: string, style: string, v: CellValue) {
  const s = style ? ` s="${style}"` : "";
  if (v === null || v === "") return `<c r="${ref}"${s}/>`;
  if (typeof v === "number") return `<c r="${ref}"${s}><v>${v}</v></c>`;
  if (typeof v === "object") return `<c r="${ref}"${s} t="str"><f>${esc(v.f)}</f></c>`;
  return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

const CELL_RE = /<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>[\s\S]*?<\/c>)/g;

/** シートのXMLの指定セルを書き換える（書式は残す） */
export function setCells(sheetXml: string, cells: Record<string, CellValue>): string {
  const byRow = new Map<number, [string, CellValue][]>();
  for (const [ref, v] of Object.entries(cells)) {
    const { row } = splitRef(ref);
    byRow.set(row, [...(byRow.get(row) ?? []), [ref, v]]);
  }
  const done = new Set<number>();
  let xml = sheetXml.replace(/<row r="(\d+)"([^>]*?)(\/>|>([\s\S]*?)<\/row>)/g, (whole, rStr: string, attrs: string, _tail: string, inner: string | undefined) => {
    const r = Number(rStr);
    const changes = byRow.get(r);
    if (!changes) return whole;
    done.add(r);
    return `<row r="${r}"${attrs}>${applyRow(inner ?? "", changes)}</row>`;
  });
  // シートにまだない行を追加する
  const missing = [...byRow.keys()].filter((r) => !done.has(r)).sort((a, b) => a - b);
  for (const r of missing) {
    const rowXml = `<row r="${r}">${applyRow("", byRow.get(r)!)}</row>`;
    let inserted = false;
    xml = xml.replace(/<row r="(\d+)"/g, (m0, n: string) => {
      if (!inserted && Number(n) > r) {
        inserted = true;
        return rowXml + m0;
      }
      return m0;
    });
    if (!inserted) xml = xml.replace("</sheetData>", rowXml + "</sheetData>");
  }
  return xml;
}

function applyRow(inner: string, changes: [string, CellValue][]) {
  const existing: { ref: string; col: number; xml: string; style: string }[] = [];
  inner.replace(CELL_RE, (whole: string, col: string, row: string, attrs: string) => {
    const st = attrs.match(/\ss="(\d+)"/);
    existing.push({ ref: col + row, col: colNum(col), xml: whole, style: st ? st[1] : "" });
    return whole;
  });
  const map = new Map(existing.map((e) => [e.ref, e]));
  for (const [ref, v] of changes) {
    const cur = map.get(ref);
    map.set(ref, { ref, col: colNum(splitRef(ref).col), xml: cellXml(ref, cur?.style ?? "", v), style: cur?.style ?? "" });
  }
  return [...map.values()].sort((a, b) => a.col - b.col).map((c) => c.xml).join("");
}

const SHEET_INFO = "xl/worksheets/sheet1.xml";
const SHEET_INPUT = "xl/worksheets/sheet2.xml";

/** テンプレートのExcelにセルの内容を書き込んだファイルを返す */
export function fillScoresheet(template: Uint8Array, cells: ScoresheetCells): Uint8Array {
  const files = unzipSync(template);
  if (!files[SHEET_INFO] || !files[SHEET_INPUT]) throw new Error("公式記録のExcelの形が想定と違います。");
  files[SHEET_INFO] = strToU8(setCells(strFromU8(files[SHEET_INFO]), cells.info));
  files[SHEET_INPUT] = strToU8(setCells(strFromU8(files[SHEET_INPUT]), cells.input));
  // 計算式のセルに残っている前の計算結果を消す（Excel 以外のアプリでも開いたときに計算し直されるように）
  for (const name of Object.keys(files)) {
    if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) {
      files[name] = strToU8(strFromU8(files[name]).replace(/(<f[^>]*\/>|<f[^>]*>[^<]*<\/f>)<v>[^<]*<\/v>/g, "$1").replace(/(<f[^>]*\/>|<f[^>]*>[^<]*<\/f>)<v\/>/g, "$1"));
    }
  }
  // 計算の順番の記録を消し、開いたときにすべて計算し直してもらう
  delete files["xl/calcChain.xml"];
  files["[Content_Types].xml"] = strToU8(strFromU8(files["[Content_Types].xml"]).replace(/<Override[^>]*calcChain[^>]*\/>/, ""));
  files["xl/_rels/workbook.xml.rels"] = strToU8(strFromU8(files["xl/_rels/workbook.xml.rels"]).replace(/<Relationship[^>]*calcChain[^>]*\/>/, ""));
  files["xl/workbook.xml"] = strToU8(
    strFromU8(files["xl/workbook.xml"])
      .replace(/<calcPr([^>]*?)\/>/, (_m, a: string) => `<calcPr${a.replace(/\sfullCalcOnLoad="[^"]*"/, "")} fullCalcOnLoad="1"/>`)
      .replace(/activeTab="\d+"/, 'activeTab="0"'),
  );
  return zipSync(files, { level: 6 });
}

/** ダウンロード用のファイル名 */
export function scoresheetFileName(m: Pick<Match, "startsAt" | "matchNo">, home: string, away: string) {
  const d = m.startsAt ? new Date(new Date(m.startsAt).getTime() + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "") : "日程未定";
  return `公式記録_${d}_${m.matchNo ? `No${m.matchNo}_` : ""}${shortName(home)}対${shortName(away)}.xlsx`.replace(/[\\/:*?"<>|\s]/g, "");
}
