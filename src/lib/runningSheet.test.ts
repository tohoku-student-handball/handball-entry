import { describe, expect, it } from "vitest";
import { imagesToPdf } from "./pdf";
import { runningRows, runningSheetPages } from "./runningSheet";
import { SAMPLE } from "./scoresheet.test";
import type { MatchEvent } from "./types";

describe("ランニングスコアの行", () => {
  it("前半・後半の区切りと、得点した側の通算得点・結果の記号", () => {
    const rows = runningRows(SAMPLE);
    expect(rows[0]).toEqual({ period: 1 });
    expect(rows[1]).toMatchObject({ side: "A", number: "A", mark: "W", score: undefined, time: "0100" });
    expect(rows[2]).toMatchObject({ side: "B", number: "9", mark: "", score: 1, time: "0205" });
    expect(rows[3]).toMatchObject({ side: "A", number: "7", mark: "○", score: 1, time: "1111" });
    expect(rows[4]).toEqual({ period: 2 });
    expect(rows[5]).toMatchObject({ side: "B", number: "", mark: "T" });
    expect(rows[6]).toMatchObject({ side: "A", number: "OG", score: 2 });
  });
  it("用紙（SVG）にチーム名・選手名・会場が入る", () => {
    const [svg] = runningSheetPages(SAMPLE);
    for (const s of ["杜の都大学", "青葉山大学", "杜 七郎（c）", "カメイアリーナ仙台", "2027　年", "審判 一郎", "ラ ン ニ ン グ ス コ ア"]) expect(svg).toContain(s);
  });
  it("記録が多いときは2枚目に続く", () => {
    const many: MatchEvent[] = Array.from({ length: 120 }, (_, i) => ({
      id: String(i), matchId: "m", teamId: i % 2 ? "H" : "A", entryId: null, number: "OG", kind: "goal", period: i < 60 ? 1 : 2, gameSeconds: i * 29, seq: i,
    }));
    expect(runningSheetPages({ ...SAMPLE, events: many })).toHaveLength(2);
  });
});

describe("PDF", () => {
  it("画像を貼ったA4のPDFの形になっている", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = imagesToPdf([{ jpeg, width: 10, height: 14 }, { jpeg, width: 10, height: 14 }], "テスト");
    const text = new TextDecoder("latin1").decode(pdf);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("/Count 2");
    expect(text).toContain("/MediaBox [0 0 595.28 841.89]");
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    // xref の位置が正しいこと
    const start = Number(text.match(/startxref\n(\d+)/)![1]);
    expect(text.slice(start, start + 4)).toBe("xref");
    const offsets = [...text.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(text.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
});
