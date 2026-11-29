"use client";
// 試合（リーグ戦）の画面：日程・結果・順位表・試合ごとのメンバー提出・公開ページ
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { lineupDeadline, lineupOpen, toMessage, useStore, type MatchInput, type PublicLeague, type TeamName } from "@/lib/store";
import { computeStandings, parseSchedule, roundRobin, type StandingRow } from "@/lib/standings";
import { GENDER_LABEL, MATCH_STATUS_LABEL, type Match, type MatchStatus, type Member, type Team } from "@/lib/types";
import { lineupErrors } from "@/lib/validation";
import { ConfirmButton } from "./ConfirmButton";
import { PlayerStatsView, ScorerAssign, downloadRunningScorePdf, recordBadge, usePlayerStats } from "./Record";
import { RECORD_STATUS_LABEL } from "@/lib/types";
import { Field } from "./Field";
import { href } from "./router";
import { ActionButton, formatDateTime } from "./ui";

// ---------------------------------------------------------------------
// 日時の表示（日本時間）
// ---------------------------------------------------------------------
const WEEK = "日月火水木金土";
function jst(iso: string) {
  return new Date(new Date(iso).getTime() + 9 * 3600_000);
}
/** 5/12（水） */
export function matchDay(iso: string | null) {
  if (!iso) return "日程未定";
  const d = jst(iso);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEK[d.getUTCDay()]}）`;
}
/** 10:00 */
export function matchTime(iso: string | null) {
  if (!iso) return "";
  const d = jst(iso);
  return `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}
function dateInput(iso: string | null) {
  return iso ? jst(iso).toISOString().slice(0, 10) : "";
}
function timeInput(iso: string | null) {
  return iso ? jst(iso).toISOString().slice(11, 16) : "";
}
function toIsoJst(date: string, time: string) {
  return date ? `${date}T${time || "00:00"}:00+09:00` : null;
}
const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));

function scoreText(m: Match) {
  if (m.homeScore == null || m.awayScore == null) return null;
  const half = m.homeFirst != null && m.awayFirst != null ? `（前半 ${m.homeFirst}-${m.awayFirst}）` : "";
  return { main: `${m.homeScore} - ${m.awayScore}`, half };
}

function StatusChip({ m, showUnconfirmed }: { m: Match; showUnconfirmed?: boolean }) {
  if (m.status === "scheduled") return null;
  if ((m.status === "finished" || m.status === "forfeit") && !m.confirmedAt && showUnconfirmed) return <span className="badge pay-reported">未確定</span>;
  if (m.status === "finished") return null;
  return <span className={"badge " + (m.status === "forfeit" ? "pay-problem" : "pay-unpaid")}>{MATCH_STATUS_LABEL[m.status]}</span>;
}

// ---------------------------------------------------------------------
// 順位表・日程（主催者・チーム・公開ページで共通）
// ---------------------------------------------------------------------
export function StandingsTable({ rows, name, highlight }: { rows: StandingRow[]; name: (id: string) => string; highlight?: string }) {
  if (rows.length === 0) return <p className="muted">この部のチームはまだありません。</p>;
  return (
    <div className="table-wrap">
      <table className="grid-table standings">
        <thead>
          <tr>
            <th>順位</th><th>チーム</th><th>試合</th><th>勝</th><th>分</th><th>負</th><th>得点</th><th>失点</th><th>差</th><th>勝ち点</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.teamId} className={r.teamId === highlight ? "row-mine" : ""}>
              <td className="num">{r.rank || "－"}</td>
              <td className="team-cell">
                {name(r.teamId)}
                {r.rank === 0 && <span className="muted small block">オープン参加</span>}
              </td>
              <td className="num">{r.played}</td>
              <td className="num">{r.won}</td>
              <td className="num">{r.drawn}</td>
              <td className="num">{r.lost}</td>
              <td className="num">{r.goalsFor}</td>
              <td className="num">{r.goalsAgainst}</td>
              <td className="num">{r.goalDiff > 0 ? `+${r.goalDiff}` : r.goalDiff}</td>
              <td className="num strong">{r.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint pad-x">勝ち2・引き分け1・負け0。勝ち点が同じときは、①当該チーム同士の勝ち点 ②当該チーム同士の得失点差 ③全試合の得失点差 ④総得点 の順で比べます。確定した試合だけを数えます。
        {rows.some((r) => r.rank === 0) && "オープン参加のチームは順位をつけず、その試合はほかのチームの成績に含めません。"}
      </p>
    </div>
  );
}

