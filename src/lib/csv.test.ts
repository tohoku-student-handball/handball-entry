import { describe, expect, it } from "vitest";
import { csvCell } from "./csv";

describe("CSVの欄", () => {
  it("計算式として実行されないよう ' を付ける", () => {
    expect(csvCell("=HYPERLINK(\"http://x\",\"a\")")).toBe(`"'=HYPERLINK(""http://x"",""a"")"`);
    expect(csvCell("+81-90")).toBe("'+81-90");
    expect(csvCell("@sum")).toBe("'@sum");
  });
  it("数値のマイナスや普通の文字はそのまま", () => {
    expect(csvCell(-3)).toBe("-3");
    expect(csvCell("東北 太郎")).toBe("東北 太郎");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell(null)).toBe("");
  });
});
