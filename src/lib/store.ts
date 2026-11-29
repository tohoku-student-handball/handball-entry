"use client";
// データの保存先の「窓口」。画面はこの DataStore だけを使います。
//   デモ版（demoStore.ts）：ブラウザの中だけに保存。試作品・説明用。
//   本番（liveStore.ts）  ：Supabase に保存。
// 読み出しはすぐに返り（手元に持っている写しから）、書き込みは Promise で返ります。
//
// 部員の情報は「年度の部員名簿（roster）」、大会ごとの背番号などは「エントリー（entries）」に分けて持ち、
// 画面とルール判定には members(teamId) で両方を合わせた形（Member）を渡します。

import { useEffect, useState, useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS } from "./settings";
import type {
  Participation,
  AssetKind,
  BankAccount,
  Payment,
  PaymentStatus,
  Division,
  Entry,
  Features,
  Gender,
  Member,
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
  MatchStatus,
  LineupEntry,
  LineupSubmission,
  MatchEvent,
  PlayerStat,
  RecordInfo,
  ScoresheetPerson,
} from "./types";
import { ALL_FEATURES, toMember } from "./types";
import type { ScoresheetData } from "./scoresheet";

export interface Snapshot {
  /** 自分が関わっている大会の一覧 */
  tournaments: TournamentInfo[];
  /** いま開いている大会 */
  tournamentId: string;
  settings: TournamentSettings;
  email: string;
  /** いま開いている大会での自分の所属 */
  myMemberships: Membership[];
  /** 事務局のみ：いま開いている大会の全員の所属 */
  allMemberships: Membership[];
  regions: Region[];
  divisions: Division[];
  universities: University[];
  tournamentUniversities: TournamentUniversity[];
  teams: Team[];
  /** 見られる大学の、いま開いている大会の年度の部員名簿 */
  roster: RosterPerson[];
  entries: Entry[];
  uniforms: Uniform[];
  assets: TeamAsset[];
  comments: ReviewComment[];
  payments: Payment[];
  /** 試合（いま開いている大会） */
  matches: Match[];
  /** 試合ごとのメンバー（自チームの分。主催者は全チーム） */
  lineups: LineupEntry[];
  lineupSubmissions: LineupSubmission[];
  /** 大会のチーム名（対戦相手の表示用。名前と部だけ） */
  teamNames: TeamName[];
  /** 公式記録（見られる試合の分） */
  events: MatchEvent[];
}

export interface TeamName {
  id: string;
  name: string;
  gender: Gender;
  divisionId: string | null;
  /** オープン参加（順位をつけない） */
  open?: boolean;
}

/** 試合の登録・変更の内容（id がなければ新しく登録） */
export interface MatchInput {
  id?: string;
  divisionId: string | null;
  round: number | null;
  matchNo: string;
  startsAt: string | null;
  venue: string;
  homeTeamId: string;
  awayTeamId: string;
  status: MatchStatus;
  homeFirst: number | null;
  awayFirst: number | null;
  homeScore: number | null;
  awayScore: number | null;
  note: string;
}

/** 公開ページに出す内容（ログインなしで読める。個人情報は含まない） */
export interface PublicLeague {
  name: string;
  shortName: string;
  startDate: string;
  divisions: { id: string; name: string; gender: Gender; sortOrder: number }[];
  teams: TeamName[];
  matches: Match[];
  players: PlayerStat[];
}

/** 参加大学の登録内容（参加区分と、リーグの部） */
export interface UniversityEntry {
  participation: Participation;
  menDivisionId: string | null;
  womenDivisionId: string | null;
  menOpen?: boolean;
  womenOpen?: boolean;
}

/** 参加区分を外してよいか（その区分のチームがすでにあれば外せない） */
export function participationError(teams: Team[], universityId: string, p: Participation): string | null {
  const keep = { men: p !== "women", women: p !== "men" };
  for (const g of ["men", "women"] as const) {
    if (!keep[g] && teams.some((t) => t.universityId === universityId && t.gender === g))
      return `${g === "men" ? "男子" : "女子"}チームがすでに申込を始めているため、${g === "men" ? "男子" : "女子"}を外せません。`;
  }
  return null;
}