/** 日付ごとにまとめた試合の一覧 */
export function MatchList({
  matches,
  name,
  highlight,
  showUnconfirmed,
  action,
  downloads,
}: {
  matches: Match[];
  name: (id: string) => string;
  highlight?: string;
  showUnconfirmed?: boolean;
  action?: (m: Match) => ReactNode;
  /** 確定した試合に「ランニングスコア（PDF）」のダウンロードボタンを出す */
  downloads?: boolean;
}) {
  const store = useStore();
  if (matches.length === 0) return <p className="muted">試合はまだ登録されていません。</p>;
  const days: { day: string; list: Match[] }[] = [];
  for (const m of matches) {
    const day = matchDay(m.startsAt);
    const last = days[days.length - 1];
    if (last && last.day === day) last.list.push(m);
    else days.push({ day, list: [m] });
  }
  return (
    <div className="match-days">
      {days.map(({ day, list }) => (
        <div key={day} className="match-day">
          <h4 className="date-head">{day}</h4>
          <ul className="match-list">
            {list.map((m) => {
              const sc = showUnconfirmed || m.confirmedAt ? scoreText(m) : null;
              return (
                <li key={m.id} className={"match-row" + (m.status === "cancelled" ? " off" : "")}>
                  <div className="match-meta muted small">
                    {matchTime(m.startsAt)}
                    {m.venue && `　${m.venue}`}
                    {m.round != null && `　第${m.round}節`}
                    {m.matchNo && `　No.${m.matchNo}`}
                  </div>
                  <div className="match-main">
                    <span className={"team home" + (m.homeTeamId === highlight ? " mine" : "")}>{name(m.homeTeamId)}</span>
                    <span className="score">
                      {sc ? sc.main : "vs"}
                      {sc?.half && <small className="block muted">{sc.half}</small>}
                    </span>
                    <span className={"team away" + (m.awayTeamId === highlight ? " mine" : "")}>{name(m.awayTeamId)}</span>
                  </div>
                  <div className="match-foot">
                    <StatusChip m={m} showUnconfirmed={showUnconfirmed} />
                    {m.note && <span className="muted small">{m.note}</span>}
                    {downloads && m.confirmedAt && m.recordStatus === "completed" && (
                      <ActionButton className="btn small-btn" onClick={() => downloadRunningScorePdf(store, m.id)} busyLabel="作成中…">
                        ランニングスコア（PDF）
                      </ActionButton>
                    )}
                    {action && <span className="match-action">{action(m)}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** 部ごとの順位表（その部のチーム＋その部の試合に出ているチーム） */
function divisionStandings(divisionId: string, teams: TeamName[], matches: Match[]) {
  const list = matches.filter((m) => m.divisionId === divisionId);
  const ids = new Set(teams.filter((t) => t.divisionId === divisionId).map((t) => t.id));
  list.forEach((m) => {
    ids.add(m.homeTeamId);
    ids.add(m.awayTeamId);
  });
  const open = new Set(teams.filter((t) => t.open).map((t) => t.id));
  return { rows: computeStandings([...ids], list, open), matches: list };
}

// ---------------------------------------------------------------------
// 公開ページ（ログインなし）
// ---------------------------------------------------------------------
export function PublicPage({ tournamentId }: { tournamentId: string }) {
  const store = useStore();
  const [data, setData] = useState<PublicLeague | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [div, setDiv] = useState<string>("");
  useEffect(() => {
    store
      .publicLeague(tournamentId)
      .then((d) => {
        setData(d);
        if (d && d.divisions.length) setDiv((cur) => cur || d.divisions[0].id);
      })
      .catch((e) => setError(toMessage(e)));
  }, [store, tournamentId]);

  if (error) return <PublicFrame><p className="msg-error">{error}</p></PublicFrame>;
  if (data === undefined) return <PublicFrame><p className="muted">読み込み中…</p></PublicFrame>;
  if (data === null) return <PublicFrame><p>この大会の日程・結果は、まだ公開されていません。</p></PublicFrame>;
  const name = (id: string) => data.teams.find((t) => t.id === id)?.name ?? "";
  const { rows, matches } = divisionStandings(div, data.teams, data.matches);
  return (
    <PublicFrame title={data.name}>
      <nav className="div-tabs" aria-label="部の切り替え">
        {data.divisions.map((d) => (
          <button key={d.id} type="button" className={d.id === div ? "on" : ""} onClick={() => setDiv(d.id)}>
            {d.name}
          </button>
        ))}
      </nav>
      <section className="card flush">
        <h3 className="pad">順位表</h3>
        <StandingsTable rows={rows} name={name} />
      </section>
      <section className="card">
        <h3>日程・結果</h3>
        <MatchList matches={matches} name={name} downloads />
      </section>
      <PlayerStatsView players={data.players} name={name} divisionId={div} />
      <p className="hint center-text">スコアと個人成績は、主催者が確定した試合だけを表示しています。</p>
    </PublicFrame>
  );
}

function PublicFrame({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <p className="event">{title ?? "大会の日程・結果"}</p>
          <p className="uni">日程・結果・順位表（公開ページ）</p>
        </div>
      </header>
      <main className="container stack">{children}</main>
    </>
  );
}

// ---------------------------------------------------------------------
// チーム：試合とメンバー提出
// ---------------------------------------------------------------------
export function TeamMatches({ team }: { team: Team }) {
  const store = useStore();
  const s = store.settings();
  const g = team.gender;
  const mine = store.matches().filter((m) => m.homeTeamId === team.id || m.awayTeamId === team.id);
  const name = (id: string) => store.teamLabel(id);
  const division = store.division(team.divisionId);
  const { rows } = division ? divisionStandings(division.id, store.teamNames(), store.matches()) : { rows: [] as StandingRow[] };
  const stats = usePlayerStats();
  return (
    <div className="stack">
      <section className="card">
        <h3>自チームの試合</h3>
        <p className="hint">
          試合ごとに、ベンチに入る選手・役員と主将を選んで提出してください。締切は<strong>試合開始の{s.lineupDeadlineMinutes}分前</strong>です。
          締切までは何度でも出し直せます。
        </p>
        <MatchList
          matches={mine}
          name={name}
          highlight={team.id}
          downloads
          action={(m) => {
            const sub = store.lineupSubmission(m.id, team.id);
            const open = lineupOpen(m, s.lineupDeadlineMinutes);
            if (m.status === "cancelled") return null;
            return (
              <span className="row center">
                {sub ? <span className="badge okb">メンバー提出済</span> : open ? <span className="badge err">メンバー未提出</span> : <span className="badge pay-unpaid">メンバー未提出</span>}
                <a className={"btn small-btn" + (open && !sub ? " primary" : "")} href={href(g, "lineup", m.id)}>
                  {open ? (sub ? "メンバーを変更" : "メンバーを提出") : "メンバー表を見る"}
                </a>
              </span>
            );
          }}
        />
      </section>
      {division && (
        <section className="card flush">
          <h3 className="pad">{division.name} 順位表</h3>
          <StandingsTable rows={rows} name={name} highlight={team.id} />
        </section>
      )}
      {division && stats && <PlayerStatsView players={stats} name={name} divisionId={division.id} />}
    </div>
  );
}

/** 試合ごとのメンバーの選択・提出（チーム。主催者が代わりに出すときも使う） */
export function LineupPage({ team, matchId, asOffice = false }: { team: Team; matchId: string; asOffice?: boolean }) {
  const store = useStore();
  const s = store.settings();
  const m = store.match(matchId);
  const members = store.members(team.id);
  const saved = store.lineup(matchId, team.id);
  const sub = store.lineupSubmission(matchId, team.id);
  const [selected, setSelected] = useState<string[]>(() => saved.map((l) => l.entryId));
  const [captain, setCaptain] = useState<string | null>(() => saved.find((l) => l.isCaptain)?.entryId ?? null);
  const [done, setDone] = useState(false);
  if (!m || (m.homeTeamId !== team.id && m.awayTeamId !== team.id)) return <p className="card">この試合は見つかりませんでした。</p>;

  const open = lineupOpen(m, s.lineupDeadlineMinutes);
  const editable = open || asOffice;
  const players = members.filter((x) => x.kind === "player" && x.isEntry).sort((a, b) => (a.number ?? 999) - (b.number ?? 999));
  const staff = members.filter((x) => x.kind === "staff");
  const errors = lineupErrors(members, selected, captain, s);
  const toggle = (id: string, on: boolean) => {
    setDone(false);
    setSelected(on ? [...selected, id] : selected.filter((x) => x !== id));
    if (!on && captain === id) setCaptain(null);
  };
  const nPlayers = selected.filter((id) => players.some((p) => p.id === id)).length;
  const nStaff = selected.filter((id) => staff.some((p) => p.id === id)).length;
  const opponent = store.teamLabel(m.homeTeamId === team.id ? m.awayTeamId : m.homeTeamId);
  const deadline = lineupDeadline(m, s.lineupDeadlineMinutes);

  return (
    <div className="stack">
      <section className="card">
        <p className="strong">
          {matchDay(m.startsAt)} {matchTime(m.startsAt)}　{m.venue}
        </p>
        <p>
          {store.teamLabel(team.id)} 対 {opponent}
          {m.round != null && <span className="muted">（第{m.round}節）</span>}
        </p>
        <p className="small">
          提出の締切：{deadline ? formatDateTime(deadline.toISOString()) : "日程未定"}
          {sub && <>　／　最終提出：{formatDateTime(sub.submittedAt)}</>}
        </p>
        {!open && !asOffice && <p className="notice">締切を過ぎたため変更できません。変更が必要な場合は主催者にご連絡ください。</p>}
        {asOffice && !open && <p className="notice">締切後ですが、主催者として代わりに変更できます。</p>}
      </section>

      {editable ? (
        <section className="card no-print">
          <h3>
            選手 <span className="muted small">（{nPlayers}名／上限 {s.limits.benchPlayerMax > 0 ? `${s.limits.benchPlayerMax}名` : "なし"}）</span>
          </h3>
          <div className="table-wrap">
            <table className="grid-table lineup-table">
              <thead>
                <tr><th>ベンチ</th><th>背番号</th><th>氏名</th><th>ポジション</th><th>主将</th></tr>
              </thead>
              <tbody>
                {players.map((p) => {
                  const on = selected.includes(p.id);
                  return (
                    <tr key={p.id} className={on ? "" : "row-off"}>
                      <td><input type="checkbox" aria-label={`${p.name}をベンチに入れる`} checked={on} onChange={(e) => toggle(p.id, e.target.checked)} /></td>
                      <td className="num">{p.number}</td>
                      <td>{p.name}{p.foreignStatus === "foreign" && <span className="badge pay-reported">留学生</span>}</td>
                      <td>{p.position}</td>
                      <td>
                        <input type="radio" name="captain" aria-label={`${p.name}を主将にする`} disabled={!on} checked={captain === p.id} onChange={() => { setCaptain(p.id); setDone(false); }} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="row">
            <button type="button" className="btn small-btn" onClick={() => { setDone(false); setSelected([...new Set([...selected, ...players.slice(0, s.limits.benchPlayerMax || players.length).map((p) => p.id)])]); }}>
              背番号の小さい順に{s.limits.benchPlayerMax || players.length}名を選ぶ
            </button>
            <button type="button" className="btn small-btn" onClick={() => { setDone(false); setSelected(selected.filter((id) => !players.some((p) => p.id === id))); setCaptain(null); }}>
              選手の選択をすべて外す
            </button>
          </div>

          <h3>
            役員 <span className="muted small">（{nStaff}名／上限 {s.limits.benchStaffMax > 0 ? `${s.limits.benchStaffMax}名` : "なし"}）</span>
          </h3>
          <p className="hint">選んだ順に、公式記録用紙の役員記号 A・B・C… が付きます。</p>
          {staff.map((p) => {
            const idx = selected.filter((id) => staff.some((x) => x.id === id)).indexOf(p.id);
            return (
              <label key={p.id} className="check">
                <input type="checkbox" checked={selected.includes(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
                <span>
                  {idx >= 0 && <strong>{String.fromCharCode(65 + idx)}　</strong>}
                  {p.name}
                  <span className="muted small">　{p.title || ""}</span>
                </span>
              </label>
            );
          })}

          {errors.length > 0 && (
            <ul className="error-list">
              {errors.map((e) => <li key={e}>{e}</li>)}
            </ul>
          )}
          {done && <p className="ok-box">提出しました。締切までは何度でも変更できます。</p>}
          <div className="actions sticky">
            <ActionButton
              disabled={errors.length > 0}
              onClick={async () => {
                // 役員は画面で選んだ順（＝記号の順）に並べて渡す
                const ordered = [...players.filter((p) => selected.includes(p.id)).map((p) => p.id), ...selected.filter((id) => staff.some((x) => x.id === id))];
                await store.submitLineup(matchId, team.id, ordered, captain);
                setDone(true);
              }}
              busyLabel="提出中…"
            >
              {sub ? "メンバーを提出し直す" : "メンバーを提出する"}
            </ActionButton>
          </div>
        </section>
      ) : null}

      {sub && <LineupSheet matchId={matchId} team={team} />}
    </div>
  );
}

/** 提出済みのメンバー表（印刷用） */
export function LineupSheet({ matchId, team }: { matchId: string; team: Team }) {
  const store = useStore();
  const lineup = store.lineup(matchId, team.id);
  const sub = store.lineupSubmission(matchId, team.id);
  const m = store.match(matchId);
  const members = new Map(store.members(team.id).map((x) => [x.id, x] as [string, Member]));
  const players = lineup.map((l) => ({ l, p: members.get(l.entryId) })).filter((x) => x.p?.kind === "player").sort((a, b) => (a.p!.number ?? 999) - (b.p!.number ?? 999));
  const staff = lineup.map((l) => ({ l, p: members.get(l.entryId) })).filter((x) => x.p?.kind === "staff").sort((a, b) => a.l.officerLetter.localeCompare(b.l.officerLetter));
  return (
    <section className="card sheet lineup-sheet">
      <div className="status-row">
        <h3>{store.teamLabel(team.id)} メンバー表</h3>
        <button type="button" className="btn small-btn no-print" onClick={() => window.print()}>印刷する</button>
      </div>
      {m && (
        <p className="small">
          {matchDay(m.startsAt)} {matchTime(m.startsAt)}　{m.venue}　{store.teamLabel(m.homeTeamId)} 対 {store.teamLabel(m.awayTeamId)}
        </p>
      )}
      {!sub ? (
        <p className="muted">まだ提出されていません。</p>
      ) : (
        <>
          <p className="muted small">提出：{formatDateTime(sub.submittedAt)}</p>
          <table className="grid-table">
            <thead>
              <tr><th>背番号</th><th>氏名</th><th>ポジション</th><th></th></tr>
            </thead>
            <tbody>
              {players.map(({ l, p }) => (
                <tr key={l.entryId}>
                  <td className="num">{p!.number}</td>
                  <td>{p!.name}</td>
                  <td>{p!.position}</td>
                  <td>{l.isCaptain && <strong>主将</strong>}</td>
                </tr>
              ))}
              {staff.map(({ l, p }) => (
                <tr key={l.entryId}>
                  <td className="num">{l.officerLetter}</td>
                  <td>{p!.name}</td>
                  <td>{p!.title || "役員"}</td>
                  <td></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small">選手 {players.length}名・役員 {staff.length}名</p>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------
// 主催者：日程の管理・結果入力
// ---------------------------------------------------------------------
export function OfficeMatches() {
  const store = useStore();
  const divisions = store.divisions();
  const [div, setDiv] = useState(divisions[0]?.id ?? "");
  const [panel, setPanel] = useState<"" | "add" | "auto" | "paste">("");
  const teams = store.teamNames().filter((t) => t.divisionId === div);
  const name = (id: string) => store.teamLabel(id);
  const all = store.matches();
  const { rows, matches } = divisionStandings(div, store.teamNames(), all);
  const unconfirmed = matches.filter((m) => (m.status === "finished" || m.status === "forfeit") && !m.confirmedAt).length;
  const stats = usePlayerStats();
  const d = store.division(div);

  if (divisions.length === 0) return <p className="card">この大会には部がありません。</p>;
  return (
    <div className="stack">
      <nav className="div-tabs" aria-label="部の切り替え">
        {divisions.map((x) => (
          <button key={x.id} type="button" className={x.id === div ? "on" : ""} onClick={() => { setDiv(x.id); setPanel(""); }}>
            {x.name}
            <small> {all.filter((m) => m.divisionId === x.id).length}試合</small>
          </button>
        ))}
      </nav>

      <section className="card stack">
        <div className="status-row">
          <h3>{d?.name}（{GENDER_LABEL[d?.gender ?? "men"]}）の日程</h3>
          {unconfirmed > 0 && <span className="badge pay-reported">未確定の結果 {unconfirmed}件</span>}
        </div>
        <p className="hint">
          チームは、申込を始めて部が決まったものだけが選べます（いま {teams.length}チーム）。結果を入力して「確定」すると、順位表と公開ページに反映されます。
        </p>
        <div className="row">
          <button type="button" className={"btn" + (panel === "add" ? " primary" : "")} onClick={() => setPanel(panel === "add" ? "" : "add")}>試合を1つ追加</button>
          <button type="button" className={"btn" + (panel === "auto" ? " primary" : "")} onClick={() => setPanel(panel === "auto" ? "" : "auto")}>総当たりで自動作成</button>
          <button type="button" className={"btn" + (panel === "paste" ? " primary" : "")} onClick={() => setPanel(panel === "paste" ? "" : "paste")}>Excelから貼り付け</button>
        </div>
        {panel === "add" && <MatchEditor divisionId={div} teams={teams} onDone={() => setPanel("")} />}
        {panel === "auto" && <AutoSchedule divisionId={div} teams={teams} existing={matches.length} onDone={() => setPanel("")} />}
        {panel === "paste" && <PasteSchedule divisionId={div} teams={teams} onDone={() => setPanel("")} />}
      </section>

      <section className="card">
        <MatchList matches={matches} name={name} showUnconfirmed downloads action={(m) => <OfficeMatchActions match={m} teams={teams} />} />
      </section>

      <section className="card flush">
        <h3 className="pad">{d?.name} 順位表</h3>
        <StandingsTable rows={rows} name={name} />
      </section>
      {stats && <PlayerStatsView players={stats} name={name} divisionId={div} />}
    </div>
  );
}

function OfficeMatchActions({ match, teams }: { match: Match; teams: TeamName[] }) {
  const store = useStore();
  const [mode, setMode] = useState<"" | "edit" | "result" | "scorer">("");
  const scorerNames = match.scorerEmails.map((e) => store.allMemberships().find((x) => x.email === e && x.role === "scorer")?.displayName || e);
  return (
    <span className="office-actions">
      <span className="row center">
        <span className={"badge " + recordBadge(match)}>記録：{match.confirmedAt && match.recordStatus === "completed" ? "確定済み" : RECORD_STATUS_LABEL[match.recordStatus]}</span>
        <span className="muted small">記録員：{scorerNames.length ? scorerNames.join("・") : "未定"}</span>
      </span>
      <span className="row">
        <button type="button" className="btn small-btn" onClick={() => setMode(mode === "scorer" ? "" : "scorer")}>記録員</button>
        <a className={"btn small-btn" + (match.recordStatus === "completed" && !match.confirmedAt ? " primary" : "")} href={href("office", "record", match.id)}>公式記録</a>
        <button type="button" className="btn small-btn" onClick={() => setMode(mode === "result" ? "" : "result")}>結果</button>
        <button type="button" className="btn small-btn" onClick={() => setMode(mode === "edit" ? "" : "edit")}>日程を編集</button>
        <a className="btn small-btn" href={href("office", "match", match.id)}>メンバー表</a>
      </span>
      {mode === "scorer" && <ScorerAssign match={match} onDone={() => setMode("")} />}
      {mode === "edit" && <MatchEditor divisionId={match.divisionId ?? ""} teams={teams} match={match} onDone={() => setMode("")} />}
      {mode === "result" && <ResultEditor match={match} onDone={() => setMode("")} />}
    </span>
  );
}

function blankInput(divisionId: string): MatchInput {
  return {
    divisionId, round: null, matchNo: "", startsAt: null, venue: "", homeTeamId: "", awayTeamId: "",
    status: "scheduled", homeFirst: null, awayFirst: null, homeScore: null, awayScore: null, note: "",
  };
}
function inputOf(m: Match): MatchInput {
  return {
    id: m.id, divisionId: m.divisionId, round: m.round, matchNo: m.matchNo, startsAt: m.startsAt, venue: m.venue,
    homeTeamId: m.homeTeamId, awayTeamId: m.awayTeamId, status: m.status, homeFirst: m.homeFirst, awayFirst: m.awayFirst,
    homeScore: m.homeScore, awayScore: m.awayScore, note: m.note,
  };
}

/** 試合の追加・日程の編集 */
function MatchEditor({ divisionId, teams, match, onDone }: { divisionId: string; teams: TeamName[]; match?: Match; onDone: () => void }) {
  const store = useStore();
  const [v, setV] = useState<MatchInput>(match ? inputOf(match) : blankInput(divisionId));
  const [date, setDate] = useState(dateInput(match?.startsAt ?? null));
  const [time, setTime] = useState(timeInput(match?.startsAt ?? null));
  const options = useMemo(() => {
    const list = [...teams];
    for (const id of [match?.homeTeamId, match?.awayTeamId]) if (id && !list.some((t) => t.id === id)) list.push({ id, name: store.teamLabel(id), gender: "men", divisionId: null });
    return list;
  }, [teams, match, store]);
  const sel = (id: string, value: string, set: (x: string) => void, label: string) => (
    <Field label={label}>
      <select id={id} value={value} onChange={(e) => set(e.target.value)}>
        <option value="">選択してください</option>
        {options.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
    </Field>
  );
  return (
    <div className="editor-box stack">
      <div className="grid2">
        <Field label="日付"><input id="match-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="開始時刻"><input id="match-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
      </div>
      <Field label="会場"><input id="match-venue" value={v.venue} onChange={(e) => setV({ ...v, venue: e.target.value })} placeholder="例：カメイアリーナ仙台" /></Field>
      <div className="grid2">
        {sel("match-home", v.homeTeamId, (x) => setV({ ...v, homeTeamId: x }), "チーム（左・ホーム）")}
        {sel("match-away", v.awayTeamId, (x) => setV({ ...v, awayTeamId: x }), "チーム（右・アウェイ）")}
      </div>
      <div className="grid3">
        <Field label="節"><input id="match-round" type="number" inputMode="numeric" value={v.round ?? ""} onChange={(e) => setV({ ...v, round: numOrNull(e.target.value) })} /></Field>
        <Field label="試合番号"><input id="match-no" value={v.matchNo} onChange={(e) => setV({ ...v, matchNo: e.target.value })} /></Field>
        <Field label="状態">
          <select id="match-status" value={v.status} onChange={(e) => setV({ ...v, status: e.target.value as MatchStatus })}>
            {(Object.keys(MATCH_STATUS_LABEL) as MatchStatus[]).map((k) => <option key={k} value={k}>{MATCH_STATUS_LABEL[k]}</option>)}
          </select>
        </Field>
      </div>
      <Field label="メモ（公開ページにも出ます）"><input id="match-note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="例：会場変更" /></Field>
      <div className="row">
        <ActionButton
          onClick={async () => {
            await store.saveMatches([{ ...v, startsAt: toIsoJst(date, time) }]);
            onDone();
          }}
          busyLabel="保存中…"
        >
          {match ? "日程を保存" : "試合を追加"}
        </ActionButton>
        <button type="button" className="btn" onClick={onDone}>閉じる</button>
        {match && (
          <ConfirmButton
            label="この試合を削除"
            question="この試合と、提出されたメンバーを削除します。"
            confirmLabel="削除する"
            onConfirm={async () => {
              await store.deleteMatch(match.id);
              onDone();
            }}
          />
        )}
      </div>
    </div>
  );
}

/** 結果の入力と確定 */
function ResultEditor({ match, onDone }: { match: Match; onDone: () => void }) {
  const store = useStore();
  const [hf, setHf] = useState(match.homeFirst?.toString() ?? "");
  const [af, setAf] = useState(match.awayFirst?.toString() ?? "");
  const [hs, setHs] = useState(match.homeScore?.toString() ?? "");
  const [as, setAs] = useState(match.awayScore?.toString() ?? "");
  const [status, setStatus] = useState<MatchStatus>(match.status === "scheduled" ? "finished" : match.status);
  const [error, setError] = useState<string | null>(null);
  const home = store.teamLabel(match.homeTeamId);
  const away = store.teamLabel(match.awayTeamId);
  if (match.confirmedAt)
    return (
      <div className="editor-box stack">
        <p className="ok-box">確定済み（{formatDateTime(match.confirmedAt)}）。順位表と公開ページに反映されています。</p>
        <p className="hint">直す場合は、いったん確定を取り消してから入力し直してください。</p>
        <div className="row">
          <ConfirmButton
            className="btn"
            label="確定を取り消す"
            question="確定を取り消すと、公開ページのスコアが消え、順位表からも外れます。"
            confirmLabel="取り消す"
            onConfirm={async () => {
              try {
                await store.confirmMatch(match.id, false);
              } catch (e) {
                setError(toMessage(e));
              }
            }}
          />
          <button type="button" className="btn" onClick={onDone}>閉じる</button>
        </div>
        {error && <p className="msg-error">{error}</p>}
      </div>
    );
  const scoreInput = (id: string, label: string, value: string, set: (x: string) => void) => (
    <input id={id} aria-label={label} className="num-input" type="number" inputMode="numeric" min={0} value={value} onChange={(e) => set(e.target.value)} />
  );
  const halfBad = hf !== "" && af !== "" && hs !== "" && as !== "" && (Number(hf) > Number(hs) || Number(af) > Number(as));
  return (
    <div className="editor-box stack">
      <table className="result-table">
        <thead>
          <tr><th></th><th>前半</th><th>最終</th></tr>
        </thead>
        <tbody>
          <tr><th>{home}</th><td>{scoreInput("res-hf", `${home}の前半`, hf, setHf)}</td><td>{scoreInput("res-hs", `${home}の最終得点`, hs, setHs)}</td></tr>
          <tr><th>{away}</th><td>{scoreInput("res-af", `${away}の前半`, af, setAf)}</td><td>{scoreInput("res-as", `${away}の最終得点`, as, setAs)}</td></tr>
        </tbody>
      </table>
      <Field label="状態">
        <select id="res-status" value={status} onChange={(e) => setStatus(e.target.value as MatchStatus)}>
          {(Object.keys(MATCH_STATUS_LABEL) as MatchStatus[]).map((k) => <option key={k} value={k}>{MATCH_STATUS_LABEL[k]}</option>)}
        </select>
      </Field>
      {halfBad && <p className="msg-error">前半の得点が最終得点より大きくなっています。</p>}
      <div className="row">
        <ActionButton
          className="btn"
          disabled={halfBad}
          onClick={async () => {
            await store.saveMatches([{ ...inputOf(match), status, homeFirst: numOrNull(hf), awayFirst: numOrNull(af), homeScore: numOrNull(hs), awayScore: numOrNull(as) }]);
          }}
          busyLabel="保存中…"
        >
          結果を保存（未確定）
        </ActionButton>
        <ActionButton
          disabled={halfBad || hs === "" || as === ""}
          onClick={async () => {
            await store.saveMatches([{ ...inputOf(match), status, homeFirst: numOrNull(hf), awayFirst: numOrNull(af), homeScore: numOrNull(hs), awayScore: numOrNull(as) }]);
            await store.confirmMatch(match.id, true);
          }}
          busyLabel="確定中…"
        >
          保存して確定する
        </ActionButton>
        <button type="button" className="btn" onClick={onDone}>閉じる</button>
      </div>
      <p className="hint">「確定」すると順位表と公開ページに反映されます。記録用紙と見比べてから確定してください。</p>
    </div>
  );
}

/** 総当たりの組み合わせを自動で作る（日時・会場はあとから編集） */
function AutoSchedule({ divisionId, teams, existing, onDone }: { divisionId: string; teams: TeamName[]; existing: number; onDone: () => void }) {
  const store = useStore();
  const [legs, setLegs] = useState(1);
  const plan = roundRobin(teams.map((t) => t.id), legs);
  const name = (id: string) => store.teamLabel(id);
  if (teams.length < 2) return <p className="notice">チームが2つ以上そろってから使えます（いま {teams.length}チーム）。</p>;
  return (
    <div className="editor-box stack">
      <Field label="回数">
        <select id="auto-legs" value={legs} onChange={(e) => setLegs(Number(e.target.value))}>
          <option value={1}>1回戦総当たり</option>
          <option value={2}>2回戦総当たり（ホーム・アウェイ入れ替え）</option>
        </select>
      </Field>
      <p className="small">{teams.length}チーム → {plan.length}節・{plan.flat().length}試合を作ります。日時と会場は、作ったあとで各試合の「日程を編集」から入れてください。</p>
      <ol className="auto-plan small">
        {plan.map((pairs, i) => (
          <li key={i}>第{i + 1}節：{pairs.map(([h, a]) => `${name(h)} - ${name(a)}`).join("／")}</li>
        ))}
      </ol>
      {existing > 0 && <p className="notice">この部にはすでに {existing}試合 登録されています。自動作成すると、その試合に追加されます。</p>}
      <div className="row">
        <ActionButton
          onClick={async () => {
            let no = 0;
            await store.saveMatches(plan.flatMap((pairs, r) => pairs.map(([h, a]) => ({ ...blankInput(divisionId), round: r + 1, matchNo: String(++no), homeTeamId: h, awayTeamId: a }))));
            onDone();
          }}
          busyLabel="作成中…"
        >
          {plan.flat().length}試合を作成する
        </ActionButton>
        <button type="button" className="btn" onClick={onDone}>閉じる</button>
      </div>
    </div>
  );
}

/** Excel から日程を貼り付けて登録 */
function PasteSchedule({ divisionId, teams, onDone }: { divisionId: string; teams: TeamName[]; onDone: () => void }) {
  const store = useStore();
  const [text, setText] = useState("");
  const find = (n: string) => {
    const key = n.replace(/\s/g, "");
    if (!key) return null;
    const exact = teams.find((t) => t.name.replace(/\s/g, "") === key);
    if (exact) return exact.id;
    const partial = teams.filter((t) => t.name.includes(key) || key.includes(t.name));
    return partial.length === 1 ? partial[0].id : null;
  };
  const rows = text.trim() ? parseSchedule(text, find) : [];
  const bad = rows.filter((r) => r.errors.length);
  return (
    <div className="editor-box stack">
      <p className="small">
        Excelで、1行に1試合を「日付・開始時刻・会場・チーム（左）・チーム（右）・節・試合番号」の順に並べ、その範囲をコピーして下に貼り付けてください（節・試合番号は省略できます）。
      </p>
      <pre className="sample small">2027/5/12	10:00	カメイアリーナ仙台	東北学院大学	仙台大学	1	1</pre>
      <textarea id="paste-schedule" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="ここに貼り付け" />
      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="grid-table">
            <thead>
              <tr><th>行</th><th>日時</th><th>会場</th><th>対戦</th><th>確認</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.line} className={r.errors.length ? "row-error" : ""}>
                  <td>{r.line}</td>
                  <td>{r.startsAt ? `${matchDay(r.startsAt)} ${matchTime(r.startsAt)}` : "—"}</td>
                  <td>{r.venue}</td>
                  <td>{r.homeTeamId ? store.teamLabel(r.homeTeamId) : "？"} - {r.awayTeamId ? store.teamLabel(r.awayTeamId) : "？"}</td>
                  <td className="wrap">{r.errors.length ? <span className="msg-error">{r.errors.join("。")}</span> : "OK"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row">
        <ActionButton
          disabled={rows.length === 0 || bad.length > 0}
          onClick={async () => {
            await store.saveMatches(
              rows.map((r) => ({ ...blankInput(divisionId), startsAt: r.startsAt, venue: r.venue, homeTeamId: r.homeTeamId!, awayTeamId: r.awayTeamId!, round: r.round, matchNo: r.matchNo })),
            );
            onDone();
          }}
          busyLabel="登録中…"
        >
          {rows.length}試合を登録する
        </ActionButton>
        <button type="button" className="btn" onClick={onDone}>閉じる</button>
      </div>
      {bad.length > 0 && <p className="msg-error">赤い行を直してから登録してください（{bad.length}行）。</p>}
    </div>
  );
}

/** 主催者：1試合の両チームのメンバー表 */
export function OfficeMatchDetail({ matchId }: { matchId: string }) {
  const store = useStore();
  const m = store.match(matchId);
  if (!m) return <p className="card">この試合は見つかりませんでした。</p>;
  const sc = scoreText(m);
  return (
    <div className="stack">
      <section className="card">
        <p className="strong">
          {matchDay(m.startsAt)} {matchTime(m.startsAt)}　{m.venue}
          {m.round != null && `　第${m.round}節`}
          {m.matchNo && `　No.${m.matchNo}`}
        </p>
        <p className="match-title">
          {store.teamLabel(m.homeTeamId)} <span className="score">{sc ? sc.main : "vs"}</span> {store.teamLabel(m.awayTeamId)}
        </p>
        <p className="small muted">
          状態：{MATCH_STATUS_LABEL[m.status]}
          {m.confirmedAt ? "（確定済み）" : sc ? "（未確定）" : ""}
        </p>
      </section>
      {[m.homeTeamId, m.awayTeamId].map((tid) => {
        const team = store.team(tid);
        if (!team) return <p key={tid} className="card">{store.teamLabel(tid)}の情報を読み込めませんでした。</p>;
        return [
          <LineupSheet key={tid} matchId={m.id} team={team} />,
          <div key={tid + "-edit"} className="no-print">
            <a className="btn small-btn" href={href("office", "lineup", m.id, tid)}>{store.teamLabel(tid)}のメンバーを代わりに提出・修正</a>
          </div>,
        ];
      })}
    </div>
  );
}
