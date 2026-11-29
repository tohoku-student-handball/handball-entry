"use client";
// 公式記録の入力（記録員・iPad）、主催者の確認、公式記録Excelの書き出し、個人成績の表示
import { useCallback, useEffect, useMemo, useState } from "react";
import { toMessage, useStore, type DataStore } from "@/lib/store";
import {
  buildScoresheetCells,
  eventWarnings,
  fillScoresheet,
  formatClock,
  parseClock,
  penaltyCounts,
  periodEnd,
  periodStart,
  runningScore,
  scoreFromEvents,
  scoresheetFileName,
  shortName,
  type ScoresheetData,
} from "@/lib/scoresheet";
import {
  EMPTY_RECORD_INFO,
  EVENT_LABEL,
  PERIOD_LABEL,
  RECORD_STATUS_LABEL,
  type EventKind,
  type Match,
  type MatchEvent,
  type PlayerStat,
  type RecordInfo,
  type ScoresheetPerson,
} from "@/lib/types";
import { imagesToPdf, type PdfImage } from "@/lib/pdf";
import { PAGE_H, PAGE_W, runningSheetPages } from "@/lib/runningSheet";
import { ConfirmButton } from "./ConfirmButton";
import { Field } from "./Field";
import { MatchList, matchDay, matchTime } from "./Matches";
import { href } from "./router";
import { ActionButton, formatDateTime } from "./ui";

// ---------------------------------------------------------------------
// 電波が途切れたときのための「未送信の記録」（端末の中に保存し、つながったら送る）
// ---------------------------------------------------------------------
type Op = { op: "save"; event: MatchEvent } | { op: "delete"; matchId: string; id: string };
const QKEY = "handball-entry-record-queue";
function loadQueue(): Op[] {
  try {
    return JSON.parse(localStorage.getItem(QKEY) ?? "[]") as Op[];
  } catch {
    return [];
  }
}
function storeQueue(q: Op[]) {
  try {
    localStorage.setItem(QKEY, JSON.stringify(q));
  } catch {
    /* 保存できなくても続ける */
  }
}
const isNetworkError = (e: unknown) => /Failed to fetch|NetworkError|network|Load failed|通信できません/i.test(e instanceof Error ? e.message : String(e));

/** 未送信の記録の送信。戻り値は [残りの件数, 送れなかった理由] */
let flushing = false;
async function flushQueue(store: DataStore): Promise<string | null> {
  if (flushing) return null;
  flushing = true;
  let problem: string | null = null;
  try {
    let q = loadQueue();
    while (q.length) {
      const op = q[0];
      try {
        if (op.op === "save") await store.saveEvent(op.event);
        else await store.deleteEvent(op.matchId, op.id);
      } catch (e) {
        if (isNetworkError(e)) {
          problem = "電波が届かないため、端末の中に保存しています。つながると自動で送ります。";
          break;
        }
        // 送っても受け付けられない記録（締切後・権限なしなど）は、理由を出して捨てる
        problem = `送れなかった記録があります：${toMessage(e)}`;
      }
      q = loadQueue().slice(1);
      storeQueue(q);
    }
  } finally {
    flushing = false;
  }
  return problem;
}

function useRecordQueue(store: DataStore, matchId: string) {
  const [pending, setPending] = useState<Op[]>(() => loadQueue().filter((o) => (o.op === "save" ? o.event.matchId : o.matchId) === matchId));
  const [problem, setProblem] = useState<string | null>(null);
  const sync = useCallback(async () => {
    const p = await flushQueue(store);
    setProblem(p);
    setPending(loadQueue().filter((o) => (o.op === "save" ? o.event.matchId : o.matchId) === matchId));
  }, [store, matchId]);
  useEffect(() => {
    sync();
    const t = setInterval(sync, 8000);
    window.addEventListener("online", sync);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", sync);
    };
  }, [sync]);
  const push = (op: Op) => {
    storeQueue([...loadQueue(), op]);
    setPending((p) => [...p, op]);
    void sync();
  };
  return { pending, problem, push };
}

/** サーバーの記録に、未送信の分を重ねたもの */
function mergeEvents(server: MatchEvent[], pending: Op[]): MatchEvent[] {
  let list = [...server];
  for (const op of pending) {
    if (op.op === "save") list = [...list.filter((e) => e.id !== op.event.id), op.event];
    else list = list.filter((e) => e.id !== op.id);
  }
  return list.sort((a, b) => a.period - b.period || a.gameSeconds - b.gameSeconds || a.seq - b.seq);
}