/** チームが報告する振込の内容 */
export interface PaymentReport {
  amountPaid: number;
  paidOn: string;
  payerName: string;
  receiptPath: string | null;
}

export function emptySnapshot(): Snapshot {
  return {
    tournaments: [],
    tournamentId: "",
    settings: DEFAULT_SETTINGS,
    email: "",
    myMemberships: [],
    allMemberships: [],
    regions: [],
    divisions: [],
    universities: [],
    tournamentUniversities: [],
    teams: [],
    roster: [],
    entries: [],
    uniforms: [],
    assets: [],
    comments: [],
    payments: [],
    matches: [],
    lineups: [],
    lineupSubmissions: [],
    teamNames: [],
    events: [],
  };
}

export interface NewMembership {
  email: string;
  role: Role;
  universityId: string | null;
  regionId: string | null;
  displayName: string;
}

/** 大会の設定画面で変更できる項目 */
export interface TournamentPatch {
  name: string;
  shortName: string;
  startDate: string;
  entryDeadlineAt: string;
  limits: TournamentSettings["limits"];
  fees: TournamentSettings["fees"];
  agreementText: string;
  lateAddUntil: string;
  paymentDeadline: string;
  lineupDeadlineMinutes: number;
  publicPage: boolean;
  features: Features;
}

export interface DataStore {
  readonly mode: "demo" | "live";
  version: number;
  subscribe(listener: () => void): () => void;

  // ---- 読み出し ----
  snapshot(): Snapshot;
  tournaments(): TournamentInfo[];
  tournament(): TournamentInfo;
  features(): Features;
  settings(): TournamentSettings;
  email(): string;
  myRoles(): Role[];
  myMemberships(): Membership[];
  allMemberships(): Membership[];
  regions(): Region[];
  region(id: string): Region | undefined;
  divisions(gender?: Gender): Division[];
  division(id: string | null): Division | undefined;
  universities(): University[];
  university(id: string): University | undefined;
  tournamentUniversities(): TournamentUniversity[];
  teams(): Team[];
  team(id: string): Team | undefined;
  /** 部員名簿（いま開いている大会の年度）。active=false の人も含む */
  roster(universityId: string, gender: Gender): RosterPerson[];
  person(id: string): RosterPerson | undefined;
  entries(teamId: string): Entry[];
  /** 名簿とエントリーを合わせた、そのチームのエントリー一覧 */
  members(teamId: string): Member[];
  member(entryId: string): Member | undefined;
  uniforms(teamId: string): Uniform[];
  assets(teamId: string): TeamAsset[];
  comments(teamId: string): ReviewComment[];
  payment(teamId: string): Payment | undefined;
  /** 試合（開始日時の順） */
  matches(): Match[];
  match(id: string): Match | undefined;
  /** チームの表示名（対戦相手も可） */
  teamLabel(teamId: string): string;
  teamNames(): TeamName[];
  lineup(matchId: string, teamId: string): LineupEntry[];
  lineupSubmission(matchId: string, teamId: string): LineupSubmission | undefined;
  /** 公式記録（時間順） */
  events(matchId: string): MatchEvent[];

  // ---- 大会の切り替え ----
  selectTournament(id: string): Promise<void>;

  // ---- 部員名簿 ----
  savePerson(person: RosterPerson): Promise<RosterPerson>;
  /** どの大会にもエントリーしていなければ削除、していれば名簿から外す（active=false） */
  removePerson(id: string): Promise<void>;
  putPersonPhoto(universityId: string, blob: Blob): Promise<string>;

