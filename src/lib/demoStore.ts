"use client";
// デモ版のデータ保存先。入力内容はブラウザの中だけ（データ＝localStorage、写真＝IndexedDB）に保存します。
// 本番（Supabase）と同じ動きになるよう、提出・承認・差し戻しのルールもここでまねています。
// サンプルとして「令和9年度 全日本学生選手権」と「令和9年度 春季東北学生リーグ」の2大会を用意しています。

import { DEFAULT_SETTINGS } from "./settings";
import { roundRobin } from "./standings";
import { BaseStore, emptySnapshot, lineupOpen, participationError, type DataStore, type MatchInput, type PublicLeague, type NewMembership, type PaymentReport, type Snapshot, type TournamentPatch, type UniversityEntry } from "./store";
import type {
  Participation,
  AssetKind,
  BankAccount,
  Payment,
  PaymentStatus,
  Division,
  Entry,
  Gender,
  Membership,
  Region,
  ReviewComment,
  Role,
  RosterPerson,
  Team,
  TeamAsset,
  TournamentInfo,
  TournamentSettings,
  TournamentUniversity,
  Uniform,
  University,
  Match,
  LineupEntry,
  LineupSubmission,
  MatchEvent,
  PlayerStat,
  RecordInfo,
  ScoresheetPerson,
  EventKind,
} from "./types";
import { EMPTY_BANK, EMPTY_RECORD_INFO, emptyPerson } from "./types";
import { scoreFromEvents, type ScoresheetData } from "./scoresheet";
import { lineupErrors } from "./validation";

const LS_KEY = "handball-entry-demo-v8";
const DB_NAME = "handball-entry-demo-photos";
const DEMO_EMAIL = "demo@example.com";

const now = () => new Date().toISOString();
const newId = () => crypto.randomUUID();

type T<X> = X & { tournamentId: string };
interface DemoDb {
  version: 3;
  currentTournamentId: string;
  tournaments: (TournamentInfo & { settings: TournamentSettings })[];
  regions: T<Region>[];
  divisions: T<Division>[];
  universities: University[];
  tus: T<TournamentUniversity>[];
  memberships: T<Membership>[];
  roster: RosterPerson[];
  teams: Team[];
  entries: Entry[];
  uniforms: Uniform[];
  assets: TeamAsset[];
  comments: ReviewComment[];
  payments: Payment[];
  matches: Match[];
  lineups: LineupEntry[];
  lineupSubmissions: LineupSubmission[];
  events: MatchEvent[];
}

