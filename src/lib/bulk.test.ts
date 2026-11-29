import { describe, expect, it } from "vitest";
import { parseMembers, parseUniversities } from "./bulk";
import type { Division, Region } from "./types";

const divisions: Division[] = [
  { id: "m1", gender: "men", name: "男子1部", sortOrder: 1, entryFee: null },
  { id: "m2", gender: "men", name: "男子2部", sortOrder: 2, entryFee: null },
  { id: "wa", gender: "women", name: "女子A", sortOrder: 3, entryFee: null },
];
const one: Region[] = [{ id: "r", code: "tohoku", name: "東北", sortOrder: 1, bankAccount: { bank: "", branch: "", type: "普通", number: "", holder: "" } }];

describe("参加大学のまとめ登録", () => {
  it("リーグ：部の名前・オープン参加・男女両方・見出しの行", () => {
    const text = "大学名\tふりがな\t男子\t女子\n東北福祉大学\tとうほくふくしだいがく\t男子1部\t女子A\n盛岡大学\tモリオカダイガク\t男子2部（オープン）\t\n";
    const rows = parseUniversities(text, { isLeague: true, divisions, regions: one, registered: [] });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ name: "東北福祉大学", kana: "トウホクフクシダイガク", participation: "both", menDivisionId: "m1", womenDivisionId: "wa", errors: [] });
    expect(rows[1]).toMatchObject({ participation: "men", menDivisionId: "m2", menOpen: true, errors: [] });
  });
  it("見つからない部・どちらにも参加しない・登録済み", () => {
    const rows = parseUniversities("A大学\t\t男子3部\t\nB大学\t\t\t\n仙台大学\t\t男子1部\t", { isLeague: true, divisions, regions: one, registered: ["仙台大学"] });
    expect(rows[0].errors[0]).toContain("男子3部");
    expect(rows[1].errors[0]).toContain("どちらにも");
    expect(rows[2].exists).toBe(true);
  });
  it("全日本：○と地区", () => {
    const regions: Region[] = [one[0], { ...one[0], id: "k", name: "関東" }];
    const rows = parseUniversities("X大学\tエックス\t○\t\t関東地区", { isLeague: false, divisions: [], regions, registered: [] });
    expect(rows[0]).toMatchObject({ participation: "men", regionId: "k", errors: [] });
  });
});

describe("担当者のまとめ登録", () => {
  const universities = [{ id: "u1", name: "仙台大学" }, { id: "u2", name: "東北福祉大学" }];
  it("Googleフォームの回答（列の順番はばらばら）", () => {
    const text = [
      "タイムスタンプ\t大学名\t氏名\tメールアドレス",
      "2027/01/10 10:00:00\t仙台大学\t仙台 太郎（主務）\tTaro@Example.com",
      "2027/01/10 11:00:00\tkiroku@example.com\t記録員\t学連 記録",
      "2027/01/10 12:00:00\t東北福祉大学 男子\t福祉 花子\thanako@example.com",
    ].join("\n");
    const rows = parseMembers(text, { universities, existing: [] });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ email: "taro@example.com", role: "team", universityId: "u1", displayName: "仙台 太郎（主務）", errors: [] });
    expect(rows[1]).toMatchObject({ email: "kiroku@example.com", role: "scorer", universityId: null, displayName: "学連 記録", errors: [] });
    expect(rows[2]).toMatchObject({ universityId: "u2", displayName: "福祉 花子", errors: [] });
  });
  it("大学が見つからない・メールの形・2回目・登録済み", () => {
    const rows = parseMembers("不明大学\ta@example.com\nx\t仙台大学\tbad@\n仙台大学\tc@example.com\n仙台大学\tc@example.com", {
      universities,
      existing: [{ email: "c@example.com", role: "team", universityId: "u1" }],
    });
    expect(rows[0].errors[0]).toContain("大学が見つかりません");
    expect(rows[1].errors[0]).toContain("形が正しくありません");
    expect(rows[2].exists).toBe(true);
    expect(rows[3].errors).toContain("同じ人が2回出てきます");
  });
});
