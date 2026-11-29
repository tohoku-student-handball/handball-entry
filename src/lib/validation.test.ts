import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS as S } from "./settings";
import { emptyMember, type Member, type Team } from "./types";
import { ageOn, entryLimitErrors, paymentDiff, transferName, feeSummary, isEditable, sponsorFee, validateAssets, validateMember, validateSubmission, validateTeam, validateUniforms } from "./validation";
import type { Features, Uniform } from "./types";
import { ALL_FEATURES } from "./types";

let seq = 0;
function player(over: Partial<Member> = {}): Member {
  seq++;
  return {
    ...emptyMember("t1", "player"),
    id: `p${seq}`,
    name: "山田 太郎",
    kana: "やまだ たろう",
    birthDate: "2005-04-01",
    number: seq,
    grade: 3,
    faculty: "教育学部",
    position: "CB",
    highSchool: "仙台高校",
    heightCm: 180,
    weightKg: 75,
    handedness: "右",
    photoConsent: true,
    photoKey: "k",
    ...over,
  };
}
function staff(over: Partial<Member> = {}): Member {
  seq++;
  return {
    ...emptyMember("t1", "staff"),
    id: `s${seq}`,
    personId: `ps${seq}`,
    name: "佐藤 花子",
    kana: "さとう はなこ",
    birthDate: "1980-01-01",
    title: "監督",
    photoConsent: true,
    photoKey: "k",
    ...over,
  };
}
function team(over: Partial<Team> = {}): Team {
  return {
    id: "t1",
    tournamentId: "tr1",
    universityId: "u1",
    gender: "men",
    regionId: "tohoku",
    divisionId: null,
    status: "in_progress",
    displayName: "サンプル大学",
    contactName: "主務",
    contactPhone: "000",
    contactEmail: "a@example.com",
    jhaNumber: "1",
    escort: { name: "佐藤 花子", title: "教授", qualified: true, staffMemberId: null },
    comment: "",
    registrationConfirmed: false,
    paperStatus: "not_sent",
    unlockedUntil: null,
    submittedAt: null,
    updatedAt: "",
    ...over,
  };
}
const errors = (xs: { level: string; message: string }[]) => xs.filter((x) => x.level === "error").map((x) => x.message);

describe("ageOn", () => {
  it("誕生日の前日はまだ年を取らない", () => {
    expect(ageOn("2009-11-07", "2027-11-06")).toBe(17);
    expect(ageOn("2009-11-06", "2027-11-06")).toBe(18);
  });
});

describe("validateMember", () => {
  it("正しく入力された選手はエラーなし", () => {
    expect(errors(validateMember(player(), S))).toEqual([]);
  });
  it("背番号の範囲外", () => {
    expect(errors(validateMember(player({ number: 0 }), S)).join()).toContain("背番号は1〜99");
    expect(errors(validateMember(player({ number: 100 }), S)).join()).toContain("背番号は1〜99");
  });
  it("短期留学生はエントリー不可", () => {
    expect(errors(validateMember(player({ foreignStatus: "short_term" }), S)).join()).toContain("短期留学生");
  });
  it("氏名のみ掲載の部員は氏名とふりがなだけでよい", () => {
    const m = { ...emptyMember("t1", "player"), id: "x", name: "鈴木 一郎", kana: "すずき いちろう", isEntry: false };
    expect(errors(validateMember(m, S))).toEqual([]);
  });
  it("ふりがなはひらがなのみ", () => {
    expect(errors(validateMember(player({ kana: "ヤマダ" }), S)).join()).toContain("ひらがな");
  });
  it("未成年はドーピング同意書の確認が必要", () => {
    const minor = player({ birthDate: "2010-01-01" });
    expect(errors(validateMember(minor, S)).join()).toContain("ドーピング");
    expect(errors(validateMember({ ...minor, dopingConsentChecked: true }, S))).toEqual([]);
  });
  it("掲載同意ありで写真なしはエラー、同意なしは注意のみ", () => {
    expect(errors(validateMember(player({ photoKey: null }), S)).join()).toContain("顔写真");
    expect(errors(validateMember(player({ photoKey: null, photoConsent: false }), S))).toEqual([]);
  });
});

