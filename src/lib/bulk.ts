// Excel・Googleスプレッドシートから貼り付けた一覧を読み取る（大学・担当者のまとめ登録）。
// 画面にはそのまま出さず、1行ずつ「登録できる／できない（理由）」を確認してから登録します。
import type { Division, Participation, Region, Role } from "./types";

/** 貼り付けた文字を行・列に分ける（タブ区切り。なければカンマ区切り） */
export function splitRows(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => (line.includes("\t") ? line.split("\t") : line.split(",")).map((c) => c.trim().replace(/^"(.*)"$/, "$1").trim()))
    .filter((cols) => cols.some((c) => c !== ""));
}

const norm = (s: string) => s.replace(/[\s　]/g, "");
const toKatakana = (s: string) => s.replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));

// ---------------------------------------------------------------------
// 参加大学
// ---------------------------------------------------------------------
export interface UniversityRowInput {
  line: number;
  name: string;
  kana: string;
  regionId: string | null;
  participation: Participation | null;
  menDivisionId: string | null;
  womenDivisionId: string | null;
  menOpen: boolean;
  womenOpen: boolean;
  /** すでにこの大会に登録済み */
  exists: boolean;
  errors: string[];
}

/**
 * 1行＝1大学：大学名 / ふりがな / 男子 / 女子 / 地区（全日本のみ）
 * - リーグ：男子・女子の欄に部の名前（例：男子1部）。空欄はその区分に参加しない。「オープン」と書くとオープン参加。
 * - 全日本：男子・女子の欄に「○」。地区の欄に地区名（例：東北）。
 */
export function parseUniversities(
  text: string,
  ctx: { isLeague: boolean; divisions: Division[]; regions: Region[]; registered: string[] },
): UniversityRowInput[] {
  const out: UniversityRowInput[] = [];
  splitRows(text).forEach((cols, i) => {
    const [name = "", kana = "", menCell = "", womenCell = "", regionCell = ""] = cols;
    // 見出しの行は飛ばす
    if (i === 0 && /大学名|学校名/.test(name)) return;
    const errors: string[] = [];
    if (!name) errors.push("大学名が空欄です");
    const pick = (cell: string, gender: "men" | "women") => {
      const open = /オープン/.test(cell);
      const label = norm(cell.replace(/[（(]?オープン(参加)?[）)]?/g, ""));
      if (!label && !open) return { on: false, division: null as string | null, open: false };
      if (!ctx.isLeague) return { on: true, division: null, open: false };
      const d = ctx.divisions.find((x) => x.gender === gender && norm(x.name) === label);
      if (!d) errors.push(`${gender === "men" ? "男子" : "女子"}の部「${cell}」が見つかりません（${ctx.divisions.filter((x) => x.gender === gender).map((x) => x.name).join("・") || "部がありません"}）`);
      return { on: true, division: d?.id ?? null, open };
    };
    const men = pick(menCell, "men");
    const women = pick(womenCell, "women");
    if (!men.on && !women.on) errors.push("男子・女子のどちらにも参加しない行です");
    let regionId: string | null = ctx.regions.length === 1 ? ctx.regions[0].id : null;
    if (ctx.regions.length > 1) {
      const r = ctx.regions.find((x) => norm(regionCell).replace(/地区$/, "") === x.name);
      if (!r) errors.push(`地区「${regionCell || "（空欄）"}」が見つかりません`);
      regionId = r?.id ?? null;
    }
    out.push({
      line: i + 1,
      name: norm(name),
      kana: toKatakana(norm(kana)),
      regionId,
      participation: men.on && women.on ? "both" : men.on ? "men" : women.on ? "women" : null,
      menDivisionId: men.division,
      womenDivisionId: women.division,
      menOpen: men.open,
      womenOpen: women.open,
      exists: ctx.registered.some((r) => norm(r) === norm(name)),
      errors,
    });
  });
  return out;
}

// ---------------------------------------------------------------------
// 担当者
// ---------------------------------------------------------------------
export interface MemberRowInput {
  line: number;
  email: string;
  displayName: string;
  role: Role;
  universityId: string | null;
  universityName: string;
  /** すでに同じ人・同じ役割で登録済み */
  exists: boolean;
  errors: string[];
}

const ROLE_WORDS: [RegExp, Role][] = [
  [/記録員|記録/, "scorer"],
  [/事務局|主催者/, "office"],
  [/地区学連/, "region"],
];

/**
 * 1行＝1人。列の順番は問いません（Googleフォームの回答をそのまま貼れるように）。
 * - 「@」を含む欄 → メールアドレス
 * - 登録済みの大学名と同じ欄 → 担当する大学（チーム担当者）
 * - 「記録員」「事務局」と書いた欄 → その役割（大学は不要）
 * - 残りの最初の欄 → 氏名・肩書き（日時の欄は使わない）
 */
export function parseMembers(
  text: string,
  ctx: { universities: { id: string; name: string }[]; existing: { email: string; role: Role; universityId: string | null }[] },
): MemberRowInput[] {
  const out: MemberRowInput[] = [];
  const seen = new Set<string>();
  splitRows(text).forEach((cols, i) => {
    const email = (cols.find((c) => /@/.test(c)) ?? "").toLowerCase().replace(/\s/g, "");
    // 見出しの行（メールアドレスの欄がない）は飛ばす
    if (!email && cols.some((c) => /メール|mail/i.test(c))) return;
    const errors: string[] = [];
    if (!email) errors.push("メールアドレスがありません");
    else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.push(`メールアドレス「${email}」の形が正しくありません`);
    let role: Role = "team";
    let roleCell = "";
    for (const c of cols) {
      const hit = ROLE_WORDS.find(([re]) => re.test(c));
      if (hit && c.length <= 12) {
        role = hit[1];
        roleCell = c;
        break;
      }
    }
    const uniCell = cols.find((c) => ctx.universities.some((u) => norm(u.name) === norm(c)));
    let uni = uniCell ? ctx.universities.find((u) => norm(u.name) === norm(uniCell)) : undefined;
    if (!uni && role === "team") {
      // 「仙台大学 男子」のような書き方にも対応（大学名を含む欄が1つだけのとき）
      const partial = ctx.universities.filter((u) => cols.some((c) => norm(c).includes(norm(u.name))));
      const longest = partial.sort((a, b) => b.name.length - a.name.length)[0];
      if (longest) uni = longest;
    }
    if (role === "team" && !uni) errors.push("担当する大学が見つかりません（先に参加大学として登録してください）");
    const isDate = (c: string) => /^\d{4}[/-]\d{1,2}[/-]\d{1,2}/.test(c);
    const displayName =
      cols.find((c) => c && !/@/.test(c) && c !== uniCell && c !== roleCell && !isDate(c) && !(uni && norm(c).includes(norm(uni.name)))) ?? "";
    const key = `${email}|${role}|${role === "team" ? uni?.id : ""}`;
    if (email && seen.has(key)) errors.push("同じ人が2回出てきます");
    seen.add(key);
    const exists = ctx.existing.some((m) => m.email === email && m.role === role && (role !== "team" || m.universityId === (uni?.id ?? null)));
    out.push({ line: i + 1, email, displayName, role, universityId: role === "team" ? uni?.id ?? null : null, universityName: role === "team" ? uni?.name ?? "" : "", exists, errors });
  });
  return out;
}