// ---- 写真（IndexedDB） ----
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("この環境では写真を保存できません。"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("photos");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idb<X>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<X> {
  const db = await openDb();
  return new Promise<X>((resolve, reject) => {
    const tx = db.transaction("photos", mode);
    const req = fn(tx.objectStore("photos"));
    req.onsuccess = () => resolve(req.result as X);
    req.onerror = () => reject(req.error);
  });
}

// ---- サンプルデータ ----
const SURNAMES = ["佐藤", "鈴木", "高橋", "田中", "伊藤", "渡辺", "山本", "中村", "小林", "加藤", "吉田", "山田", "佐々木", "山口", "松本", "井上"];
const GIVEN = ["翔太", "大輝", "拓海", "蓮", "陽斗", "悠真", "健太", "颯", "湊", "大和", "陸", "海斗", "優斗", "蒼", "樹", "隼"];
const KANA_S = ["さとう", "すずき", "たかはし", "たなか", "いとう", "わたなべ", "やまもと", "なかむら", "こばやし", "かとう", "よしだ", "やまだ", "ささき", "やまぐち", "まつもと", "いのうえ"];
const KANA_G = ["しょうた", "だいき", "たくみ", "れん", "はると", "ゆうま", "けんた", "はやて", "みなと", "やまと", "りく", "かいと", "ゆうと", "あおい", "いつき", "しゅん"];
const POS = ["GK", "LW", "LB", "CB", "RB", "RW", "PV", "CB", "LB", "RB", "GK", "PV", "LW", "RW", "CB", "LB"];

function person(universityId: string, gender: Gender, kind: "player" | "staff", p: Partial<RosterPerson>): RosterPerson {
  return { ...emptyPerson(universityId, gender, 2027, kind), id: newId(), updatedAt: now(), ...p };
}

/** 入力がそろった架空の部員を作る */
function fullRoster(universityId: string, gender: Gender, n: number, seedNo: number): RosterPerson[] {
  const staff = person(universityId, gender, "staff", { name: "監督 一郎", kana: "かんとく いちろう", birthDate: "1978-05-01", defaultTitle: "監督", coachLicenseType: "コーチ3", coachLicenseNumber: "0012345" + seedNo });
  const players = Array.from({ length: n }, (_, i) => {
    const k = (i + seedNo) % 16;
    return person(universityId, gender, "player", {
      name: `${SURNAMES[k]} ${GIVEN[(k * 7 + seedNo) % 16]}`,
      kana: `${KANA_S[k]} ${KANA_G[(k * 7 + seedNo) % 16]}`,
      birthDate: `200${3 + (i % 4)}-0${1 + (i % 9)}-1${i % 9}`,
      grade: 1 + (i % 4),
      faculty: ["教育学部", "経済学部", "工学部", "文学部"][i % 4],
      position: POS[i % 16],
      highSchool: ["宮城県立青葉高校", "岩手県立北上高校", "秋田県立雄物高校", "福島県立会津高校"][i % 4],
      heightCm: 168 + ((i * 3) % 22),
      weightKg: 62 + ((i * 5) % 25),
      handedness: i % 5 === 0 ? "左" : "右",
    });
  });
  return [staff, ...players];
}

function entriesFor(teamId: string, people: RosterPerson[], benchMax = 16): Entry[] {
  let num = 0;
  return people.map((p) => ({
    id: newId(),
    teamId,
    personId: p.id,
    isEntry: true,
    number: p.kind === "player" ? ++num : null,
    bench: p.kind === "staff" || num <= benchMax,
    title: "",
    insuranceOptIn: false,
  }));
}

function fullUniforms(teamId: string): Uniform[] {
  return [
    { id: newId(), teamId, use: "CP", color: "紺", tone: "dark", sponsor: false },
    { id: newId(), teamId, use: "CP", color: "白", tone: "light", sponsor: false },
    { id: newId(), teamId, use: "GK", color: "黒", tone: "dark", sponsor: false },
    { id: newId(), teamId, use: "GK", color: "黄", tone: "light", sponsor: false },
  ];
}

function blankTeam(tournamentId: string, universityId: string, gender: Gender, regionId: string, name: string, divisionId: string | null = null): Team {
  return {
    id: newId(),
    tournamentId,
    universityId,
    gender,
    regionId,
    divisionId,
    status: "not_started",
    displayName: name,
    contactName: "",
    contactPhone: "",
    contactEmail: "",
    jhaNumber: "",
    escort: { name: "", title: "", qualified: false, staffMemberId: null },
    comment: "",
    registrationConfirmed: false,
    paperStatus: "not_sent",
    unlockedUntil: null,
    submittedAt: null,
    updatedAt: now(),
  };
}

function filled(team: Team, staffId: string, seedNo: number): Team {
  return {
    ...team,
    contactName: "主務 花子",
    contactPhone: "022-000-0000",
    contactEmail: "contact@example.com",
    jhaNumber: "0400" + seedNo,
    escort: { name: "監督 一郎", title: "准教授", qualified: true, staffMemberId: staffId },
  };
}

function seed(): DemoDb {
  const t = now();
  const NAT = "demo-national";
  const LG = "demo-league";
  const db: DemoDb = {
    version: 3,
    currentTournamentId: NAT,
    tournaments: [
      {
        id: NAT, name: "令和9年度 全日本学生ハンドボール選手権大会", shortName: "全日本学生選手権", kind: "national", academicYear: 2027,
        season: "", organizer: "全日本学生ハンドボール連盟", reviewFlow: "two_step",
        features: { pamphlet: true, insurance: true, travel: true, matches: false, escort: true, paper: true, consentForm: false, coachLicense: false },
        settings: DEFAULT_SETTINGS,
      },
      {
        id: LG, name: "令和9年度 東北学生ハンドボール春季リーグ戦", shortName: "春季リーグ", kind: "league", academicYear: 2027,
        season: "spring", organizer: "東北学生ハンドボール連盟", reviewFlow: "one_step",
        features: { pamphlet: false, insurance: false, travel: false, matches: true, escort: true, paper: true, consentForm: true, coachLicense: true },
        settings: {
          ...DEFAULT_SETTINGS,
          name: "令和9年度 東北学生ハンドボール春季リーグ戦",
          startDate: "2027-05-12",
          entryDeadline: "2027-04-13",
          entryDeadlineAt: "2027-04-13T23:59:59+09:00",
          limits: { ...DEFAULT_SETTINGS.limits, staffMax: 5, playerEntryMax: 0, foreignEntryMax: 0, foreignGameEntryMax: 0 },
          fees: { entry: 25000, insurancePerPerson: 0, sponsorUniform: 30000, sponsorMode: "per_tournament" },
          lateAddUntil: "2027-05-06T18:00:00+09:00",
          paymentDeadline: "2027-04-13T23:59:59+09:00",
          publicPage: true,
          agreementText:
            "リーグ戦への参加に当たり、大会要項「22. 同意事項」（健康管理・個人情報の使用・肖像権の使用・危機管理・責任の範囲・納入金の取り扱い・懲戒）に同意します。傷害保険には各チームの責任の下で必ず加入します。肖像権の使用に同意しない場合は、書面にて申し出ます。",
        },
      },
    ],
    regions: [
      ...[["hokkaido", "北海道"], ["tohoku", "東北"], ["kanto", "関東"], ["hokushinetsu", "北信越"], ["tokai", "東海"], ["kansai", "関西"], ["chushikoku", "中四国"], ["kyushu", "九州"]].map(
        ([code, name], i) => ({
          id: code, code, name, sortOrder: i + 1, tournamentId: NAT,
          bankAccount: code === "tohoku" ? { bank: "七十七銀行", branch: "本店営業部", type: "普通", number: "1234567", holder: "トウホクガクセイハンドボールレンメイ" } : EMPTY_BANK,
        }),
      ),
      {
        id: "lg-tohoku", code: "tohoku", name: "東北", sortOrder: 1, tournamentId: LG,
        bankAccount: { bank: "七十七銀行", branch: "本店営業部", type: "普通", number: "1234567", holder: "トウホクガクセイハンドボールレンメイ" },
      },
    ],
    divisions: [
      { id: "lg-m1", tournamentId: LG, gender: "men", name: "男子1部", sortOrder: 1, entryFee: null },
      { id: "lg-m2", tournamentId: LG, gender: "men", name: "男子2部", sortOrder: 2, entryFee: null },
      { id: "lg-w", tournamentId: LG, gender: "women", name: "女子A", sortOrder: 3, entryFee: null },
      { id: "lg-wb", tournamentId: LG, gender: "women", name: "女子B", sortOrder: 4, entryFee: null },
    ],
    universities: [
      { id: "u-sample", name: "サンプル大学", kana: "サンプルダイガク" },
      { id: "u-mori", name: "杜の都大学", kana: "モリノミヤコダイガク" },
      { id: "u-kita", name: "北上川大学", kana: "キタカミガワダイガク" },
      { id: "u-musa", name: "武蔵野テスト大学", kana: "ムサシノテストダイガク" },
      { id: "u-aoba", name: "青葉山大学", kana: "アオバヤマダイガク" },
      { id: "u-hiro", name: "広瀬川大学", kana: "ヒロセガワダイガク" },
    ],
    tus: [
      { tournamentId: NAT, universityId: "u-sample", regionId: "tohoku", men: true, women: true, menDivisionId: null, womenDivisionId: null },
      { tournamentId: NAT, universityId: "u-mori", regionId: "tohoku", men: true, women: false, menDivisionId: null, womenDivisionId: null },
      { tournamentId: NAT, universityId: "u-kita", regionId: "tohoku", men: false, women: true, menDivisionId: null, womenDivisionId: null },
      { tournamentId: NAT, universityId: "u-musa", regionId: "kanto", men: true, women: false, menDivisionId: null, womenDivisionId: null },
      { tournamentId: LG, universityId: "u-sample", regionId: "lg-tohoku", men: true, women: true, menDivisionId: "lg-m1", womenDivisionId: "lg-w" },
      { tournamentId: LG, universityId: "u-mori", regionId: "lg-tohoku", men: true, women: false, menDivisionId: "lg-m1", womenDivisionId: null },
      { tournamentId: LG, universityId: "u-kita", regionId: "lg-tohoku", men: true, women: true, menDivisionId: "lg-m2", womenDivisionId: "lg-wb" },
      { tournamentId: LG, universityId: "u-aoba", regionId: "lg-tohoku", men: true, women: false, menDivisionId: "lg-m1", womenDivisionId: null },
      { tournamentId: LG, universityId: "u-hiro", regionId: "lg-tohoku", men: true, women: false, menDivisionId: "lg-m1", womenDivisionId: null, menOpen: true },
    ],
    memberships: [],
    roster: [],
    teams: [],
    entries: [],
    uniforms: [],
    assets: [],
    comments: [],
    payments: [],
    matches: [],
    lineups: [],
    lineupSubmissions: [],
    events: [],
  };
  const mk = (tid: string, role: Role, universityId: string | null, regionId: string | null, email = DEMO_EMAIL, displayName = "デモ 利用者"): T<Membership> => ({
    id: newId(), tournamentId: tid, email, role, universityId, regionId, displayName, invitedAt: t,
  });
  db.memberships = [
    mk(NAT, "team", "u-sample", null), mk(NAT, "region", null, "tohoku"), mk(NAT, "office", null, null),
    mk(NAT, "team", "u-mori", null, "mori-handball@example.com", "杜の都大学 主務"),
    mk(NAT, "team", "u-kita", null, "kitakami@example.com", "北上川大学 顧問"),
    mk(NAT, "team", "u-musa", null, "musashino@example.com", "武蔵野テスト大学 主務"),
    mk(NAT, "region", null, "kanto", "kanto-gakuren@example.com", "関東学連 担当"),
    mk(LG, "team", "u-sample", null), mk(LG, "office", null, null), mk(LG, "scorer", null, null, DEMO_EMAIL, "デモ 利用者（記録員）"),
    mk(LG, "scorer", null, null, "kiroku@example.com", "東北学連 記録員"),
    mk(LG, "team", "u-mori", null, "mori-handball@example.com", "杜の都大学 主務"),
    mk(LG, "team", "u-kita", null, "kitakami@example.com", "北上川大学 顧問"),
  ];

  // サンプル大学（男子）の部員名簿：M1と同じ顔ぶれ
  const staffSample = person("u-sample", "men", "staff", { name: "宮城 正樹", kana: "みやぎ まさき", birthDate: "1975-04-10", defaultTitle: "部長" });
  const samplePlayers = [
    { name: "東北 一郎", kana: "とうほく いちろう", position: "GK", grade: 4, faculty: "教育学部", highSchool: "宮城県立青葉高校", heightCm: 185, weightKg: 82, handedness: "右", birthDate: "2005-06-12", photoConsent: true },
    { name: "仙台 健太", kana: "せんだい けんた", position: "CB", grade: 3, faculty: "経済学部", highSchool: "仙台市立杜の都高校", heightCm: 178, weightKg: 74, handedness: "右", birthDate: "2006-02-03", photoConsent: true },
    { name: "青葉 翔", kana: "あおば しょう", position: "LB", grade: 2, faculty: "スポーツ科学部", highSchool: "山形県立最上高校", heightCm: 188, weightKg: 85, handedness: "右", birthDate: "2007-09-20", photoConsent: true },
    { name: "広瀬 蓮", kana: "ひろせ れん", position: "RW", grade: 1, faculty: "工学部", highSchool: "福島県立阿武隈高校", heightCm: 172, weightKg: 66, handedness: "左", birthDate: "2009-12-24", photoConsent: true },
    { name: "名取 大地", kana: "なとり だいち", position: "PV", grade: 1 },
  ].map((p) => person("u-sample", "men", "player", p as Partial<RosterPerson>));
  const sampleRoster = [staffSample, ...samplePlayers];

  const sample = { ...blankTeam(NAT, "u-sample", "men", "tohoku", "サンプル大学"), status: "in_progress" as const };
  sample.escort = { name: "宮城 正樹", title: "教授（部長）", qualified: true, staffMemberId: staffSample.id };
  const numbers = [1, 7, 10, 11];
  const sampleEntries: Entry[] = [
    { id: newId(), teamId: sample.id, personId: staffSample.id, isEntry: true, number: null, bench: true, title: "", insuranceOptIn: false },
    ...samplePlayers.slice(0, 4).map((p, i) => ({ id: newId(), teamId: sample.id, personId: p.id, isEntry: true, number: numbers[i], bench: i < 3, title: "", insuranceOptIn: false })),
    { id: newId(), teamId: sample.id, personId: samplePlayers[4].id, isEntry: false, number: null, bench: false, title: "", insuranceOptIn: false },
  ];

  // ほかの大学
  const moriRoster = fullRoster("u-mori", "men", 20, 1);
  const kitaRoster = fullRoster("u-kita", "women", 14, 5);
  kitaRoster[3].highSchool = "";
  const musaRoster = fullRoster("u-musa", "men", 22, 9);
  const mori = { ...filled(blankTeam(NAT, "u-mori", "men", "tohoku", "杜の都大学"), moriRoster[0].id, 1), status: "submitted" as const, submittedAt: t };
  const kita = { ...filled(blankTeam(NAT, "u-kita", "women", "tohoku", "北上川大学"), kitaRoster[0].id, 5), status: "returned" as const, submittedAt: t };
  const musa = { ...filled(blankTeam(NAT, "u-musa", "men", "kanto", "武蔵野テスト大学"), musaRoster[0].id, 9), status: "region_approved" as const, submittedAt: t, paperStatus: "received" as const };
  // 春季リーグ：杜の都大学（男子1部）が提出済み
  const moriLg = { ...filled(blankTeam(LG, "u-mori", "men", "lg-tohoku", "杜の都大学", "lg-m1"), moriRoster[0].id, 1), status: "submitted" as const, submittedAt: t };

  // 春季リーグ 男子1部：サンプル大学・青葉山大学・広瀬川大学も確認済み（試合日程のサンプル用）
  const aobaRoster = fullRoster("u-aoba", "men", 18, 3);
  const hiroRoster = fullRoster("u-hiro", "men", 17, 7);
  const sampleLg = { ...blankTeam(LG, "u-sample", "men", "lg-tohoku", "サンプル大学", "lg-m1"), status: "office_confirmed" as const, submittedAt: t };
  sampleLg.escort = { name: "宮城 正樹", title: "教授（部長）", qualified: true, staffMemberId: staffSample.id };
  const aobaLg = { ...filled(blankTeam(LG, "u-aoba", "men", "lg-tohoku", "青葉山大学", "lg-m1"), aobaRoster[0].id, 3), status: "office_confirmed" as const, submittedAt: t };
  const hiroLg = { ...filled(blankTeam(LG, "u-hiro", "men", "lg-tohoku", "広瀬川大学", "lg-m1"), hiroRoster[0].id, 7), status: "office_confirmed" as const, submittedAt: t };
  const lgNumbers = [1, 7, 10, 11, 13];
  const sampleLgEntries: Entry[] = [
    { id: newId(), teamId: sampleLg.id, personId: staffSample.id, isEntry: true, number: null, bench: true, title: "", insuranceOptIn: false },
    ...samplePlayers.map((p, i) => ({ id: newId(), teamId: sampleLg.id, personId: p.id, isEntry: true, number: lgNumbers[i], bench: true, title: "", insuranceOptIn: false })),
  ];

  db.roster = [...sampleRoster, ...moriRoster, ...kitaRoster, ...musaRoster, ...aobaRoster, ...hiroRoster];
  db.teams = [sample, mori, kita, musa, moriLg, sampleLg, aobaLg, hiroLg];
  db.entries = [
    ...sampleEntries, ...entriesFor(mori.id, moriRoster), ...entriesFor(kita.id, kitaRoster), ...entriesFor(musa.id, musaRoster), ...entriesFor(moriLg.id, moriRoster),
    ...sampleLgEntries, ...entriesFor(aobaLg.id, aobaRoster), ...entriesFor(hiroLg.id, hiroRoster),
  ];
  db.uniforms = [...fullUniforms(mori.id), ...fullUniforms(kita.id), ...fullUniforms(musa.id), ...fullUniforms(moriLg.id), ...fullUniforms(sampleLg.id), ...fullUniforms(aobaLg.id), ...fullUniforms(hiroLg.id)];

  // 男子1部の日程（総当たり3節）。第1節は確定済み、第2節は1試合が結果入力済み・未確定、第3節は予定
  const days = ["2027-05-12", "2027-05-15", "2027-05-22"];
  const venues = ["カメイアリーナ仙台", "宮城野体育館"];
  const scores: ([number, number, number, number] | null)[] = [[14, 12, 28, 25], [10, 13, 24, 27], [11, 11, 23, 23], null, null, null];
  let no = 0;
  roundRobin([sampleLg.id, moriLg.id, aobaLg.id, hiroLg.id]).forEach((pairs, r) =>
    pairs.forEach(([home, away], i) => {
      const sc = scores[no];
      no++;
      db.matches.push({
        id: newId(), tournamentId: LG, divisionId: "lg-m1", round: r + 1, matchNo: String(no),
        startsAt: `${days[r]}T${i === 0 ? "10:00" : "12:00"}:00+09:00`, venue: venues[r % 2],
        homeTeamId: home, awayTeamId: away, status: sc ? "finished" : "scheduled",
        homeFirst: sc ? sc[0] : null, awayFirst: sc ? sc[1] : null, homeScore: sc ? sc[2] : null, awayScore: sc ? sc[3] : null,
        note: "", confirmedAt: sc && no <= 2 ? t : null, updatedAt: t,
        scorerEmails: no === 5 || no === 3 ? [DEMO_EMAIL] : [], recordStatus: sc ? "completed" : "none",
        recordInfo: { ...EMPTY_RECORD_INFO, referees: ["東北 審判", "宮城 審判"], tds: ["仙台 TD", ""] }, recordCompletedAt: sc ? t : null,
      });
    }),
  );
  // 結果の入っている試合には、メンバーと公式記録のサンプルを作る（個人成績のため）。第3節の試合はメンバーだけ
  db.matches.forEach((m, i) => {
    if (i >= 5) return;
    for (const teamId of [m.homeTeamId, m.awayTeamId]) seedLineup(db, m.id, teamId, t);
    if (m.homeScore != null) seedEvents(db, m, i + 1);
  });
  const c = (teamId: string, authorRole: string, action: ReviewComment["action"], body = "", authorEmail = "user@example.com"): ReviewComment => ({ id: newId(), teamId, authorEmail, authorRole, action, body, createdAt: t });
  db.comments = [
    c(mori.id, "team", "submit"),
    c(kita.id, "team", "submit"),
    c(kita.id, "region", "return", "背番号4番の選手の出身高校が空欄です。入力して再提出してください。"),
    c(musa.id, "team", "submit"),
    c(musa.id, "region", "approve"),
    c(moriLg.id, "team", "submit"),
  ];
  // 入金：杜の都大学（全日本）は確認中、武蔵野テスト大学は入金確認済、杜の都大学（リーグ）は確認中
  const pay = (teamId: string, status: Payment["status"], amountPaid: number | null, payerName: string, due: number | null = null): Payment => ({
    teamId, status, amountPaid, paidOn: amountPaid ? "2027-03-20" : "", payerName, receiptPath: null, amountDue: due,
    reviewerNote: "", reviewedBy: due ? "kanto-gakuren@example.com" : null, reviewedAt: due ? t : null,
  });
  db.payments = [
    pay(mori.id, "reported", 85500, "モリノミヤコダイガク"),
    pay(musa.id, "confirmed", 86500, "ムサシノテストダイガク", 86500),
    pay(moriLg.id, "reported", 25000, "モリノミヤコダイガク"),
  ];
  return db;
}

/** サンプル：チームのメンバー（選手16名まで＋役員）を提出済みにする */
function seedLineup(db: DemoDb, matchId: string, teamId: string, t: string) {
  const people = db.entries
    .filter((e) => e.teamId === teamId && e.isEntry)
    .map((e) => ({ e, p: db.roster.find((x) => x.id === e.personId)! }));
  const players = people.filter((x) => x.p.kind === "player").sort((a, b) => (a.e.number ?? 0) - (b.e.number ?? 0)).slice(0, 16);
  const staff = people.filter((x) => x.p.kind === "staff");
  players.forEach((x, i) => db.lineups.push({ matchId, teamId, entryId: x.e.id, isCaptain: i === 1, officerLetter: "" }));
  staff.forEach((x, i) => db.lineups.push({ matchId, teamId, entryId: x.e.id, isCaptain: false, officerLetter: String.fromCharCode(65 + i) }));
  db.lineupSubmissions.push({ matchId, teamId, submittedAt: t, submittedBy: "user@example.com" });
}

/** サンプル：スコアに合う公式記録を作る（決まった順で、毎回同じ内容） */
function seedEvents(db: DemoDb, m: Match, seedNo: number) {
  let x = seedNo * 7919;
  const rnd = (n: number) => {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    return (x >>> 16) % n;
  };
  let seq = 0;
  const add = (teamId: string, kind: EventKind, period: number, sec: number, who: { entryId: string | null; number: string }) =>
    db.events.push({ id: newId(), matchId: m.id, teamId, entryId: who.entryId, number: who.number, kind, period, gameSeconds: sec, seq: ++seq });
  for (const [teamId, first, total] of [[m.homeTeamId, m.homeFirst!, m.homeScore!], [m.awayTeamId, m.awayFirst!, m.awayScore!]] as const) {
    const lineup = db.lineups.filter((l) => l.matchId === m.id && l.teamId === teamId);
    const shooters = lineup
      .map((l) => ({ l, e: db.entries.find((e) => e.id === l.entryId)!, p: db.roster.find((p) => p.id === db.entries.find((e) => e.id === l.entryId)!.personId)! }))
      .filter((y) => y.p.kind === "player" && y.p.position !== "GK")
      .map((y) => ({ entryId: y.e.id, number: String(y.e.number) }));
    if (shooters.length === 0) continue;
    for (let g = 0; g < total; g++) {
      const period = g < first ? 1 : 2;
      const span = Math.max(1, period === 1 ? first : total - first);
      const idx = period === 1 ? g : g - first;
      const sec = (period === 1 ? 0 : 1800) + Math.floor(((idx + 1) * 1790) / (span + 1)) + rnd(8);
      const who = shooters[Math.min(shooters.length - 1, rnd(Math.min(shooters.length, 7)))];
      add(teamId, g % 7 === 3 ? "7m_goal" : "goal", period, sec, who);
    }
    const p1 = shooters[rnd(shooters.length)];
    add(teamId, "warning", 1, 300 + rnd(600), p1);
    add(teamId, "suspension", 2, 2100 + rnd(900), shooters[rnd(shooters.length)]);
    add(teamId, "7m_miss", 2, 2400 + rnd(600), p1);
    add(teamId, "timeout", 1, 1200 + rnd(400), { entryId: null, number: "" });
  }
}

export class DemoStore extends BaseStore implements DataStore {
  readonly mode = "demo" as const;
  /** デモで今どの役割として操作しているか（コメントの記録に使う） */
  actingRole: Role = "team";
  private db: DemoDb;

  constructor() {
    super();
    this.db = this.load();
    this.snap = this.view();
  }

  private load(): DemoDb {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) {
        const d = JSON.parse(raw) as DemoDb;
        if (d.version === 3) return d;
      }
    } catch {
      /* 読めなければサンプルから */
    }
    return seed();
  }

  /** いま開いている大会の分だけを、画面用の写しにする */
  private view(): Snapshot {
    const d = this.db;
    const tid = d.currentTournamentId;
    const tour = d.tournaments.find((t) => t.id === tid)!;
    const teams = d.teams.filter((t) => t.tournamentId === tid);
    const teamIds = new Set(teams.map((t) => t.id));
    const inTeams = <X extends { teamId: string }>(xs: X[]) => xs.filter((x) => teamIds.has(x.teamId));
    const strip = <X extends { tournamentId: string }>(x: X) => {
      const { tournamentId: _drop, ...rest } = x;
      void _drop;
      return rest;
    };
    const memberships = d.memberships.filter((m) => m.tournamentId === tid).map(strip);
    return {
      ...emptySnapshot(),
      tournaments: d.tournaments.filter((t) => d.memberships.some((m) => m.tournamentId === t.id && m.email === DEMO_EMAIL)).map(({ settings: _s, ...info }) => (void _s, info)),
      tournamentId: tid,
      settings: tour.settings,
      email: DEMO_EMAIL,
      myMemberships: memberships.filter((m) => m.email === DEMO_EMAIL),
      allMemberships: memberships,
      regions: d.regions.filter((r) => r.tournamentId === tid).map(strip),
      divisions: d.divisions.filter((x) => x.tournamentId === tid).map(strip),
      universities: d.universities,
      tournamentUniversities: d.tus.filter((x) => x.tournamentId === tid).map(strip),
      teams,
      roster: d.roster.filter((p) => p.academicYear === tour.academicYear),
      entries: inTeams(d.entries),
      uniforms: inTeams(d.uniforms),
      assets: inTeams(d.assets),
      comments: inTeams(d.comments),
      payments: d.payments.filter((p) => teamIds.has(p.teamId)),
      matches: d.matches.filter((m) => m.tournamentId === tid),
      lineups: d.lineups.filter((l) => teamIds.has(l.teamId)),
      lineupSubmissions: d.lineupSubmissions.filter((l) => teamIds.has(l.teamId)),
      events: d.events.filter((e) => d.matches.some((m) => m.id === e.matchId && m.tournamentId === tid)),
      teamNames: teams.map((tm) => ({ id: tm.id, name: tm.displayName || d.universities.find((u) => u.id === tm.universityId)?.name || "", gender: tm.gender, divisionId: tm.divisionId, open: this.isOpen(d, tm) })),
    };
  }

  private commit(mutate: (d: DemoDb) => void) {
    const next = structuredClone(this.db);
    mutate(next);
    this.db = next;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(next));
    } catch {
      /* 保存できなくても画面は動かす */
    }
    this.setSnapshot(this.view());
  }
  private touchTeam(d: DemoDb, teamId: string) {
    d.teams = d.teams.map((t) => (t.id === teamId ? { ...t, status: t.status === "not_started" ? "in_progress" : t.status, updatedAt: now() } : t));
  }
  private comment(d: DemoDb, teamId: string, action: ReviewComment["action"], body: string) {
    d.comments.push({ id: newId(), teamId, authorEmail: DEMO_EMAIL, authorRole: this.actingRole, action, body, createdAt: now() });
  }

  async selectTournament(id: string) {
    this.commit((d) => {
      if (d.tournaments.some((t) => t.id === id)) d.currentTournamentId = id;
    });
  }

  // ---- 部員名簿 ----
  async savePerson(p: RosterPerson) {
    const saved = { ...p, id: p.id || newId(), updatedAt: now() };
    this.commit((d) => {
      const exists = d.roster.some((x) => x.id === saved.id);
      d.roster = exists ? d.roster.map((x) => (x.id === saved.id ? saved : x)) : [...d.roster, saved];
    });
    return saved;
  }
  async removePerson(id: string) {
    const p = this.person(id);
    const used = this.db.entries.some((e) => e.personId === id);
    if (!used && p?.photoKey) await idb("readwrite", (st) => st.delete(p.photoKey!)).catch(() => {});
    this.commit((d) => {
      d.roster = used ? d.roster.map((x) => (x.id === id ? { ...x, active: false } : x)) : d.roster.filter((x) => x.id !== id);
    });
  }
  async putPersonPhoto(_universityId: string, blob: Blob) {
    const key = newId();
    await idb("readwrite", (st) => st.put(blob, key));
    return key;
  }

  // ---- チームの入力 ----
  async createTeam(universityId: string, gender: Gender) {
    const tid = this.db.currentTournamentId;
    const existing = this.db.teams.find((t) => t.tournamentId === tid && t.universityId === universityId && t.gender === gender);
    if (existing) return existing;
    const tu = this.db.tus.find((x) => x.tournamentId === tid && x.universityId === universityId);
    if (!tu) throw new Error("この大学はこの大会の参加大学として登録されていません。");
    const team = blankTeam(tid, universityId, gender, tu.regionId, this.university(universityId)?.name ?? "", gender === "men" ? tu.menDivisionId : tu.womenDivisionId);
    this.commit((d) => d.teams.push(team));
    return team;
  }
  async saveTeam(team: Team) {
    this.commit((d) => {
      d.teams = d.teams.map((t) =>
        t.id === team.id
          ? { ...team, status: t.status, unlockedUntil: t.unlockedUntil, submittedAt: t.submittedAt, paperStatus: t.paperStatus, registrationConfirmed: t.registrationConfirmed, divisionId: t.divisionId }
          : t,
      );
      this.touchTeam(d, team.id);
    });
  }
  async saveEntries(teamId: string, list: Entry[]) {
    this.commit((d) => {
      d.entries = [...d.entries.filter((e) => e.teamId !== teamId), ...list.map((e) => ({ ...e, id: e.id || newId(), teamId }))];
      this.touchTeam(d, teamId);
    });
  }
  async addLateEntry(teamId: string, personId: string, number: number) {
    const p = this.person(personId);
    if (!p || p.kind !== "player") throw new Error("提出後に追加できるのは、新規登録の選手だけです。");
    if (!Number.isInteger(number) || number < 1) throw new Error("追加する選手の背番号を入力してください。");
    if (this.entries(teamId).some((e) => e.isEntry && e.number === number)) throw new Error(`背番号${number}はすでに使われています。`);
    this.commit((d) => {
      d.entries.push({ id: newId(), teamId, personId, isEntry: true, number, bench: false, title: "", insuranceOptIn: false });
      d.comments.push({ id: newId(), teamId, authorEmail: DEMO_EMAIL, authorRole: "team", action: "note", body: `新規登録選手を追加：${p.name}（背番号${number}）`, createdAt: now() });
    });
  }
  async saveUniforms(teamId: string, uniforms: Uniform[]) {
    this.commit((d) => {
      d.uniforms = [...d.uniforms.filter((u) => u.teamId !== teamId), ...uniforms.map((u) => ({ ...u, id: u.id || newId(), teamId }))];
      this.touchTeam(d, teamId);
    });
  }
  protected async fetchPhoto(path: string) {
    return idb<Blob | undefined>("readonly", (st) => st.get(path));
  }
  async setAsset(teamId: string, kind: AssetKind, blob: Blob, width: number, height: number) {
    const path = await this.putPersonPhoto(teamId, blob);
    this.commit((d) => {
      d.assets = [...d.assets.filter((a) => !(a.teamId === teamId && a.kind === kind)), { id: newId(), teamId, kind, path, width, height }];
      this.touchTeam(d, teamId);
    });
  }
  async removeAsset(teamId: string, kind: AssetKind) {
    this.commit((d) => {
      d.assets = d.assets.filter((a) => !(a.teamId === teamId && a.kind === kind));
    });
  }

  // ---- 提出・確認 ----
  async submit(teamId: string) {
    const t = this.team(teamId);
    if (!t || !["not_started", "in_progress", "returned"].includes(t.status)) throw new Error("締切を過ぎているか、すでに提出済みのため提出できません。");
    this.commit((d) => {
      d.teams = d.teams.map((x) => (x.id === teamId ? { ...x, status: "submitted", submittedAt: now() } : x));
      this.comment(d, teamId, "submit", "");
    });
  }
  async review(teamId: string, action: "approve" | "return" | "confirm", body: string) {
    const t = this.team(teamId);
    if (!t) throw new Error("チームが見つかりません。");
    const office = this.actingRole === "office";
    const oneStep = this.tournament().reviewFlow === "one_step";
    let next: Team["status"];
    if (action === "approve") {
      if (t.status !== "submitted") throw new Error("提出済みのチームだけ承認できます。");
      if (oneStep && !office) throw new Error("このチームを確認する権限がありません。");
      next = oneStep ? "office_confirmed" : "region_approved";
    } else if (action === "return") {
      if (!["submitted", "region_approved", "office_confirmed"].includes(t.status)) throw new Error("提出済みのチームだけ差し戻せます。");
      if (!office && t.status !== "submitted") throw new Error("地区承認後の差し戻しは事務局が行います。");
      if (!body.trim()) throw new Error("差し戻しの理由を入力してください。");
      next = "returned";
    } else {
      if (!office) throw new Error("事務局確認は事務局だけが行えます。");
      if (t.status !== "region_approved") throw new Error("地区承認済みのチームだけ確認できます。");
      next = "office_confirmed";
    }
    this.commit((d) => {
      d.teams = d.teams.map((x) => (x.id === teamId ? { ...x, status: next } : x));
      this.comment(d, teamId, action, body);
    });
  }
  async unlock(teamId: string, untilIso: string | null, reason: string) {
    if (untilIso && !reason.trim()) throw new Error("解除の理由を入力してください。");
    this.commit((d) => {
      d.teams = d.teams.map((x) => (x.id === teamId ? { ...x, unlockedUntil: untilIso } : x));
      this.comment(d, teamId, "unlock", untilIso ? `${untilIso.slice(0, 16).replace("T", " ")} までロック解除：${reason}` : "ロック解除を取り消し");
    });
  }
  async setPaperStatus(teamId: string, status: Team["paperStatus"]) {
    this.commit((d) => {
      d.teams = d.teams.map((x) => (x.id === teamId ? { ...x, paperStatus: status } : x));
    });
  }
  async setRegistrationConfirmed(teamId: string, confirmed: boolean) {
    this.commit((d) => {
      d.teams = d.teams.map((x) => (x.id === teamId ? { ...x, registrationConfirmed: confirmed } : x));
    });
  }

  // ---- 参加費の入金 ----
  async putReceipt(_teamId: string, file: Blob) {
    return this.putPersonPhoto("", file);
  }
  async reportPayment(teamId: string, r: PaymentReport) {
    const cur = this.payment(teamId);
    if (cur?.status === "confirmed") throw new Error("入金確認済みのため変更できません。変更が必要な場合は確認者にご連絡ください。");
    this.commit((d) => {
      const next: Payment = {
        teamId, status: "reported", amountPaid: r.amountPaid, paidOn: r.paidOn, payerName: r.payerName, receiptPath: r.receiptPath,
        amountDue: cur?.amountDue ?? null, reviewerNote: cur?.reviewerNote ?? "", reviewedBy: cur?.reviewedBy ?? null, reviewedAt: cur?.reviewedAt ?? null,
      };
      d.payments = [...d.payments.filter((p) => p.teamId !== teamId), next];
    });
  }
  async reviewPayment(teamId: string, status: PaymentStatus, amountDue: number, note: string) {
    if (status === "problem" && !note.trim()) throw new Error("要確認の理由（例：金額が1,000円不足）を入力してください。");
    const cur = this.payment(teamId);
    this.commit((d) => {
      const next: Payment = {
        teamId, status, amountPaid: cur?.amountPaid ?? null, paidOn: cur?.paidOn ?? "", payerName: cur?.payerName ?? "", receiptPath: cur?.receiptPath ?? null,
        amountDue, reviewerNote: note, reviewedBy: DEMO_EMAIL, reviewedAt: now(),
      };
      d.payments = [...d.payments.filter((p) => p.teamId !== teamId), next];
      const label = { confirmed: "入金を確認しました", problem: "入金に要確認：" + note, unpaid: "入金の状態を未入金に戻しました", reported: "入金を確認中に戻しました" }[status];
      this.comment(d, teamId, "note", label);
    });
  }
  async saveRegionBank(regionId: string, bank: BankAccount) {
    this.commit((d) => {
      d.regions = d.regions.map((r) => (r.id === regionId && r.tournamentId === d.currentTournamentId ? { ...r, bankAccount: bank } : r));
    });
  }
  async saveDivisionFee(divisionId: string, fee: number | null) {
    this.commit((d) => {
      d.divisions = d.divisions.map((x) => (x.id === divisionId ? { ...x, entryFee: fee } : x));
    });
  }

  // ---- 事務局（主催者） ----
  async saveTournament(p: TournamentPatch) {
    if (!p.name.trim()) throw new Error("大会名を入力してください。");
    this.commit((d) => {
      d.tournaments = d.tournaments.map((t) =>
        t.id === d.currentTournamentId
          ? {
              ...t,
              name: p.name,
              shortName: p.shortName,
              features: p.features,
              settings: {
                ...t.settings, name: p.name, startDate: p.startDate, entryDeadlineAt: p.entryDeadlineAt, entryDeadline: p.entryDeadlineAt.slice(0, 10), limits: p.limits, fees: p.fees,
                agreementText: p.agreementText, lateAddUntil: p.lateAddUntil, paymentDeadline: p.paymentDeadline, lineupDeadlineMinutes: p.lineupDeadlineMinutes, publicPage: p.publicPage,
              },
            }
          : t,
      );
    });
  }
  // ---- 試合（リーグ） ----
  async saveMatches(list: MatchInput[]) {
    for (const m of list) {
      if (!m.homeTeamId || !m.awayTeamId) throw new Error("対戦する2チームを選んでください。");
      if (m.homeTeamId === m.awayTeamId) throw new Error("同じチーム同士の試合は登録できません。");
    }
    this.commit((d) => {
      for (const m of list) {
        const existing = m.id ? d.matches.find((x) => x.id === m.id) : undefined;
        if (existing) Object.assign(existing, m, { updatedAt: now() });
        else
          d.matches.push({
            ...m, id: newId(), tournamentId: d.currentTournamentId, confirmedAt: null, updatedAt: now(),
            scorerEmails: [], recordStatus: "none", recordInfo: { ...EMPTY_RECORD_INFO }, recordCompletedAt: null,
          });
      }
    });
  }
  async deleteMatch(id: string) {
    this.commit((d) => {
      d.matches = d.matches.filter((m) => m.id !== id);
      d.lineups = d.lineups.filter((l) => l.matchId !== id);
      d.lineupSubmissions = d.lineupSubmissions.filter((l) => l.matchId !== id);
      d.events = d.events.filter((e) => e.matchId !== id);
    });
  }
  async confirmMatch(id: string, confirmed: boolean) {
    const m = this.match(id);
    if (confirmed && (m?.homeScore == null || m?.awayScore == null)) throw new Error("スコアを入力してから確定してください。");
    this.commit((d) => {
      d.matches = d.matches.map((x) => (x.id === id ? { ...x, confirmedAt: confirmed ? now() : null, updatedAt: now() } : x));
    });
  }
  async submitLineup(matchId: string, teamId: string, entryIds: string[], captainEntryId: string | null) {
    const m = this.match(matchId);
    if (!m) throw new Error("試合が見つかりません。");
    if (teamId !== m.homeTeamId && teamId !== m.awayTeamId) throw new Error("このチームはこの試合に出場しません。");
    const isOffice = this.myRoles().includes("office") && this.actingRole === "office";
    if (!isOffice && !lineupOpen(m, this.settings().lineupDeadlineMinutes)) throw new Error("メンバー提出の締切を過ぎています。変更が必要な場合は主催者にご連絡ください。");
    const members = this.members(teamId);
    if (entryIds.some((id) => !members.some((x) => x.id === id))) throw new Error("エントリーしていない人が含まれています。");
    const errors = lineupErrors(members, entryIds, captainEntryId, this.settings());
    if (errors.length) throw new Error(errors[0]);
    this.commit((d) => {
      d.lineups = d.lineups.filter((l) => !(l.matchId === matchId && l.teamId === teamId));
      let letter = 0;
      for (const id of entryIds) {
        const e = d.entries.find((x) => x.id === id)!;
        const p = d.roster.find((x) => x.id === e.personId)!;
        d.lineups.push({ matchId, teamId, entryId: id, isCaptain: id === captainEntryId, officerLetter: p.kind === "staff" ? String.fromCharCode(65 + letter++) : "" });
      }
      d.lineupSubmissions = d.lineupSubmissions.filter((l) => !(l.matchId === matchId && l.teamId === teamId));
      d.lineupSubmissions.push({ matchId, teamId, submittedAt: now(), submittedBy: DEMO_EMAIL });
    });
  }
  async publicLeague(tournamentId: string): Promise<PublicLeague | null> {
    const d = this.db;
    const t = d.tournaments.find((x) => x.id === tournamentId);
    if (!t || !t.settings.publicPage) return null;
    const matches = d.matches.filter((m) => m.tournamentId === tournamentId && m.status !== "cancelled");
    const ids = new Set(matches.flatMap((m) => [m.homeTeamId, m.awayTeamId]));
    return {
      name: t.name,
      shortName: t.shortName,
      startDate: t.settings.startDate,
      divisions: d.divisions.filter((x) => x.tournamentId === tournamentId).map(({ id, name, gender, sortOrder }) => ({ id, name, gender, sortOrder })),
      teams: d.teams
        .filter((tm) => ids.has(tm.id))
        .map((tm) => ({ id: tm.id, name: tm.displayName || d.universities.find((u) => u.id === tm.universityId)?.name || "", gender: tm.gender, divisionId: tm.divisionId, open: this.isOpen(d, tm) })),
      matches: matches.map((m) =>
        m.confirmedAt ? m : { ...m, homeFirst: null, awayFirst: null, homeScore: null, awayScore: null, recordStatus: m.recordStatus === "completed" ? "in_progress" : m.recordStatus },
      ),
      players: this.statsFor(tournamentId),
    };
  }

  // ---- 公式記録（ML2） ----
  private canRecord(matchId: string) {
    const m = this.db.matches.find((x) => x.id === matchId);
    if (!m) throw new Error("試合が見つかりません。");
    if (m.confirmedAt) throw new Error("確定済みの試合の記録は変更できません。");
    const office = this.myRoles().includes("office") && this.actingRole === "office";
    if (!office && m.recordStatus === "completed") throw new Error("入力完了後は変更できません。主催者に「入力をやり直す」を依頼してください。");
    if (!office && !m.scorerEmails.includes(DEMO_EMAIL)) throw new Error("この試合の記録員として登録されていません。");
    return m;
  }
  async setMatchScorers(matchId: string, emails: string[]) {
    this.commit((d) => {
      d.matches = d.matches.map((m) => (m.id === matchId ? { ...m, scorerEmails: emails, updatedAt: now() } : m));
    });
  }
  async scoresheetRoster(matchId: string): Promise<ScoresheetPerson[]> {
    const d = this.db;
    return d.lineups
      .filter((l) => l.matchId === matchId)
      .map((l) => {
        const e = d.entries.find((x) => x.id === l.entryId)!;
        const p = d.roster.find((x) => x.id === e.personId)!;
        return { teamId: l.teamId, entryId: l.entryId, kind: p.kind, number: p.kind === "player" ? String(e.number ?? "") : l.officerLetter, name: p.name, captain: l.isCaptain, title: e.title || p.defaultTitle };
      });
  }
  async saveEvent(e: MatchEvent) {
    const m = this.canRecord(e.matchId);
    if (e.teamId !== m.homeTeamId && e.teamId !== m.awayTeamId) throw new Error("このチームはこの試合に出場していません。");
    if (e.entryId && !this.db.lineups.some((l) => l.matchId === e.matchId && l.teamId === e.teamId && l.entryId === e.entryId)) throw new Error("この試合のメンバーに入っていない人です。");
    this.commit((d) => {
      d.events = [...d.events.filter((x) => x.id !== e.id), e];
      d.matches = d.matches.map((x) => (x.id === e.matchId && x.recordStatus === "none" ? { ...x, recordStatus: "in_progress" } : x));
    });
  }
  async deleteEvent(matchId: string, id: string) {
    this.canRecord(matchId);
    this.commit((d) => {
      d.events = d.events.filter((x) => x.id !== id);
    });
  }
  async saveRecordInfo(matchId: string, info: RecordInfo) {
    this.canRecord(matchId);
    this.commit((d) => {
      d.matches = d.matches.map((x) => (x.id === matchId ? { ...x, recordInfo: info, recordStatus: x.recordStatus === "none" ? "in_progress" : x.recordStatus } : x));
    });
  }
  async completeRecord(matchId: string) {
    const m = this.canRecord(matchId);
    const sc = scoreFromEvents(this.db.events.filter((e) => e.matchId === matchId), m.homeTeamId, m.awayTeamId);
    this.commit((d) => {
      d.matches = d.matches.map((x) =>
        x.id === matchId
          ? {
              ...x, recordStatus: "completed", recordCompletedAt: now(), status: x.status === "scheduled" || x.status === "postponed" ? "finished" : x.status,
              homeFirst: sc.homeFirst, awayFirst: sc.awayFirst, homeScore: sc.homeScore, awayScore: sc.awayScore,
            }
          : x,
      );
    });
  }
  async reopenRecord(matchId: string) {
    const m = this.match(matchId);
    if (m?.confirmedAt) throw new Error("確定済みです。先に確定を取り消してください。");
    this.commit((d) => {
      d.matches = d.matches.map((x) => (x.id === matchId ? { ...x, recordStatus: "in_progress", recordCompletedAt: null } : x));
    });
  }
  async playerStats() {
    return this.statsFor(this.db.currentTournamentId);
  }
  async publicScoresheet(matchId: string): Promise<ScoresheetData | null> {
    const d = this.db;
    const m = d.matches.find((x) => x.id === matchId);
    if (!m || !m.confirmedAt || m.recordStatus !== "completed") return null;
    const t = d.tournaments.find((x) => x.id === m.tournamentId)!;
    const label = (id: string) => {
      const tm = d.teams.find((x) => x.id === id)!;
      return tm.displayName || d.universities.find((u) => u.id === tm.universityId)?.name || "";
    };
    return {
      tournamentName: t.name,
      gender: d.teams.find((x) => x.id === m.homeTeamId)!.gender,
      match: m,
      homeName: label(m.homeTeamId),
      awayName: label(m.awayTeamId),
      info: { ...EMPTY_RECORD_INFO, ...m.recordInfo },
      roster: await this.scoresheetRoster(matchId),
      events: d.events.filter((e) => e.matchId === matchId),
    };
  }
  private statsFor(tournamentId: string): PlayerStat[] {
    const d = this.db;
    const confirmed = new Set(d.matches.filter((m) => m.tournamentId === tournamentId && m.confirmedAt).map((m) => m.id));
    const map = new Map<string, PlayerStat>();
    for (const ev of d.events) {
      if (!confirmed.has(ev.matchId) || !ev.entryId || ev.period >= 7) continue;
      let st = map.get(ev.entryId);
      if (!st) {
        const e = d.entries.find((x) => x.id === ev.entryId)!;
        const p = d.roster.find((x) => x.id === e.personId)!;
        const team = d.teams.find((x) => x.id === e.teamId)!;
        st = {
          entryId: e.id, teamId: e.teamId, divisionId: team.divisionId, name: p.name, kind: p.kind, number: e.number,
          played: new Set(d.lineups.filter((l) => l.entryId === e.id && confirmed.has(l.matchId)).map((l) => l.matchId)).size,
          goals: 0, sevenGoals: 0, sevenAttempts: 0, warnings: 0, suspensions: 0, disqualifications: 0, reports: 0,
        };
        map.set(ev.entryId, st);
      }
      if (ev.kind === "goal" || ev.kind === "7m_goal") st.goals++;
      if (ev.kind === "7m_goal") st.sevenGoals++;
      if (ev.kind === "7m_goal" || ev.kind === "7m_miss") st.sevenAttempts++;
      if (ev.kind === "warning") st.warnings++;
      if (ev.kind === "suspension") st.suspensions++;
      if (ev.kind === "disqualification" || ev.kind === "dq_report") st.disqualifications++;
      if (ev.kind === "dq_report") st.reports++;
    }
    return [...map.values()];
  }

  async addUniversity(name: string, kana: string, regionId: string, p: UniversityEntry) {
    const men = p.participation !== "women";
    const women = p.participation !== "men";
    const trimmed = name.trim();
    if (!trimmed) throw new Error("大学名を入力してください。");
    const tid = this.db.currentTournamentId;
    const existing = this.db.universities.find((x) => x.name === trimmed);
    if (existing && this.db.tus.some((x) => x.tournamentId === tid && x.universityId === existing.id)) throw new Error("この大学はすでに登録されています。");
    this.commit((d) => {
      let u = d.universities.find((x) => x.name === trimmed);
      if (!u) {
        u = { id: newId(), name: trimmed, kana: kana.trim() };
        d.universities.push(u);
      }
      d.tus.push({
        tournamentId: tid, universityId: u.id, regionId, men, women, menDivisionId: men ? p.menDivisionId : null, womenDivisionId: women ? p.womenDivisionId : null,
        menOpen: men && !!p.menOpen, womenOpen: women && !!p.womenOpen,
      });
    });
  }
  async setUniversityDivision(universityId: string, gender: Gender, divisionId: string | null) {
    this.commit((d) => {
      const tid = d.currentTournamentId;
      d.tus = d.tus.map((x) =>
        x.tournamentId === tid && x.universityId === universityId ? { ...x, [gender === "men" ? "menDivisionId" : "womenDivisionId"]: divisionId } : x,
      );
      d.teams = d.teams.map((t) => (t.tournamentId === tid && t.universityId === universityId && t.gender === gender ? { ...t, divisionId } : t));
    });
  }
  async setUniversityParticipation(universityId: string, p: Participation) {
    const err = participationError(this.teams(), universityId, p);
    if (err) throw new Error(err);
    const men = p !== "women";
    const women = p !== "men";
    this.commit((d) => {
      d.tus = d.tus.map((x) =>
        x.tournamentId === d.currentTournamentId && x.universityId === universityId
          ? { ...x, men, women, menDivisionId: men ? x.menDivisionId : null, womenDivisionId: women ? x.womenDivisionId : null }
          : x,
      );
    });
  }
  async setUniversityOpen(universityId: string, gender: Gender, open: boolean) {
    this.commit((d) => {
      d.tus = d.tus.map((x) =>
        x.tournamentId === d.currentTournamentId && x.universityId === universityId ? { ...x, [gender === "men" ? "menOpen" : "womenOpen"]: open } : x,
      );
    });
  }
  private isOpen(d: DemoDb, tm: Team) {
    const tu = d.tus.find((x) => x.tournamentId === tm.tournamentId && x.universityId === tm.universityId);
    return !!(tm.gender === "men" ? tu?.menOpen : tu?.womenOpen);
  }
  async addMembership(m: NewMembership) {
    const email = m.email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("メールアドレスの形式が正しくありません。");
    this.commit((d) => {
      d.memberships.push({ id: newId(), tournamentId: d.currentTournamentId, email, role: m.role, universityId: m.universityId, regionId: m.regionId, displayName: m.displayName, invitedAt: null });
    });
  }
  async removeMembership(id: string) {
    this.commit((d) => {
      d.memberships = d.memberships.filter((x) => x.id !== id);
    });
  }
  async sendLoginLink(email: string) {
    this.commit((d) => {
      d.memberships = d.memberships.map((x) => (x.email === email && x.tournamentId === d.currentTournamentId ? { ...x, invitedAt: now() } : x));
    });
  }
  async refresh() {}
  async signOut() {}

  async reset() {
    try {
      localStorage.removeItem(LS_KEY);
    } catch {}
    await new Promise<void>((resolve) => {
      try {
        const req = indexedDB.deleteDatabase(DB_NAME);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      } catch {
        resolve();
      }
    });
    this.db = seed();
    this.setSnapshot(this.view());
  }
}