// ---------------------------------------------------------------------
// 試合の時計（記録員の端末の中だけ。止めたり直したりできる）
// ---------------------------------------------------------------------
interface Clock {
  period: number;
  seconds: number;
  running: boolean;
  /** 動かし始めた時刻（ミリ秒）と、そのときの秒 */
  since: number;
  base: number;
}
function useClock(matchId: string) {
  const key = `handball-entry-clock-${matchId}`;
  const [c, setC] = useState<Clock>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Clock | null;
      if (saved) return saved;
    } catch {}
    return { period: 1, seconds: 0, running: false, since: 0, base: 0 };
  });
  const [, tick] = useState(0);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(c));
    } catch {}
  }, [c, key]);
  useEffect(() => {
    if (!c.running) return;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [c.running]);
  const now = c.running ? Math.min(periodEnd(c.period), c.base + Math.floor((Date.now() - c.since) / 1000)) : c.seconds;
  return {
    period: c.period,
    seconds: now,
    running: c.running,
    toggle: () => setC(c.running ? { ...c, running: false, seconds: now } : { ...c, running: true, since: Date.now(), base: now }),
    set: (seconds: number) => setC({ ...c, seconds, base: seconds, since: Date.now() }),
    setPeriod: (period: number) => {
      const s = now >= periodStart(period) && now <= periodEnd(period) ? now : periodStart(period);
      setC({ period, seconds: s, base: s, since: Date.now(), running: false });
    },
  };
}

// ---------------------------------------------------------------------
// 記録員：担当試合の一覧
// ---------------------------------------------------------------------
export function ScorerHome() {
  const store = useStore();
  const me = store.email();
  const mine = store.matches().filter((m) => m.scorerEmails.includes(me));
  return (
    <section className="card stack">
      <h3>記録を担当する試合</h3>
      <p className="hint">試合ごとに主催者が記録員を決めます。担当の試合を押すと、記録の入力画面が開きます（iPadを横向きにすると使いやすくなります）。</p>
      <MatchList
        matches={mine}
        name={(id) => store.teamLabel(id)}
        showUnconfirmed
        downloads
        action={(m) => (
          <span className="row center">
            <span className={"badge " + recordBadge(m)}>{RECORD_STATUS_LABEL[m.recordStatus]}</span>
            <a className={"btn small-btn" + (m.recordStatus !== "completed" ? " primary" : "")} href={href("scorer", "record", m.id)}>
              {m.recordStatus === "completed" || m.confirmedAt ? "記録を見る" : "記録する"}
            </a>
          </span>
        )}
      />
    </section>
  );
}

export function recordBadge(m: Match) {
  return m.confirmedAt ? "okb" : m.recordStatus === "completed" ? "pay-reported" : m.recordStatus === "in_progress" ? "status-in_progress" : "pay-unpaid";
}

// ---------------------------------------------------------------------
// 記録の入力画面（記録員・主催者）
// ---------------------------------------------------------------------
const PLAYER_KINDS: EventKind[] = ["goal", "7m_goal", "7m_miss", "warning", "suspension", "disqualification", "dq_report"];
const STAFF_KINDS: EventKind[] = ["warning", "suspension", "disqualification", "dq_report"];

type Pick = { teamId: string; person: ScoresheetPerson | null; og?: boolean };

