import type { Match } from "./types";

/**
 * 順位表の計算（リーグ戦）。
 * 勝ち点：勝ち2・引き分け1・負け0。
 * 同じ勝ち点のときは、次の順に比べます（2026年11月 東北学連に確認済み）。
 *   1. 同じ勝ち点のチーム同士の試合の勝ち点
 *   2. 同じ勝ち点のチーム同士の試合の得失点差
 *   3. 全試合の得失点差
 *   4. 全試合の総得点
 *   それでも並ぶ場合は同順位（抽選などは事務局が判断）。
 * 順位に入るのは「確定済み」で「終了」または「没収試合」の試合だけです。
 */
export interface StandingRow {
  teamId: string;
  rank: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
}

export const POINTS = { win: 2, draw: 1, loss: 0 } as const;

/** 順位に入る試合か（確定済みで、スコアが入っていて、終了または没収試合） */
export function countsForStandings(m: Pick<Match, "status" | "confirmedAt" | "homeScore" | "awayScore">): boolean {
  return (m.status === "finished" || m.status === "forfeit") && !!m.confirmedAt && m.homeScore != null && m.awayScore != null;
}

type Result = Pick<Match, "homeTeamId" | "awayTeamId" | "homeScore" | "awayScore">;

function tally(teamIds: string[], matches: Result[]): Map<string, StandingRow> {
  const rows = new Map<string, StandingRow>();
  for (const id of teamIds) rows.set(id, { teamId: id, rank: 0, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDiff: 0, points: 0 });
  for (const m of matches) {
    const h = rows.get(m.homeTeamId);
    const a = rows.get(m.awayTeamId);
    if (!h || !a || m.homeScore == null || m.awayScore == null) continue;
    const add = (r: StandingRow, gf: number, ga: number) => {
      r.played++;
      r.goalsFor += gf;
      r.goalsAgainst += ga;
      r.goalDiff = r.goalsFor - r.goalsAgainst;
      if (gf > ga) { r.won++; r.points += POINTS.win; }
      else if (gf === ga) { r.drawn++; r.points += POINTS.draw; }
      else { r.lost++; r.points += POINTS.loss; }
    };
    add(h, m.homeScore, m.awayScore);
    add(a, m.awayScore, m.homeScore);
  }
  return rows;
}

/**
 * 順位表を計算します。teamIds は部に属するすべてのチーム（試合がなくても表に出す）。
 * matches はその部の試合（未確定のものが混ざっていてもよい。自動で除きます）。
 * openIds はオープン参加のチーム：その試合はほかのチームの成績に含めず、順位もつけない（rank は 0。表の最後に出す）。
 */
export function computeStandings(teamIds: string[], matches: Match[], openIds: Set<string> = new Set()): StandingRow[] {
  const counted = matches.filter(countsForStandings);
  const regular = teamIds.filter((id) => !openIds.has(id));
  const regularMatches = counted.filter((m) => !openIds.has(m.homeTeamId) && !openIds.has(m.awayTeamId));
  const all = tally(regular, regularMatches);
  const overall = [...all.values()];

  // 勝ち点でグループに分け、グループ内を直接対決などで並べる
  const byPoints = new Map<number, StandingRow[]>();
  for (const r of overall) byPoints.set(r.points, [...(byPoints.get(r.points) ?? []), r]);
  const sorted: StandingRow[][] = [];
  for (const pts of [...byPoints.keys()].sort((a, b) => b - a)) sorted.push(...splitTies(byPoints.get(pts)!, regularMatches));

  let rank = 1;
  const result: StandingRow[] = [];
  for (const group of sorted) {
    for (const r of group) result.push({ ...r, rank });
    rank += group.length;
  }
  // オープン参加のチーム：自分の試合の成績だけを出し、順位はつけない
  const open = teamIds.filter((id) => openIds.has(id));
  if (open.length) {
    const own = tally(teamIds, counted);
    for (const id of open) result.push({ ...own.get(id)!, rank: 0 });
  }
  return result;
}

/** 勝ち点が同じチームの並べ方。戻り値は「同順位のまとまり」の並び */
function splitTies(rows: StandingRow[], matches: Result[]): StandingRow[][] {
  if (rows.length === 1) return [rows];
  const ids = new Set(rows.map((r) => r.teamId));
  const h2h = tally([...ids], matches.filter((m) => ids.has(m.homeTeamId) && ids.has(m.awayTeamId)));
  const key = (r: StandingRow) => {
    const x = h2h.get(r.teamId)!;
    return [x.points, x.goalDiff, r.goalDiff, r.goalsFor];
  };
  const cmp = (a: StandingRow, b: StandingRow) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i];
    return 0;
  };
  const ordered = [...rows].sort(cmp);
  const groups: StandingRow[][] = [];
  for (const r of ordered) {
    const last = groups[groups.length - 1];
    if (last && cmp(last[0], r) === 0) last.push(r);
    else groups.push([r]);
  }
  return groups;
}