  // ---- チームの入力 ----
  createTeam(universityId: string, gender: Gender): Promise<Team>;
  saveTeam(team: Team): Promise<void>;
  /** そのチームのエントリーをまとめて保存（渡したものだけが残る） */
  saveEntries(teamId: string, entries: Entry[]): Promise<void>;
  /** 提出後に新規登録選手を1人追加する（期限内のみ） */
  addLateEntry(teamId: string, personId: string, number: number): Promise<void>;
  saveUniforms(teamId: string, uniforms: Uniform[]): Promise<void>;
  getPhoto(path: string): Promise<Blob | undefined>;
  setAsset(teamId: string, kind: AssetKind, blob: Blob, width: number, height: number): Promise<void>;
  removeAsset(teamId: string, kind: AssetKind): Promise<void>;

  // ---- 提出・確認 ----
  submit(teamId: string): Promise<void>;
  review(teamId: string, action: "approve" | "return" | "confirm", comment: string): Promise<void>;
  unlock(teamId: string, untilIso: string | null, reason: string): Promise<void>;
  setPaperStatus(teamId: string, status: Team["paperStatus"]): Promise<void>;
  setRegistrationConfirmed(teamId: string, confirmed: boolean): Promise<void>;

  // ---- 参加費の入金 ----
  putReceipt(teamId: string, file: Blob): Promise<string>;
  reportPayment(teamId: string, report: PaymentReport): Promise<void>;
  reviewPayment(teamId: string, status: PaymentStatus, amountDue: number, note: string): Promise<void>;
  saveRegionBank(regionId: string, bank: BankAccount): Promise<void>;
  saveDivisionFee(divisionId: string, fee: number | null): Promise<void>;

  // ---- 試合（リーグ） ----
  /** 試合の登録・変更（まとめて。結果の入力もこれで行う） */
  saveMatches(list: MatchInput[]): Promise<void>;
  deleteMatch(id: string): Promise<void>;
  /** 結果を確定する（公開ページにスコアが出る）／確定を取り消す */
  confirmMatch(id: string, confirmed: boolean): Promise<void>;
  /** 試合ごとのメンバーを提出（まとめて置き換え） */
  submitLineup(matchId: string, teamId: string, entryIds: string[], captainEntryId: string | null): Promise<void>;
  /** 公開ページの内容（ログインなしで読める）。公開がオフなら null */
  publicLeague(tournamentId: string): Promise<PublicLeague | null>;

  // ---- 公式記録（ML2） ----
  /** 試合の記録員を決める（主催者） */
  setMatchScorers(matchId: string, emails: string[]): Promise<void>;
  /** 記録員の画面に出す両チームのメンバー */
  scoresheetRoster(matchId: string): Promise<ScoresheetPerson[]>;
  /** 記録の追加・修正（id が同じなら上書き） */
  saveEvent(e: MatchEvent): Promise<void>;
  deleteEvent(matchId: string, id: string): Promise<void>;
  saveRecordInfo(matchId: string, info: RecordInfo): Promise<void>;
  /** 記録員の「入力完了」（記録から得点を計算して結果に入れる） */
  completeRecord(matchId: string): Promise<void>;
  /** 主催者の「入力をやり直す」 */
  reopenRecord(matchId: string): Promise<void>;
  /** 個人成績（確定した試合の集計） */
  playerStats(): Promise<PlayerStat[]>;
  /** 確定した試合の公式記録Excelの内容（ログインなしでも、公開ページがオンなら読める）。なければ null */
  publicScoresheet(matchId: string): Promise<ScoresheetData | null>;

  // ---- 事務局（主催者） ----
  saveTournament(patch: TournamentPatch): Promise<void>;
  addUniversity(name: string, kana: string, regionId: string, p: UniversityEntry): Promise<void>;
  setUniversityDivision(universityId: string, gender: Gender, divisionId: string | null): Promise<void>;
  /** 参加区分を変える。申込を始めたチームがある区分は外せない */
  setUniversityParticipation(universityId: string, participation: Participation): Promise<void>;
  /** オープン参加（試合はするが順位をつけない）を付ける・外す */
  setUniversityOpen(universityId: string, gender: Gender, open: boolean): Promise<void>;
  addMembership(m: NewMembership): Promise<void>;
  removeMembership(id: string): Promise<void>;
  sendLoginLink(email: string): Promise<void>;

