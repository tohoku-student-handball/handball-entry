import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildScoresheetCells, eventWarnings, excelTime, fillScoresheet, parseClock, scoreFromEvents, setCells, type ScoresheetData } from "./scoresheet";
import { EMPTY_RECORD_INFO, type MatchEvent } from "./types";

const ev = (p: Partial<MatchEvent>): MatchEvent => ({ id: Math.random().toString(), matchId: "m", teamId: "H", entryId: null, number: "", kind: "goal", period: 1, gameSeconds: 0, seq: 0, ...p });

export const SAMPLE: ScoresheetData = {
  tournamentName: "令和9年度 東北学生ハンドボール春季リーグ戦",
  gender: "men",
  match: { startsAt: "2027-05-12T10:00:00+09:00", venue: "カメイアリーナ仙台", round: 1, matchNo: "3", homeTeamId: "H", awayTeamId: "A" },
  homeName: "杜の都大学",
  awayName: "青葉山大学",
  info: { ...EMPTY_RECORD_INFO, referees: ["審判 一郎", "審判 二郎"], tds: ["TD 三郎", ""], throwOff: "A" },
  roster: [
    { teamId: "H", entryId: "h7", kind: "player", number: "7", name: "杜 七郎", captain: true, title: "" },
    { teamId: "H", entryId: "h1", kind: "player", number: "1", name: "杜 一郎", captain: false, title: "" },
    { teamId: "H", entryId: "hA", kind: "staff", number: "A", name: "杜 監督", captain: false, title: "監督" },
    { teamId: "A", entryId: "a9", kind: "player", number: "9", name: "青葉 九郎", captain: true, title: "" },
  ],
  events: [
    ev({ teamId: "A", entryId: "a9", number: "9", kind: "goal", period: 1, gameSeconds: 125, seq: 2 }),
    ev({ teamId: "H", entryId: "h7", number: "7", kind: "7m_goal", period: 1, gameSeconds: 671, seq: 3 }),
    ev({ teamId: "H", entryId: "hA", number: "A", kind: "warning", period: 1, gameSeconds: 60, seq: 1 }),
    ev({ teamId: "A", number: "", kind: "timeout", period: 2, gameSeconds: 2000, seq: 4 }),
    ev({ teamId: "H", number: "OG", kind: "goal", period: 2, gameSeconds: 3500, seq: 5 }),
  ],
};

describe("時間", () => {
  it("書き方いろいろ", () => {
    expect(parseClock("11:11")).toBe(671);
    expect(parseClock("1111")).toBe(671);
    expect(parseClock("5.03")).toBe(303);
    expect(parseClock("45")).toBe(2700);
    expect(parseClock("12:75")).toBeNull();
    expect(excelTime(671)).toBe("1111");
    expect(excelTime(65)).toBe("0105");
  });
});

describe("得点と注意", () => {
  it("記録から得点（7mTCは含めない）", () => {
    const s = scoreFromEvents([...SAMPLE.events, ev({ teamId: "A", kind: "7m_goal", period: 7 })], "H", "A");
    expect(s).toMatchObject({ homeFirst: 1, awayFirst: 1, homeScore: 2, awayScore: 1, awaySevenTc: 1 });
  });
  it("2回目の警告・3回目の退場・4回目のタイムアウト", () => {
    const evs = [ev({ entryId: "x", kind: "warning" }), ev({ entryId: "y", kind: "suspension" }), ev({ entryId: "y", kind: "suspension" })];
    expect(eventWarnings(evs, { entryId: "x", kind: "warning", teamId: "H", period: 1 })).toHaveLength(1);
    expect(eventWarnings(evs, { entryId: "y", kind: "suspension", teamId: "H", period: 1 })[0]).toContain("失格");
    const tos = [1, 1, 2].map((p) => ev({ kind: "timeout", period: p }));
    expect(eventWarnings(tos, { entryId: null, kind: "timeout", teamId: "H", period: 2 })[0]).toContain("4回目");
  });
});