describe("validateTeam", () => {
  const base = () => [staff(), ...Array.from({ length: 10 }, () => player())];

  it("問題のないチーム", () => {
    const ms = base();
    expect(errors(validateTeam(team({ escort: { name: "佐藤", title: "教授", qualified: true, staffMemberId: ms[0].personId } }), ms, S))).toEqual([]);
  });
  it("背番号の重複を検出する", () => {
    const ms = [staff(), player({ number: 7 }), player({ number: 7 })];
    expect(errors(validateTeam(team(), ms, S)).filter((m) => m.includes("背番号7が重複")).length).toBe(2);
  });
  it("エントリー26名はエラー", () => {
    const ms = [staff(), ...Array.from({ length: 26 }, (_, i) => player({ number: i + 1 }))];
    expect(errors(validateTeam(team(), ms, S)).join()).toContain("25名以内");
  });
  it("留学生4名はエラー、ベンチの留学生3名もエラー", () => {
    const ms = [staff(), ...Array.from({ length: 4 }, () => player({ foreignStatus: "foreign", bench: true }))];
    const e = errors(validateTeam(team(), ms, S)).join();
    expect(e).toContain("留学生のエントリーは3名まで");
    expect(e).toContain("ゲームエントリー（ベンチ登録）は2名まで");
  });
  it("ベンチの上限（選手16・役員5）", () => {
    const ms = [
      ...Array.from({ length: 6 }, () => staff({ bench: true })),
      ...Array.from({ length: 17 }, () => player({ bench: true })),
    ];
    const e = errors(validateTeam(team(), ms, S)).join();
    expect(e).toContain("選手は16名まで");
    expect(e).toContain("役員は5名まで");
  });
  it("役員7名はエラー", () => {
    const ms = [...Array.from({ length: 7 }, () => staff()), player()];
    expect(errors(validateTeam(team(), ms, S)).join()).toContain("6名以内");
  });
  it("引率責任者が役員名簿にいなければ注意を表示", () => {
    const issues = validateTeam(team(), base(), S);
    expect(issues.some((i) => i.level === "warning" && i.message.includes("ベンチに入れません"))).toBe(true);
  });
});

describe("feeSummary", () => {
  it("選手全員＋学生役員＋任意加入の役員を数える（氏名のみの部員は含めない）", () => {
    const ms = [
      player(),
      player(),
      { ...player(), isEntry: false },
      staff({ isStudent: true }),
      staff({ insuranceOptIn: true }),
      staff(),
    ];
    const f = feeSummary(ms, S);
    expect(f.insured).toBe(4);
    expect(f.total).toBe(75000 + 4 * 500);
  });
});

describe("validateUniforms", () => {
  const u = (use: "CP" | "GK", tone: "dark" | "light", color = "赤"): Uniform => ({ id: use + tone, teamId: "t1", use, tone, color, sponsor: false });
  it("CP・GKそれぞれ濃淡がそろえばOK", () => {
    expect(errors(validateUniforms([u("CP", "dark"), u("CP", "light"), u("GK", "dark"), u("GK", "light")]))).toEqual([]);
  });
  it("GKの淡色がなければエラー", () => {
    expect(errors(validateUniforms([u("CP", "dark"), u("CP", "light"), u("GK", "dark")])).join()).toContain("GK（ゴールキーパー）用の淡い色");
  });
  it("色の名前が空ならエラー", () => {
    expect(errors(validateUniforms([u("CP", "dark", ""), u("CP", "light"), u("GK", "dark"), u("GK", "light")])).join()).toContain("色の名前");
  });
});

describe("validateAssets", () => {
  it("集合写真とロゴの両方が必要", () => {
    expect(errors(validateAssets([])).length).toBe(2);
    expect(errors(validateAssets([{ id: "a", teamId: "t1", kind: "logo", path: "p", width: 1, height: 1 }])).join()).toContain("集合写真");
  });
});

describe("isEditable", () => {
  const before = new Date("2027-09-30T12:00:00+09:00");
  const after = new Date("2027-10-02T12:00:00+09:00");
  it("締切前で入力中なら変更できる", () => expect(isEditable(team(), S, before)).toBe(true));
  it("締切当日23:59までは変更できる", () => expect(isEditable(team(), S, new Date("2027-10-01T23:59:00+09:00"))).toBe(true));
  it("締切後は変更できない", () => expect(isEditable(team(), S, after)).toBe(false));
  it("提出済みは締切前でも変更できない", () => expect(isEditable(team({ status: "submitted" }), S, before)).toBe(false));
  it("差し戻し中は変更できる", () => expect(isEditable(team({ status: "returned" }), S, before)).toBe(true));
  it("締切後でも事務局がロック解除中なら変更できる", () =>
    expect(isEditable(team({ unlockedUntil: "2027-10-05T00:00:00+09:00" }), S, after)).toBe(true));
});

describe("リーグ戦（パンフレット・引率責任者なし）", () => {
  const LEAGUE: Features = { ...ALL_FEATURES, pamphlet: false, insurance: false, travel: false, escort: false, paper: false, matches: true };
  it("学部・出身高校・身長体重・写真がなくてもエラーにならない", () => {
    const m = player({ number: 5, faculty: "", highSchool: "", heightCm: null, weightKg: null, handedness: "", photoKey: null, photoConsent: false });
    expect(errors(validateMember(m, S, LEAGUE))).toEqual([]);
    expect(errors(validateMember(m, S)).length).toBeGreaterThan(0);
  });
  it("学年・ポジション・背番号は必要", () => {
    const e = errors(validateMember(player({ grade: null, position: "", number: null }), S, LEAGUE)).join();
    expect(e).toContain("学年");
    expect(e).toContain("ポジション");
    expect(e).toContain("背番号");
  });
  it("引率責任者がなくてもエラーにならない", () => {
    const ms = [staff(), player()];
    const t = team({ escort: { name: "", title: "", qualified: false, staffMemberId: null } });
    expect(errors(validateTeam(t, ms, S, LEAGUE)).filter((m) => m.includes("引率"))).toEqual([]);
    expect(errors(validateTeam(t, ms, S)).filter((m) => m.includes("引率")).length).toBe(1);
  });
});