export function RecordPage({ matchId, asOffice = false }: { matchId: string; asOffice?: boolean }) {
  const store = useStore();
  const m = store.match(matchId);
  const [roster, setRoster] = useState<ScoresheetPerson[] | null>(null);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const { pending, problem, push } = useRecordQueue(store, matchId);
  const clock = useClock(matchId);
  const [pick, setPick] = useState<Pick | null>(null);
  const [confirmWarn, setConfirmWarn] = useState<{ kind: EventKind; warnings: string[] } | null>(null);
  const [clockText, setClockText] = useState<string | null>(null);

  useEffect(() => {
    store
      .scoresheetRoster(matchId)
      .then(setRoster)
      .catch((e) => setRosterError(toMessage(e)));
  }, [store, matchId]);

  const events = mergeEvents(store.events(matchId), pending);
  if (!m) return <p className="card">この試合は見つかりませんでした。</p>;
  const editable = !m.confirmedAt && (asOffice || m.recordStatus !== "completed");
  const home = { id: m.homeTeamId, name: store.teamLabel(m.homeTeamId) };
  const away = { id: m.awayTeamId, name: store.teamLabel(m.awayTeamId) };
  const score = scoreFromEvents(events, home.id, away.id);
  const info = m.recordInfo;
  const periods = [1, 2, ...(info.extra >= 2 ? [3, 4] : []), ...(info.extra >= 3 ? [5, 6] : []), ...(info.extra >= 1 ? [7] : [])];

  const record = (teamId: string, person: ScoresheetPerson | null, kind: EventKind, og = false, force = false) => {
    const draft = { entryId: person?.entryId ?? null, kind, teamId, period: clock.period };
    const warnings = eventWarnings(events, draft);
    if (warnings.length && !force) {
      setConfirmWarn({ kind, warnings });
      return;
    }
    const e: MatchEvent = {
      id: crypto.randomUUID(),
      matchId,
      teamId,
      entryId: og ? null : person?.entryId ?? null,
      number: og ? "OG" : person?.number ?? "",
      kind,
      period: clock.period,
      gameSeconds: clock.seconds,
      seq: Date.now(),
    };
    push({ op: "save", event: e });
    setPick(null);
    setConfirmWarn(null);
  };

  return (
    <div className="stack record-page">
      <section className="card record-head">
        <p className="small muted">
          {matchDay(m.startsAt)} {matchTime(m.startsAt)}　{m.venue}
          {m.matchNo && `　No.${m.matchNo}`}　<span className={"badge " + recordBadge(m)}>{m.confirmedAt ? "確定済み" : RECORD_STATUS_LABEL[m.recordStatus]}</span>
        </p>
        <div className="scoreboard">
          <span className="sb-team">{home.name}</span>
          <span className="sb-score">
            {score.homeScore} - {score.awayScore}
            <small className="block">前半 {score.homeFirst}-{score.awayFirst}{periods.includes(7) && ` ／ 7mTC ${score.homeSevenTc}-${score.awaySevenTc}`}</small>
          </span>
          <span className="sb-team">{away.name}</span>
        </div>
        {(pending.length > 0 || problem) && (
          <p className={"notice" + (problem && !problem.startsWith("電波") ? " notice-error" : "")}>
            {pending.length > 0 && <>未送信の記録 {pending.length}件。</>}
            {problem}
          </p>
        )}
        {!editable && (
          <p className="notice">
            {m.confirmedAt ? "確定済みのため変更できません。" : "入力完了済みです。直す場合は主催者に「入力をやり直す」を依頼してください。"}
          </p>
        )}
      </section>

      {editable && (
        <section className="card clock-bar">
          <div className="segmented periods" role="radiogroup" aria-label="前半・後半">
            {periods.map((p) => (
              <button key={p} type="button" className={clock.period === p ? "on" : ""} onClick={() => clock.setPeriod(p)}>
                {PERIOD_LABEL[p]}
              </button>
            ))}
          </div>
          <div className="clock-row">
            <input
              id="game-clock"
              aria-label="時間（分:秒）"
              className="clock-input"
              inputMode="numeric"
              value={clockText ?? formatClock(clock.seconds)}
              onFocus={() => setClockText(formatClock(clock.seconds))}
              onChange={(e) => setClockText(e.target.value)}
              onBlur={() => {
                const s = clockText != null ? parseClock(clockText) : null;
                if (s != null) clock.set(s);
                setClockText(null);
              }}
            />
            <button type="button" className={"btn " + (clock.running ? "danger-fill" : "primary")} onClick={clock.toggle}>
              {clock.running ? "時計を止める" : "時計を動かす"}
            </button>
            <button type="button" className="btn small-btn" onClick={() => clock.set(Math.max(0, clock.seconds - 1))}>−1秒</button>
            <button type="button" className="btn small-btn" onClick={() => clock.set(clock.seconds + 1)}>＋1秒</button>
          </div>
          <p className="hint">時間は公式の時計に合わせて直せます（「11:11」や「1111」と入力）。選手を押した時点の時間で記録されます。</p>
        </section>
      )}

      {rosterError && <p className="card msg-error">{rosterError}</p>}
      {roster && editable && (
        <div className="record-teams">
          {[home, away].map((t, i) => (
            <TeamPanel
              key={t.id}
              side={i === 0 ? "A" : "B"}
              name={t.name}
              people={roster.filter((p) => p.teamId === t.id)}
              events={events}
              clockSeconds={clock.seconds}
              selected={pick?.teamId === t.id ? pick : null}
              onPick={(person, og) => {
                setConfirmWarn(null);
                setPick({ teamId: t.id, person, og });
              }}
              onTimeout={() => record(t.id, null, "timeout")}
            />
          ))}
        </div>
      )}
      {roster && roster.length === 0 && <p className="card notice">両チームのメンバーがまだ提出されていません。主催者に連絡してください（主催者は代わりに提出できます）。</p>}

      {pick && editable && (
        <div className="action-sheet" role="dialog" aria-label="記録の種類">
          <div className="action-sheet-inner">
            <p className="strong">
              {pick.og ? `${store.teamLabel(pick.teamId)}の得点（相手のオウンゴール）` : `${pick.person?.number}　${pick.person?.name}`}
              <span className="muted small">　{PERIOD_LABEL[clock.period]} {formatClock(clock.seconds)}</span>
            </p>
            {confirmWarn ? (
              <div className="stack">
                <ul className="error-list">{confirmWarn.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
                <div className="row">
                  <button type="button" className="btn primary" onClick={() => record(pick.teamId, pick.person, confirmWarn.kind, !!pick.og, true)}>
                    それでも「{EVENT_LABEL[confirmWarn.kind]}」を記録する
                  </button>
                  <button type="button" className="btn" onClick={() => setConfirmWarn(null)}>やめる</button>
                </div>
              </div>
            ) : (
              <div className="kind-grid">
                {(pick.og ? (["goal"] as EventKind[]) : pick.person?.kind === "staff" ? STAFF_KINDS : PLAYER_KINDS).map((k) => (
                  <button key={k} type="button" className={"btn kind-btn kind-" + k} onClick={() => record(pick.teamId, pick.person, k, !!pick.og)}>
                    {EVENT_LABEL[k]}
                  </button>
                ))}
              </div>
            )}
            <button type="button" className="btn link" onClick={() => { setPick(null); setConfirmWarn(null); }}>閉じる</button>
          </div>
        </div>
      )}

      <EventLog match={m} events={events} roster={roster ?? []} editable={editable} onSave={(e) => push({ op: "save", event: e })} onDelete={(id) => push({ op: "delete", matchId, id })} />

      <RecordInfoForm match={m} editable={editable} />

      <RecordFooter match={m} events={events} pending={pending.length} asOffice={asOffice} />
    </div>
  );
}

function TeamPanel({
  side,
  name,
  people,
  events,
  clockSeconds,
  selected,
  onPick,
  onTimeout,
}: {
  side: "A" | "B";
  name: string;
  people: ScoresheetPerson[];
  events: MatchEvent[];
  clockSeconds: number;
  selected: Pick | null;
  onPick: (p: ScoresheetPerson | null, og?: boolean) => void;
  onTimeout: () => void;
}) {
  const players = people.filter((p) => p.kind === "player").sort((a, b) => Number(a.number) - Number(b.number));
  const staff = people.filter((p) => p.kind === "staff").sort((a, b) => a.number.localeCompare(b.number));
  const teamId = people[0]?.teamId;
  const timeouts = events.filter((e) => e.kind === "timeout" && e.teamId === teamId).length;
  const button = (p: ScoresheetPerson) => {
    const c = penaltyCounts(events, p.entryId);
    const goals = events.filter((e) => e.entryId === p.entryId && (e.kind === "goal" || e.kind === "7m_goal") && e.period < 7).length;
    const serving = events.some((e) => e.entryId === p.entryId && e.kind === "suspension" && clockSeconds >= e.gameSeconds && clockSeconds < e.gameSeconds + 120);
    return (
      <button
        key={p.entryId}
        type="button"
        className={"person-btn" + (selected?.person?.entryId === p.entryId ? " on" : "") + (c.disqualified ? " out" : "") + (serving ? " serving" : "")}
        onClick={() => onPick(p)}
      >
        <span className="pb-num">{p.number}</span>
        <span className="pb-name">{p.name}{p.captain && "（C）"}</span>
        <span className="pb-stat">
          {goals > 0 && <b>{goals}点</b>}
          {c.warnings > 0 && <i className="pen w">W</i>}
          {c.suspensions > 0 && <i className="pen s">2&apos;×{c.suspensions}</i>}
          {c.disqualified && <i className="pen d">D</i>}
          {serving && <i className="pen s">退場中</i>}
        </span>
      </button>
    );
  };
  return (
    <section className="card team-panel">
      <h3>
        <span className="side-mark">{side}</span> {name}
      </h3>
      <div className="person-grid">{players.map(button)}</div>
      {staff.length > 0 && <div className="person-grid staff">{staff.map(button)}</div>}
      <div className="row">
        <button type="button" className={"btn" + (selected?.og ? " primary" : "")} onClick={() => onPick(null, true)}>
          オウンゴール（この チームの得点）
        </button>
        <button type="button" className="btn" onClick={onTimeout}>
          タイムアウト{timeouts > 0 && `（記録済み ${timeouts}回）`}
        </button>
      </div>
    </section>
  );
}

function EventLog({
  match,
  events,
  roster,
  editable,
  onSave,
  onDelete,
}: {
  match: Match;
  events: MatchEvent[];
  roster: ScoresheetPerson[];
  editable: boolean;
  onSave: (e: MatchEvent) => void;
  onDelete: (id: string) => void;
}) {
  const store = useStore();
  const [editing, setEditing] = useState<string | null>(null);
  const rows = runningScore(events, match.homeTeamId).reverse();
  const nameOf = (e: MatchEvent) => (e.entryId ? roster.find((p) => p.entryId === e.entryId)?.name ?? "" : e.number === "OG" ? "オウンゴール" : "");
  return (
    <section className="card flush">
      <h3 className="pad">記録（新しい順・{events.length}件）</h3>
      {rows.length === 0 ? (
        <p className="pad muted">まだ記録はありません。選手を押して記録してください。</p>
      ) : (
        <div className="table-wrap">
          <table className="grid-table event-log">
            <thead>
              <tr><th>時間</th><th>チーム</th><th>番号</th><th>氏名</th><th>記録</th><th>スコア</th>{editable && <th></th>}</tr>
            </thead>
            <tbody>
              {rows.map(({ event: e, home, away }) =>
                editing === e.id ? (
                  <EventEditRow key={e.id} event={e} onCancel={() => setEditing(null)} onSave={(x) => { onSave(x); setEditing(null); }} cols={editable ? 7 : 6} />
                ) : (
                  <tr key={e.id} className={"kind-row-" + e.kind}>
                    <td className="num">{PERIOD_LABEL[e.period].replace("半", "")} {formatClock(e.gameSeconds)}</td>
                    <td>{shortName(store.teamLabel(e.teamId))}</td>
                    <td className="num">{e.number}</td>
                    <td>{nameOf(e)}</td>
                    <td>{EVENT_LABEL[e.kind]}</td>
                    <td className="num">{e.kind === "goal" || e.kind === "7m_goal" ? `${home}-${away}` : ""}</td>
                    {editable && (
                      <td>
                        <span className="row">
                          <button type="button" className="btn small-btn" onClick={() => setEditing(e.id)}>修正</button>
                          <ConfirmButton label="削除" question="この記録を消します。" confirmLabel="消す" onConfirm={() => onDelete(e.id)} />
                        </span>
                      </td>
                    )}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function EventEditRow({ event, onSave, onCancel, cols }: { event: MatchEvent; onSave: (e: MatchEvent) => void; onCancel: () => void; cols: number }) {
  const [time, setTime] = useState(formatClock(event.gameSeconds));
  const [kind, setKind] = useState<EventKind>(event.kind);
  const [period, setPeriod] = useState(event.period);
  const sec = parseClock(time);
  return (
    <tr className="edit-row">
      <td colSpan={cols}>
        <div className="row center">
          <select aria-label="前半・後半" value={period} onChange={(e) => setPeriod(Number(e.target.value))}>
            {Object.entries(PERIOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input aria-label="時間" className="clock-input small" value={time} onChange={(e) => setTime(e.target.value)} />
          <select aria-label="記録の種類" value={kind} onChange={(e) => setKind(e.target.value as EventKind)}>
            {(event.kind === "timeout" ? (["timeout"] as EventKind[]) : event.entryId ? PLAYER_KINDS : (["goal"] as EventKind[])).map((k) => (
              <option key={k} value={k}>{EVENT_LABEL[k]}</option>
            ))}
          </select>
          <button type="button" className="btn primary small-btn" disabled={sec == null} onClick={() => sec != null && onSave({ ...event, kind, period, gameSeconds: sec })}>
            保存
          </button>
          <button type="button" className="btn small-btn" onClick={onCancel}>やめる</button>
          {sec == null && <span className="msg-error">時間は「11:11」のように入力してください。</span>}
        </div>
      </td>
    </tr>
  );
}

function RecordInfoForm({ match, editable }: { match: Match; editable: boolean }) {
  const store = useStore();
  const [v, setV] = useState<RecordInfo>({ ...EMPTY_RECORD_INFO, ...match.recordInfo });
  const [saved, setSaved] = useState(false);
  const setList = (k: "referees" | "tds", i: number, val: string) => {
    const list = [...(v[k] ?? ["", ""])];
    list[i] = val;
    setV({ ...v, [k]: list });
    setSaved(false);
  };
  return (
    <details className="card" open={!match.recordInfo.referees?.some(Boolean)}>
      <summary><strong>試合の情報（審判員・TD・スローオフ・延長）</strong></summary>
      <fieldset disabled={!editable} className="stack plain-fieldset">
        <div className="grid2">
          <Field label="審判員1"><input id="ri-ref1" value={v.referees[0] ?? ""} onChange={(e) => setList("referees", 0, e.target.value)} /></Field>
          <Field label="審判員2"><input id="ri-ref2" value={v.referees[1] ?? ""} onChange={(e) => setList("referees", 1, e.target.value)} /></Field>
          <Field label="TD 1"><input id="ri-td1" value={v.tds[0] ?? ""} onChange={(e) => setList("tds", 0, e.target.value)} /></Field>
          <Field label="TD 2"><input id="ri-td2" value={v.tds[1] ?? ""} onChange={(e) => setList("tds", 1, e.target.value)} /></Field>
          <Field label="MO"><input id="ri-mo" value={v.mo} onChange={(e) => { setV({ ...v, mo: e.target.value }); setSaved(false); }} /></Field>
          <Field label="スローオフ">
            <select id="ri-throwoff" value={v.throwOff} onChange={(e) => { setV({ ...v, throwOff: e.target.value as RecordInfo["throwOff"] }); setSaved(false); }}>
              <option value="">未選択</option>
              <option value="A">A：{store.teamLabel(match.homeTeamId)}</option>
              <option value="B">B：{store.teamLabel(match.awayTeamId)}</option>
            </select>
          </Field>
          <Field label="延長・7mTC" hint="リーグ戦は通常「なし」。引き分けで決着が必要な試合だけ選びます。">
            <select id="ri-extra" value={v.extra} onChange={(e) => { setV({ ...v, extra: Number(e.target.value) }); setSaved(false); }}>
              <option value={0}>なし</option>
              <option value={1}>7mTC</option>
              <option value={2}>第1延長 → 7mTC</option>
              <option value={3}>第1延長 → 第2延長 → 7mTC</option>
            </select>
          </Field>
          <Field label="都道府県・市町村">
            <span className="row">
              <input id="ri-pref" className="half-input" value={v.prefecture} onChange={(e) => { setV({ ...v, prefecture: e.target.value }); setSaved(false); }} />
              <input id="ri-city" className="half-input" value={v.city} onChange={(e) => { setV({ ...v, city: e.target.value }); setSaved(false); }} />
            </span>
          </Field>
        </div>
        {editable && (
          <div className="row center">
            <ActionButton className="btn" onClick={async () => { await store.saveRecordInfo(match.id, v); setSaved(true); }} busyLabel="保存中…">試合の情報を保存</ActionButton>
            {saved && <span className="ok-text">保存しました</span>}
          </div>
        )}
      </fieldset>
    </details>
  );
}

function RecordFooter({ match, events, pending, asOffice }: { match: Match; events: MatchEvent[]; pending: number; asOffice: boolean }) {
  const store = useStore();
  const [error, setError] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => {
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(toMessage(e));
    }
  };
  return (
    <section className="card stack">
      <h3>入力の完了と確定</h3>
      {match.recordCompletedAt && <p className="small">記録員の入力完了：{formatDateTime(match.recordCompletedAt)}</p>}
      {match.confirmedAt && <p className="ok-box">確定済み（{formatDateTime(match.confirmedAt)}）。順位表・個人成績・公開ページに反映されています。</p>}
      <div className="row">
        {!match.confirmedAt && match.recordStatus !== "completed" && (
          <ConfirmButton
            className="btn primary"
            label="入力完了"
            question={pending > 0 ? `未送信の記録が${pending}件あります。電波の届く場所で送信が終わってから押してください。` : "記録員の入力を終えます。記録から得点を計算し、主催者の確認を待ちます。"}
            confirmLabel={pending > 0 ? "閉じる" : "入力を完了する"}
            onConfirm={() => (pending > 0 ? undefined : run(() => store.completeRecord(match.id)))}
          />
        )}
        {asOffice && !match.confirmedAt && match.recordStatus === "completed" && (
          <>
            <ActionButton onClick={() => store.confirmMatch(match.id, true)} busyLabel="確定中…">
              この記録で結果を確定する（{match.homeScore}-{match.awayScore}）
            </ActionButton>
            <ConfirmButton className="btn" label="入力をやり直す" question="記録員がまた入力できるようにします。" confirmLabel="やり直す" onConfirm={() => run(() => store.reopenRecord(match.id))} />
          </>
        )}
        {asOffice && match.confirmedAt && (
          <ConfirmButton className="btn" label="確定を取り消す" question="順位表・個人成績・公開ページから外れます。" confirmLabel="取り消す" onConfirm={() => run(() => store.confirmMatch(match.id, false))} />
        )}
        <ActionButton className="btn" onClick={() => downloadScoresheet(store, match, events)} busyLabel="作成中…">
          公式記録Excelをダウンロード
        </ActionButton>
      </div>
      {error && <p className="msg-error">{error}</p>}
      <p className="hint">
        ダウンロードしたExcel（日本ハンドボール協会のランニングスコア作成用）を開くと、公式記録用紙①〜④とランニングスコアを今までどおり印刷できます。
        {asOffice && "確定する前に、記録用紙と見比べてください。"}
      </p>
    </section>
  );
}

/** 公式記録Excelを作ってダウンロードする（記録の入力画面から。確定前でも使える） */
export async function downloadScoresheet(store: DataStore, match: Match, events: MatchEvent[]) {
  const roster = await store.scoresheetRoster(match.id);
  const gender = store.teamNames().find((t) => t.id === match.homeTeamId)?.gender ?? "men";
  await saveScoresheet(store, {
    tournamentName: store.tournament().name, gender, match, homeName: store.teamLabel(match.homeTeamId), awayName: store.teamLabel(match.awayTeamId),
    info: { ...EMPTY_RECORD_INFO, ...match.recordInfo }, roster, events,
  });
}

/** 確定した試合の「ランニングスコア」をPDFでダウンロードする（試合結果の一覧・公開ページから。ログインなしでも可） */
export async function downloadRunningScorePdf(store: DataStore, matchId: string) {
  const data = await store.publicScoresheet(matchId);
  if (!data) throw new Error("この試合の公式記録はまだ公開されていません。");
  const images: PdfImage[] = [];
  for (const svg of runningSheetPages(data)) images.push(await svgToJpeg(svg));
  const name = scoresheetFileName(data.match, data.homeName, data.awayName).replace(/^公式記録_/, "ランニングスコア_").replace(/\.xlsx$/, ".pdf");
  saveBlob(new Blob([imagesToPdf(images, name.replace(/\.pdf$/, "")) as BlobPart], { type: "application/pdf" }), name);
}

/** SVG の用紙を、印刷に十分な細かさ（200dpi）の JPEG にする */
async function svgToJpeg(svg: string): Promise<PdfImage> {
  const dpmm = 200 / 25.4;
  const width = Math.round(PAGE_W * dpmm);
  const height = Math.round(PAGE_H * dpmm);
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("この端末ではPDFを作れませんでした。");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob) throw new Error("この端末ではPDFを作れませんでした。");
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width, height };
}

function saveBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

async function saveScoresheet(store: DataStore, data: ScoresheetData) {
  let tpl: Uint8Array;
  try {
    const res = await fetch(`templates/jha-running-score-${data.gender}.xlsx`);
    if (!res.ok) throw new Error(String(res.status));
    tpl = new Uint8Array(await res.arrayBuffer());
  } catch {
    throw new Error(
      store.mode === "demo"
        ? "試作品の画面では、Excelのひな形を読み込めないため書き出しを試せません。本番の画面で確認してください。"
        : "公式記録のExcel（ひな形）を読み込めませんでした。通信の状態を確認して、もう一度お試しください。",
    );
  }
  const out = fillScoresheet(tpl, buildScoresheetCells(data));
  saveBlob(new Blob([out as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), scoresheetFileName(data.match, data.homeName, data.awayName));
}

// ---------------------------------------------------------------------
// 主催者：試合ごとの記録員の割り当て
// ---------------------------------------------------------------------
export function ScorerAssign({ match, onDone }: { match: Match; onDone: () => void }) {
  const store = useStore();
  const scorers = store.allMemberships().filter((x) => x.role === "scorer");
  const [sel, setSel] = useState<string[]>(match.scorerEmails);
  return (
    <div className="editor-box stack">
      {scorers.length === 0 ? (
        <p className="small">
          記録員がまだ登録されていません。「大学・担当者の登録」で、役割「記録員」としてメールアドレスを登録してください（学連のiPad用のアドレスでも構いません）。
        </p>
      ) : (
        scorers.map((x) => (
          <label key={x.id} className="check compact">
            <input type="checkbox" checked={sel.includes(x.email)} onChange={(e) => setSel(e.target.checked ? [...sel, x.email] : sel.filter((y) => y !== x.email))} />
            <span>{x.displayName || x.email} <span className="muted small">{x.email}</span></span>
          </label>
        ))
      )}
      <div className="row">
        <ActionButton onClick={async () => { await store.setMatchScorers(match.id, sel); onDone(); }} busyLabel="保存中…">記録員を保存</ActionButton>
        <button type="button" className="btn" onClick={onDone}>閉じる</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// 個人成績
// ---------------------------------------------------------------------
export function usePlayerStats(): PlayerStat[] | null {
  const store = useStore();
  const [stats, setStats] = useState<PlayerStat[] | null>(null);
  const key = store.matches().filter((m) => m.confirmedAt).map((m) => m.id + m.confirmedAt).join();
  useEffect(() => {
    store.playerStats().then(setStats).catch(() => setStats([]));
  }, [store, key]);
  return stats;
}

export function PlayerStatsView({ players, name, divisionId, limit = 20 }: { players: PlayerStat[]; name: (teamId: string) => string; divisionId: string; limit?: number }) {
  const [showAll, setShowAll] = useState(false);
  const list = useMemo(() => players.filter((p) => p.divisionId === divisionId), [players, divisionId]);
  const scorers = list.filter((p) => p.kind === "player" && p.goals > 0).sort((a, b) => b.goals - a.goals || a.played - b.played || a.name.localeCompare(b.name, "ja"));
  const ranked = scorers.map((p, i) => ({ p, rank: scorers.findIndex((q) => q.goals === p.goals) + 1, i }));
  const shown = showAll ? ranked : ranked.filter((r) => r.rank <= limit);
  const penalties = list.filter((p) => p.warnings + p.suspensions + p.disqualifications > 0).sort((a, b) => b.disqualifications - a.disqualifications || b.suspensions - a.suspensions || b.warnings - a.warnings);
  return (
    <>
      <section className="card flush">
        <h3 className="pad">得点ランキング</h3>
        {ranked.length === 0 ? (
          <p className="pad muted">確定した試合の記録がまだありません。</p>
        ) : (
          <div className="table-wrap">
            <table className="grid-table stats-table">
              <thead>
                <tr><th>順位</th><th>氏名</th><th>チーム</th><th>背番号</th><th>試合</th><th>得点</th><th>7mT</th></tr>
              </thead>
              <tbody>
                {shown.map(({ p, rank }) => (
                  <tr key={p.entryId}>
                    <td className="num">{rank}</td>
                    <td className="team-cell">{p.name}</td>
                    <td>{shortName(name(p.teamId))}</td>
                    <td className="num">{p.number}</td>
                    <td className="num">{p.played}</td>
                    <td className="num strong">{p.goals}</td>
                    <td className="num">{p.sevenAttempts ? `${p.sevenGoals}/${p.sevenAttempts}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {ranked.length > shown.length && (
              <p className="pad"><button type="button" className="btn small-btn" onClick={() => setShowAll(true)}>すべて表示（{ranked.length}名）</button></p>
            )}
            <p className="hint pad-x">得点には7mスローの得点を含みます。「7mT」は 成功/試投。確定した試合だけを数えます。</p>
          </div>
        )}
      </section>
      {penalties.length > 0 && (
        <section className="card flush">
          <h3 className="pad">罰則（警告・退場・失格）</h3>
          <div className="table-wrap">
            <table className="grid-table stats-table">
              <thead>
                <tr><th>氏名</th><th>チーム</th><th>番号</th><th>警告</th><th>退場</th><th>失格</th></tr>
              </thead>
              <tbody>
                {penalties.map((p) => (
                  <tr key={p.entryId}>
                    <td className="team-cell">{p.name}{p.kind === "staff" && <span className="muted small">（役員）</span>}</td>
                    <td>{shortName(name(p.teamId))}</td>
                    <td className="num">{p.number ?? ""}</td>
                    <td className="num">{p.warnings || ""}</td>
                    <td className="num">{p.suspensions || ""}</td>
                    <td className="num">{p.disqualifications ? `${p.disqualifications}${p.reports ? "（報告書）" : ""}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