describe("公式記録Excelの内容", () => {
  const cells = buildScoresheetCells(SAMPLE);
  it("試合情報", () => {
    // 2027/5/12 の Excel の日付（シリアル値）
    expect(cells.info.A2).toBe(46519);
    expect(cells.info).toMatchObject({ E1: "カメイアリーナ仙台", E3: "男子", E4: null, F4: "リーグ", B5: "3", B43: "杜の都大学", C43: "杜の都", B44: "青葉山大学", E8: "審判 一郎", B13: "Ａチーム", I4: "○" });
  });
  it("名簿：ホームの選手を背番号順、主将に c、役員は101〜", () => {
    expect([cells.info.M43, cells.info.O43, cells.info.N43]).toEqual(["杜 一郎", 1, null]);
    expect([cells.info.M44, cells.info.O44, cells.info.N44]).toEqual(["杜 七郎", 7, "c"]);
    expect([cells.info.K45, cells.info.M45]).toEqual(["青葉山大学", "青葉 九郎"]);
    expect(cells.info.M46).toBeNull();
    expect([cells.info.V43, cells.info.W43, cells.info.X43]).toEqual(["杜 監督", "c", 101]);
  });
  it("チームタイムアウトの時間（完成スコアシートの欄）", () => {
    // SAMPLE ではBチーム（青葉山）が後半 33:20 に1回
    expect([cells.input.L6, cells.input.M6, cells.input.O6, cells.input.N6]).toEqual(["33:20", null, null, null]);
    expect([cells.input.D6, cells.input.E6, cells.input.G6, cells.input.F6]).toEqual([null, null, null, null]);
    const three = buildScoresheetCells({
      ...SAMPLE,
      events: [
        ev({ teamId: "H", kind: "timeout", period: 1, gameSeconds: 600 }),
        ev({ teamId: "H", kind: "timeout", period: 2, gameSeconds: 2400 }),
        ev({ teamId: "H", kind: "timeout", period: 2, gameSeconds: 3300 }),
      ],
    });
    expect([three.input.D6, three.input.E6, three.input.G6, three.input.F6]).toEqual(["10:00", "40:00", "55:00", "後"]);
  });
  it("記録：前半・後半の区切りと時間順", () => {
    const row = (r: number) => ["B", "C", "D", "E"].map((c) => cells.input[`${c}${r}`]);
    expect(row(10)).toEqual(["period", null, null, "前 半"]);
    expect(row(11)).toEqual([{ f: "+C1" }, "A", "警告", "0100"]);
    expect(row(12)).toEqual([{ f: "+K1" }, 9, "得点", "0205"]);
    expect(row(13)).toEqual([{ f: "+C1" }, 7, "7m得点", "1111"]);
    expect(row(14)).toEqual(["period", null, null, "後 半"]);
    expect(row(15)).toEqual([{ f: "+K1" }, null, "タイムアウト", "3320"]);
    expect(row(16)).toEqual([{ f: "+C1" }, "OG", "得点", "5820"]);
    expect(row(17)).toEqual([null, null, null, null]);
  });
});

describe("Excelファイルの書き換え", () => {
  it("セルの書式を残して値を置き換え、ない行は追加する", () => {
    const xml = `<sheetData><row r="2"><c r="A2" s="5" t="s"><v>1</v></c><c r="C2" s="7"/></row><row r="9"><c r="A9"/></row></sheetData>`;
    const out = setCells(xml, { B2: "あ<", C2: 3, A2: null, A5: { f: "+C1" } });
    expect(out).toBe(
      `<sheetData><row r="2"><c r="A2" s="5"/><c r="B2" t="inlineStr"><is><t xml:space="preserve">あ&lt;</t></is></c><c r="C2" s="7"><v>3</v></c></row><row r="5"><c r="A5" t="str"><f>+C1</f></c></row><row r="9"><c r="A9"/></row></sheetData>`,
    );
  });
  it("本物のテンプレートに書き込める", () => {
    const tpl = new Uint8Array(readFileSync("public/templates/jha-running-score-men.xlsx"));
    const out = fillScoresheet(tpl, buildScoresheetCells(SAMPLE));
    const files = unzipSync(out);
    expect(files["xl/calcChain.xml"]).toBeUndefined();
    expect(strFromU8(files["xl/workbook.xml"])).toContain('fullCalcOnLoad="1"');
    const info = strFromU8(files["xl/worksheets/sheet1.xml"]);
    expect(info).toContain("<t xml:space=\"preserve\">杜 七郎</t>");
    expect(info).not.toContain('<c r="M47" t="s">');
    const input = strFromU8(files["xl/worksheets/sheet2.xml"]);
    expect(input).toMatch(/<c r="E13" s="39" t="inlineStr"><is><t xml:space="preserve">1111<\/t>/);
  });
});