/**
 * 総当たりの組み合わせを作ります（サークル方式）。
 * 戻り値は節ごとの [ホーム, アウェイ] の組。チーム数が奇数のときは、各節で1チームが休み。
 * rounds=2 にすると、ホームとアウェイを入れ替えた2回戦総当たりになります。
 */
export function roundRobin(teamIds: string[], rounds = 1): [string, string][][] {
  const list: (string | null)[] = [...teamIds];
  if (list.length < 2) return [];
  if (list.length % 2 === 1) list.push(null);
  const n = list.length;
  const firstLeg: [string, string][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const pairs: [string, string][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = list[i];
      const b = list[n - 1 - i];
      if (a && b) pairs.push(r % 2 === 0 ? [a, b] : [b, a]);
    }
    firstLeg.push(pairs);
    // 先頭を固定して残りを回す
    list.splice(1, 0, list.pop()!);
  }
  const out = [...firstLeg];
  for (let k = 1; k < rounds; k++) out.push(...firstLeg.map((pairs) => pairs.map(([h, a]) => (k % 2 === 1 ? [a, h] : [h, a]) as [string, string])));
  return out;
}

/** 試合の勝敗の表示（チームから見て） */
export function resultFor(m: Pick<Match, "homeTeamId" | "homeScore" | "awayScore">, teamId: string): "win" | "draw" | "loss" | null {
  if (m.homeScore == null || m.awayScore == null) return null;
  const [mine, theirs] = m.homeTeamId === teamId ? [m.homeScore, m.awayScore] : [m.awayScore, m.homeScore];
  return mine > theirs ? "win" : mine === theirs ? "draw" : "loss";
}

/**
 * Excel などから貼り付けた日程（タブ区切り）を読み取ります。
 * 1行1試合：日付 / 開始時刻 / 会場 / ホーム / アウェイ / 節（任意） / 試合番号（任意）
 * 例：2027/5/12	10:00	カメイアリーナ仙台	東北学院大学	仙台大学	1	1
 * チーム名は findTeam で探します（大学名・表示名・略称など）。
 */
export interface ParsedRow {
  line: number;
  startsAt: string | null;
  venue: string;
  homeTeamId: string | null;
  awayTeamId: string | null;
  round: number | null;
  matchNo: string;
  errors: string[];
}

export function parseSchedule(text: string, findTeam: (name: string) => string | null): ParsedRow[] {
  const rows: ParsedRow[] = [];
  text.split(/\r?\n/).forEach((raw, idx) => {
    if (!raw.trim()) return;
    const cols = (raw.includes("\t") ? raw.split("\t") : raw.split(/,|\s{2,}/)).map((c) => c.trim());
    const [date, time, venue = "", home = "", away = "", round = "", no = ""] = cols;
    const errors: string[] = [];
    const startsAt = toIso(date ?? "", time ?? "");
    if (!startsAt) errors.push("日付・時刻が読み取れません（例：2027/5/12 と 10:00）");
    const homeTeamId = findTeam(home);
    const awayTeamId = findTeam(away);
    if (!homeTeamId) errors.push(`チーム「${home || "（空欄）"}」が見つかりません`);
    if (!awayTeamId) errors.push(`チーム「${away || "（空欄）"}」が見つかりません`);
    if (homeTeamId && homeTeamId === awayTeamId) errors.push("同じチーム同士になっています");
    const r = round ? Number(round.replace(/[^0-9]/g, "")) : NaN;
    rows.push({ line: idx + 1, startsAt, venue, homeTeamId, awayTeamId, round: Number.isFinite(r) && r > 0 ? r : null, matchNo: no, errors });
  });
  return rows;
}

/** 「2027/5/12」「2027-05-12」「5/12（年は省略で今年度）」と「10:00」を日本時間のISO形式に */
export function toIso(date: string, time: string, defaultYear = 2027): string | null {
  const d = date.replace(/[年月]/g, "/").replace(/日.*$/, "").replace(/\(.*\)|（.*）/g, "").trim();
  const m = d.match(/^(?:(\d{4})[/-])?(\d{1,2})[/-](\d{1,2})$/);
  const t = time.trim().replace("：", ":").match(/^(\d{1,2}):(\d{2})$/);
  if (!m || !t) return null;
  const y = m[1] ? Number(m[1]) : defaultYear;
  const mo = Number(m[2]);
  const da = Number(m[3]);
  const h = Number(t[1]);
  const mi = Number(t[2]);
  if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${y}-${pad(mo)}-${pad(da)}T${pad(h)}:${pad(mi)}:00+09:00`;
}