  // ---- その他 ----
  refresh(): Promise<void>;
  signOut(): Promise<void>;
}

const EMPTY_TOURNAMENT: TournamentInfo = {
  id: "",
  name: "",
  shortName: "",
  kind: "national",
  academicYear: 0,
  season: "",
  organizer: "",
  reviewFlow: "two_step",
  features: ALL_FEATURES,
};

/** 読み出しの共通部分（写しを持ち、変わったら画面に知らせる） */
export abstract class BaseStore {
  protected snap: Snapshot = emptySnapshot();
  private listeners = new Set<() => void>();
  version = 0;
  private photoCache = new Map<string, Promise<Blob | undefined>>();

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
  protected emit() {
    this.version++;
    this.listeners.forEach((l) => l());
  }
  protected setSnapshot(s: Snapshot) {
    this.snap = s;
    this.emit();
  }

  snapshot() {
    return this.snap;
  }
  tournaments() {
    return this.snap.tournaments;
  }
  tournament(): TournamentInfo {
    return this.snap.tournaments.find((t) => t.id === this.snap.tournamentId) ?? EMPTY_TOURNAMENT;
  }
  features(): Features {
    return this.tournament().features;
  }
  settings() {
    return this.snap.settings;
  }
  email() {
    return this.snap.email;
  }
  myMemberships() {
    return this.snap.myMemberships;
  }
  myRoles(): Role[] {
    const order: Role[] = ["team", "region", "office", "scorer", "agency"];
    return order.filter((r) => this.snap.myMemberships.some((m) => m.role === r));
  }
  allMemberships() {
    return this.snap.allMemberships;
  }
  regions() {
    return [...this.snap.regions].sort((a, b) => a.sortOrder - b.sortOrder);
  }
  region(id: string) {
    return this.snap.regions.find((r) => r.id === id);
  }
  divisions(gender?: Gender) {
    return this.snap.divisions.filter((d) => !gender || d.gender === gender).sort((a, b) => a.sortOrder - b.sortOrder);
  }
  division(id: string | null) {
    return id ? this.snap.divisions.find((d) => d.id === id) : undefined;
  }
  universities() {
    return this.snap.universities;
  }
  university(id: string) {
    return this.snap.universities.find((u) => u.id === id);
  }
  tournamentUniversities() {
    return this.snap.tournamentUniversities;
  }
  teams() {
    return this.snap.teams;
  }
  team(id: string) {
    return this.snap.teams.find((t) => t.id === id);
  }
  roster(universityId: string, gender: Gender) {
    return this.snap.roster.filter((p) => p.universityId === universityId && p.gender === gender);
  }
  person(id: string) {
    return this.snap.roster.find((p) => p.id === id);
  }
  entries(teamId: string) {
    return this.snap.entries.filter((e) => e.teamId === teamId);
  }
  members(teamId: string): Member[] {
    const byId = new Map(this.snap.roster.map((p) => [p.id, p]));
    return this.entries(teamId).flatMap((e) => {
      const p = byId.get(e.personId);
      return p ? [toMember(p, e)] : [];
    });
  }
  member(entryId: string) {
    const e = this.snap.entries.find((x) => x.id === entryId);
    const p = e && this.person(e.personId);
    return e && p ? toMember(p, e) : undefined;
  }
  uniforms(teamId: string) {
    return this.snap.uniforms.filter((u) => u.teamId === teamId);
  }
  assets(teamId: string) {
    return this.snap.assets.filter((a) => a.teamId === teamId);
  }
  payment(teamId: string) {
    return this.snap.payments.find((p) => p.teamId === teamId);
  }
  matches() {
    return [...this.snap.matches].sort(compareMatches);
  }
  match(id: string) {
    return this.snap.matches.find((m) => m.id === id);
  }
  teamNames() {
    return this.snap.teamNames;
  }
  teamLabel(teamId: string) {
    const t = this.snap.teams.find((x) => x.id === teamId);
    if (t) return t.displayName || this.university(t.universityId)?.name || "";
    return this.snap.teamNames.find((x) => x.id === teamId)?.name ?? "（不明なチーム）";
  }
  lineup(matchId: string, teamId: string) {
    return this.snap.lineups.filter((l) => l.matchId === matchId && l.teamId === teamId);
  }
  lineupSubmission(matchId: string, teamId: string) {
    return this.snap.lineupSubmissions.find((l) => l.matchId === matchId && l.teamId === teamId);
  }
  events(matchId: string) {
    return this.snap.events
      .filter((e) => e.matchId === matchId)
      .sort((a, b) => a.period - b.period || a.gameSeconds - b.gameSeconds || a.seq - b.seq);
  }
  comments(teamId: string) {
    return this.snap.comments.filter((c) => c.teamId === teamId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** 写真の読み出し（同じ写真は1回だけ取りに行く） */
  getPhoto(path: string): Promise<Blob | undefined> {
    let p = this.photoCache.get(path);
    if (!p) {
      p = this.fetchPhoto(path).catch(() => undefined);
      this.photoCache.set(path, p);
    }
    return p;
  }
  protected forgetPhoto(path: string) {
    this.photoCache.delete(path);
  }
  protected abstract fetchPhoto(path: string): Promise<Blob | undefined>;
}

/** 試合の並び順：開始日時 → 試合番号 */
export function compareMatches(a: Match, b: Match) {
  return (a.startsAt ?? "9999").localeCompare(b.startsAt ?? "9999") || a.matchNo.localeCompare(b.matchNo, "ja", { numeric: true });
}

/** メンバー提出の締切（開始の何分前か）。開始日時がなければ null */
export function lineupDeadline(m: Match, minutes: number): Date | null {
  return m.startsAt ? new Date(new Date(m.startsAt).getTime() - minutes * 60_000) : null;
}
export function lineupOpen(m: Match, minutes: number, nowMs = Date.now()): boolean {
  const d = lineupDeadline(m, minutes);
  return m.status === "scheduled" && !!d && nowMs <= d.getTime();
}

// ---- 画面から使う入口 ----

let current: DataStore | null = null;

export function setStore(store: DataStore) {
  current = store;
}
export function getStore(): DataStore {
  if (!current) throw new Error("データの保存先が設定されていません");
  return current;
}

/** データが変わるたびに画面を描き直すためのフック */
export function useStore(): DataStore {
  const store = getStore();
  useSyncExternalStore(store.subscribe, () => store.version, () => 0);
  return store;
}

/** 写真の保存場所から表示用URLを作る */
export function usePhotoUrl(path: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!path) {
      setUrl(null);
      return;
    }
    let cancelled = false;
    let u: string | null = null;
    getStore()
      .getPhoto(path)
      .then((b) => {
        if (b && !cancelled) {
          u = URL.createObjectURL(b);
          setUrl(u);
        }
      });
    return () => {
      cancelled = true;
      if (u) URL.revokeObjectURL(u);
    };
  }, [path]);
  return url;
}

/** 保存時のエラーを、画面に出せる日本語にする */
export function toMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
  if (/permission denied for (table|schema|function|sequence)/i.test(msg))
    return `データベースの読み書きの許可が設定されていません。大会事務局にご連絡ください。（詳細：${msg}）`;
  if (/row-level security|permission denied|violates row-level/i.test(msg))
    return "保存できませんでした。締切を過ぎているか、この操作を行う権限がありません。";
  if (/Failed to fetch|NetworkError|network/i.test(msg)) return "通信できませんでした。電波の良い場所で、もう一度お試しください。";
  if (/JWT|session|not authenticated/i.test(msg)) return "ログインの有効期限が切れました。もう一度ログインしてください。";
  return msg;
}
