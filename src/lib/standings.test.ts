import { describe, expect, it } from "vitest";
import { computeStandings, countsForStandings, parseSchedule, roundRobin, toIso } from "./standings";
import type { Match } from "./types";

let seq = 0;
function m(home: string, away: string, hs: number | null, as: number | null, extra: Partial<Match> = {}): Match {
  return {
    id: `m${++seq}`, tournamentId: "t", divisionId: "d", round: 1, matchNo: "", startsAt: null, venue: "",
    homeTeamId: home, awayTeamId: away, status: "finished", homeFirst: null, awayFirst: null,
    homeScore: hs, awayScore: as, note: "", confirmedAt: "2027-05-12T12:00:00+09:00", updatedAt: "",
    scorerEmails: [], recordStatus: "none", recordInfo: { referees: [], tds: [], mo: "", throwOff: "", extra: 0, prefecture: "", city: "" }, recordCompletedAt: null, ...extra,
  };
}

describe("順位表", () => {
  it("勝ち2・分け1・負け0で並ぶ", () => {
    const rows = computeStandings(["A", "B", "C"], [m("A", "B", 30, 20), m("B", "C", 25, 25), m("A", "C", 20, 21)]);
    expect(rows.map((r) => [r.teamId, r.points, r.rank])).toEqual([["C", 3, 1], ["A", 2, 2], ["B", 1, 3]]);
    const a = rows.find((r) => r.teamId === "A")!;
    expect([a.played, a.won, a.lost, a.goalsFor, a.goalsAgainst, a.goalDiff]).toEqual([2, 1, 1, 50, 41, 9]);
  });

  it("未確定・予定・中止の試合は数えない", () => {
    const rows = computeStandings(["A", "B"], [
      m("A", "B", 30, 20, { confirmedAt: null }),
      m("A", "B", null, null, { status: "scheduled", confirmedAt: null }),
      m("A", "B", 10, 0, { status: "cancelled" }),
    ]);
    expect(rows.every((r) => r.played === 0 && r.points === 0 && r.rank === 1)).toBe(true);
  });

  it("没収試合は数える", () => {
    expect(countsForStandings(m("A", "B", 10, 0, { status: "forfeit" }))).toBe(true);
  });

  it("勝ち点が並んだら直接対決の勝ち点で決める（得失点差より優先）", () => {
    // A と B は勝ち点4で並ぶ。全体の得失点差は B が上だが、直接対決は A が勝ち
    const rows = computeStandings(["A", "B", "C", "D"], [
      m("A", "B", 21, 20), m("A", "D", 21, 20), m("A", "C", 0, 10),
      m("B", "C", 40, 10), m("B", "D", 21, 20), m("D", "C", 20, 19),
    ]);
    expect(rows.find((r) => r.teamId === "B")!.goalDiff).toBeGreaterThan(rows.find((r) => r.teamId === "A")!.goalDiff);
    const order = rows.map((r) => r.teamId);
    expect(rows.find((r) => r.teamId === "A")!.points).toBe(rows.find((r) => r.teamId === "B")!.points);
    expect(order.indexOf("A")).toBeLessThan(order.indexOf("B"));
  });

  it("直接対決も同じなら直接対決の得失点差、次に全体の得失点差", () => {
    // A-B は1勝1敗で直接対決の得失点差が A +2
    const rows = computeStandings(["A", "B"], [m("A", "B", 25, 20), m("B", "A", 23, 20)]);
    expect(rows.map((r) => r.teamId)).toEqual(["A", "B"]);
    expect(rows.map((r) => r.rank)).toEqual([1, 2]);
  });

  it("すべて同じなら同順位", () => {
    const rows = computeStandings(["A", "B", "C"], [m("A", "B", 20, 20)]);
    expect(rows.find((r) => r.teamId === "A")!.rank).toBe(1);
    expect(rows.find((r) => r.teamId === "B")!.rank).toBe(1);
    // C は試合なしで勝ち点0 → 3位
    expect(rows.find((r) => r.teamId === "C")!.rank).toBe(3);
  });

  it("部に属さないチームの試合は無視する", () => {
    const rows = computeStandings(["A", "B"], [m("A", "X", 30, 0)]);
    expect(rows.find((r) => r.teamId === "A")!.played).toBe(0);
  });
});

describe("オープン参加", () => {
  it("オープン参加のチームとの試合は、ほかのチームの成績に含めず、順位もつけない", () => {
    const rows = computeStandings(["A", "B", "O"], [m("A", "B", 20, 25), m("A", "O", 40, 10), m("O", "B", 30, 20)], new Set(["O"]));
    expect(rows.map((r) => [r.teamId, r.rank, r.played, r.points])).toEqual([
      ["B", 1, 1, 2],
      ["A", 2, 1, 0],
      ["O", 0, 2, 2],
    ]);
  });
});

describe("総当たりの組み合わせ", () => {
  it("4チームなら3節・6試合で、どの組も1回ずつ", () => {
    const r = roundRobin(["A", "B", "C", "D"]);
    expect(r.length).toBe(3);
    const pairs = r.flat().map(([h, a]) => [h, a].sort().join("-"));
    expect(pairs.length).toBe(6);
    expect(new Set(pairs).size).toBe(6);
    // 各節で同じチームは1試合だけ
    for (const round of r) expect(new Set(round.flat()).size).toBe(round.length * 2);
  });

  it("5チーム（奇数）なら5節・10試合で、各節1チーム休み", () => {
    const r = roundRobin(["A", "B", "C", "D", "E"]);
    expect(r.length).toBe(5);
    expect(r.flat().length).toBe(10);
    for (const round of r) expect(round.length).toBe(2);
  });

  it("2回戦総当たりはホームとアウェイが入れ替わる", () => {
    const r = roundRobin(["A", "B", "C", "D"], 2);
    expect(r.length).toBe(6);
    const keys = r.flat().map(([h, a]) => `${h}>${a}`);
    expect(new Set(keys).size).toBe(12);
  });
});

describe("日程の貼り付け", () => {
  const teams: Record<string, string> = { 東北学院大学: "T1", 仙台大学: "T2" };
  it("タブ区切りを読み取る", () => {
    const rows = parseSchedule("2027/5/12\t10:00\tカメイアリーナ仙台\t東北学院大学\t仙台大学\t1\t3\n\n", (n) => teams[n] ?? null);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ startsAt: "2027-05-12T10:00:00+09:00", venue: "カメイアリーナ仙台", homeTeamId: "T1", awayTeamId: "T2", round: 1, matchNo: "3", errors: [] });
  });
  it("見つからないチームや日付の誤りを知らせる", () => {
    const rows = parseSchedule("5月12日(水)\t25:00\t会場\t東北学院大学\t不明大学", (n) => teams[n] ?? null);
    expect(rows[0].errors.length).toBe(2);
  });
  it("日付の書き方いろいろ", () => {
    expect(toIso("2027-5-3", "9:30")).toBe("2027-05-03T09:30:00+09:00");
    expect(toIso("5/12", "13:00")).toBe("2027-05-12T13:00:00+09:00");
    expect(toIso("5月12日(水)", "13：00")).toBe("2027-05-12T13:00:00+09:00");
    expect(toIso("あした", "13:00")).toBeNull();
  });
});