describe("東北学生リーグの要項に合わせた設定", () => {
  const LS = { ...S, limits: { ...S.limits, staffMax: 5, playerEntryMax: 0, foreignEntryMax: 0, foreignGameEntryMax: 0 }, fees: { ...S.fees, sponsorUniform: 30000, sponsorMode: "per_tournament" as const } };
  const LEAGUE: Features = { ...ALL_FEATURES, pamphlet: false, insurance: false, travel: false, matches: true, consentForm: true, coachLicense: true };
  it("選手の上限0は制限なし：40名でもエラーにならない", () => {
    const ms = [staff(), ...Array.from({ length: 40 }, (_, i) => player({ number: (i % 99) + 1 }))];
    expect(entryLimitErrors(ms, LS)).toEqual([]);
    expect(errors(validateTeam(team(), ms, LS, LEAGUE)).filter((m) => m.includes("名以内"))).toEqual([]);
  });
  it("役員は5名まで：6名で保存できない", () => {
    const ms = [...Array.from({ length: 6 }, () => staff()), player()];
    expect(entryLimitErrors(ms, LS).join()).toContain("役員は5名まで");
  });
  it("全日本はエントリー25名まで：26名で保存できない", () => {
    const ms = [staff(), ...Array.from({ length: 26 }, (_, i) => player({ number: i + 1 }))];
    expect(entryLimitErrors(ms, S).join()).toContain("25名まで");
  });
  it("協賛企業名入り：リーグは1着種でも4着種でも30,000円、全日本は1着種ごと", () => {
    const u = (n: number): Uniform[] => Array.from({ length: n }, (_, i) => ({ id: "u" + i, teamId: "t1", use: "CP", tone: "dark", color: "赤", sponsor: true }));
    expect(sponsorFee(u(1), LS).amount).toBe(30000);
    expect(sponsorFee(u(4), LS).amount).toBe(30000);
    expect(sponsorFee([], LS).amount).toBe(0);
    expect(sponsorFee(u(2), S).amount).toBe(20000);
  });
  it("大会参加承諾書がないと提出できない", () => {
    const ms = [staff(), player()];
    expect(errors(validateSubmission(team(), ms, [], [], LS, LEAGUE)).join()).toContain("大会参加承諾書");
  });
});

describe("振込名義と差額", () => {
  it("男女とも参加なら末尾にダンシ・ジョシ、片方なら大学名のみ", () => {
    expect(transferName("トウホク ガクイン ダイガク", "men", true)).toBe("トウホクガクインダイガクダンシ");
    expect(transferName("とうほくがくいんだいがく", "women", true)).toBe("トウホクガクインダイガクジョシ");
    expect(transferName("トウホクガクインダイガク", "men", false)).toBe("トウホクガクインダイガク");
  });
  it("差額：不足はマイナス、過払いはプラス、未報告はnull", () => {
    expect(paymentDiff(77500, 77000)).toBe(-500);
    expect(paymentDiff(25000, 26000)).toBe(1000);
    expect(paymentDiff(25000, null)).toBeNull();
  });
});

import { lineupErrors } from "./validation";
import { DEFAULT_SETTINGS as DS } from "./settings";
describe("試合ごとのメンバー", () => {
  const mk = (id: string, kind: "player" | "staff", extra: Record<string, unknown> = {}) =>
    ({ id, kind, isEntry: true, foreignStatus: "none", ...extra }) as unknown as import("./types").Member;
  const members = [mk("s1", "staff"), ...Array.from({ length: 18 }, (_, i) => mk(`p${i}`, "player"))];
  it("選手と主将がいれば問題なし", () => {
    expect(lineupErrors(members, ["s1", "p0", "p1"], "p0", DS)).toEqual([]);
  });
  it("主将が選ばれていない・役員を主将にした", () => {
    expect(lineupErrors(members, ["p0"], null, DS)).toHaveLength(1);
    expect(lineupErrors(members, ["s1", "p0"], "s1", DS)).toHaveLength(1);
  });
  it("選手の上限（16名）", () => {
    const ids = members.filter((m) => m.kind === "player").map((m) => m.id).slice(0, 17);
    expect(lineupErrors(members, ids, "p0", DS)[0]).toContain("16名まで");
  });
  it("上限0は制限なし", () => {
    const ids = members.filter((m) => m.kind === "player").map((m) => m.id);
    expect(lineupErrors(members, ids, "p0", { ...DS, limits: { ...DS.limits, benchPlayerMax: 0 } })).toEqual([]);
  });
});
