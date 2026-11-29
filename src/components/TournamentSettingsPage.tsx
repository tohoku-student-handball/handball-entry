"use client";
import { useState } from "react";
import { useStore, type TournamentPatch } from "@/lib/store";
import { FEATURE_LABEL, TOURNAMENT_KIND_LABEL, type Features } from "@/lib/types";
import { Field } from "./Field";
import { go } from "./router";
import { BankForm } from "./BankForm";
import { ActionButton } from "./ui";

const LIMIT_LABEL: Record<keyof TournamentPatch["limits"], string> = {
  playerEntryMax: "エントリー選手の上限",
  staffMax: "役員の上限",
  benchPlayerMax: "ベンチ登録（選手）の上限",
  benchStaffMax: "ベンチ登録（役員）の上限",
  foreignEntryMax: "留学生エントリーの上限",
  foreignGameEntryMax: "留学生ゲームエントリーの上限",
  numberMin: "背番号の最小",
  numberMax: "背番号の最大",
};
const FEE_LABEL: Record<"entry" | "insurancePerPerson" | "sponsorUniform", string> = {
  entry: "参加料（1チーム・円）",
  insurancePerPerson: "傷害保険料（1名・円）",
  sponsorUniform: "協賛企業名入りユニフォームの費用（円）",
};

/** 日本時間の "YYYY-MM-DDTHH:mm"（日時入力欄用） */
function toLocalInput(iso: string) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return d.toISOString().slice(0, 16);
}

/** 公開ページのURL（このシステムのURL＋#public--大会ID） */
export function publicUrl(tournamentId: string) {
  if (typeof window === "undefined") return "";
  return `${window.location.origin}${window.location.pathname}#public--${tournamentId}`;
}

/** A-2 大会の設定（主催者が画面から変更。プログラムの変更は不要） */
export function TournamentSettingsPage() {
  const store = useStore();
  const tour = store.tournament();
  const s = store.settings();
  const [p, setP] = useState<TournamentPatch>({
    name: tour.name,
    shortName: tour.shortName,
    startDate: s.startDate,
    entryDeadlineAt: s.entryDeadlineAt,
    limits: { ...s.limits },
    fees: { ...s.fees },
    agreementText: s.agreementText,
    lateAddUntil: s.lateAddUntil,
    paymentDeadline: s.paymentDeadline,
    lineupDeadlineMinutes: s.lineupDeadlineMinutes ?? 30,
    publicPage: !!s.publicPage,
    features: { ...tour.features },
  });
  const [payDeadline, setPayDeadline] = useState(s.paymentDeadline ? toLocalInput(s.paymentDeadline) : "");
  const [deadline, setDeadline] = useState(toLocalInput(s.entryDeadlineAt));
  const [lateAdd, setLateAdd] = useState(s.lateAddUntil ? toLocalInput(s.lateAddUntil) : "");
  const [saved, setSaved] = useState(false);
  const setLimit = (k: keyof TournamentPatch["limits"], v: string) => setP({ ...p, limits: { ...p.limits, [k]: Number(v) } });
  const setFee = (k: keyof typeof FEE_LABEL, v: string) => setP({ ...p, fees: { ...p.fees, [k]: Number(v) } });
  const setFeature = (k: keyof Features, v: boolean) => setP({ ...p, features: { ...p.features, [k]: v } });

  return (
    <form className="stack" onSubmit={(e) => e.preventDefault()}>
      <section className="card">
        <p className="muted small">
          種類：{TOURNAMENT_KIND_LABEL[tour.kind]}／{tour.academicYear}年度／承認：{tour.reviewFlow === "one_step" ? "主催者のみ（1段階）" : "地区学連 → 事務局（2段階）"}
        </p>
        <Field label="大会名">
          <input id="set-name" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />
        </Field>
        <Field label="短い名前（画面の切り替えなどに表示）">
          <input id="set-short" value={p.shortName} onChange={(e) => setP({ ...p, shortName: e.target.value })} />
        </Field>
        <div className="grid2 stack-phone">
          <Field label="大会初日（未成年の判定に使う）">
            <input id="set-start" type="date" value={p.startDate} onChange={(e) => setP({ ...p, startDate: e.target.value })} />
          </Field>
          <Field label="申込締切（日本時間）" hint="この日時を過ぎると、チームは名簿やエントリーを変更できなくなります。">
            <input id="set-deadline" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </Field>
        </div>
        <Field
          label="新規登録選手を追加できる期限（日本時間）"
          hint="提出後でも、この日時までは新規登録選手だけを追加できます（背番号の変更・削除はできません）。東北学生リーグの春季は代表者会議の開始時刻。空にすると追加できません。"
        >
          <input id="set-late-add" type="datetime-local" value={lateAdd} onChange={(e) => setLateAdd(e.target.value)} />
        </Field>
        <Field label="参加費の振込締切（日本時間）">
          <input id="set-pay-deadline" type="datetime-local" value={payDeadline} onChange={(e) => setPayDeadline(e.target.value)} />
        </Field>
      </section>

      <section className="card">
        <h3>人数の上限</h3>
        <p className="hint">「0」にした項目は<strong>制限なし</strong>になります（例：東北学生リーグの選手数）。</p>
        <div className="grid2">
          {(Object.keys(LIMIT_LABEL) as (keyof TournamentPatch["limits"])[]).map((k) => (
            <Field key={k} label={LIMIT_LABEL[k]}>
              <input id={`set-limit-${k}`} type="number" inputMode="numeric" value={p.limits[k]} onChange={(e) => setLimit(k, e.target.value)} />
            </Field>
          ))}
        </div>
      </section>

      <section className="card">
        <h3>金額</h3>
        <div className="grid2">
          {(Object.keys(FEE_LABEL) as (keyof typeof FEE_LABEL)[]).map((k) => (
            <Field key={k} label={FEE_LABEL[k]}>
              <input id={`set-fee-${k}`} type="number" inputMode="numeric" value={p.fees[k]} onChange={(e) => setFee(k, e.target.value)} />
            </Field>
          ))}
        </div>
        <Field label="協賛企業名入りユニフォームの費用の数え方">
          <select id="set-sponsor-mode" value={p.fees.sponsorMode} onChange={(e) => setP({ ...p, fees: { ...p.fees, sponsorMode: e.target.value as "per_kind" | "per_tournament" } })}>
            <option value="per_kind">1着種ごと（全日本など）</option>
            <option value="per_tournament">1着種でも該当すれば1大会あたり定額（東北学生リーグなど）</option>
          </select>
        </Field>
      </section>

      {store.divisions().length > 0 && (
        <section className="card">
          <h3>部ごとの参加料</h3>
          <p className="hint">空欄の部は、上の「参加料（1チーム）」を使います。部ごとに金額が違う場合だけ入力してください。</p>
          {store.divisions().map((d) => (
            <DivisionFee key={d.id} id={d.id} name={d.name} fee={d.entryFee} />
          ))}
        </section>
      )}

      <section className="card stack">
        <h3>振込先口座</h3>
        <p className="hint">
          {tour.reviewFlow === "two_step"
            ? "全日本では、各チームは所属地区の地区学連の口座に振り込みます。地区学連も自分の地区の口座を登録できます。"
            : "チームはこの口座に参加費を振り込みます。"}
        </p>
        {store.regions().map((r) => (
          <BankForm key={r.id} region={r} title={store.regions().length > 1 ? `${r.name}地区` : undefined} />
        ))}
      </section>

      <section className="card">
        <h3>提出前の同意事項</h3>
        <Field label="同意してもらう内容" hint="ここに書いた内容が提出画面に表示され、チームが同意のチェックを入れないと提出できません。空にすると同意欄は出ません。">
          <textarea id="set-agreement" rows={5} value={p.agreementText} onChange={(e) => setP({ ...p, agreementText: e.target.value })} />
        </Field>
      </section>

      {p.features.matches && (
        <section className="card">
          <h3>試合とメンバー提出・公開ページ</h3>
          <Field label="試合ごとのメンバー提出の締切（試合開始の何分前まで）" hint="この時刻を過ぎると、チームはメンバーを変更できません（主催者は代わりに変更できます）。">
            <input id="set-lineup-deadline" type="number" inputMode="numeric" min={0} value={p.lineupDeadlineMinutes} onChange={(e) => setP({ ...p, lineupDeadlineMinutes: Number(e.target.value) })} />
          </Field>
          <label className="check">
            <input id="set-public" type="checkbox" checked={p.publicPage} onChange={(e) => setP({ ...p, publicPage: e.target.checked })} />
            <span>日程・結果・順位表を、ログインなしで見られる公開ページに出す</span>
          </label>
          <p className="hint">
            公開ページには、大会名・部・大学名・日程・会場と、<strong>主催者が「確定」したスコアだけ</strong>が出ます。選手の名前などの個人情報は出ません。
          </p>
          {p.publicPage && (
            <p className="small">
              公開ページのURL：<a href={publicUrl(tour.id)} target="_blank" rel="noreferrer" className="break">{publicUrl(tour.id)}</a>
            </p>
          )}
        </section>
      )}

      <section className="card">
        <h3>この大会で使う機能</h3>
        {(Object.keys(FEATURE_LABEL) as (keyof Features)[]).map((k) => (
          <label key={k} className="check">
            <input type="checkbox" checked={p.features[k]} onChange={(e) => setFeature(k, e.target.checked)} />
            <span>{FEATURE_LABEL[k]}</span>
          </label>
        ))}
        <p className="hint">オフにした機能は、チームの画面に表示されず、入力も必須でなくなります。</p>
      </section>

      {saved && <p className="ok-box">保存しました。</p>}
      <div className="actions sticky">
        <button type="button" className="btn" onClick={() => go("office")}>
          戻る
        </button>
        <ActionButton
          onClick={async () => {
            setSaved(false);
            if (!deadline) throw new Error("申込締切を入力してください。");
            await store.saveTournament({ ...p, entryDeadlineAt: `${deadline}:00+09:00`, lateAddUntil: lateAdd ? `${lateAdd}:00+09:00` : "", paymentDeadline: payDeadline ? `${payDeadline}:00+09:00` : "" });
            setSaved(true);
          }}
          busyLabel="保存中…"
        >
          保存する
        </ActionButton>
      </div>
    </form>
  );
}

function DivisionFee({ id, name, fee }: { id: string; name: string; fee: number | null }) {
  const store = useStore();
  const [v, setV] = useState(fee === null ? "" : String(fee));
  return (
    <div className="row division-fee">
      <span className="late-name">{name}</span>
      <input aria-label={`${name}の参加料`} className="num-input wide-num" type="number" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} placeholder="共通" />
      <ActionButton className="btn" onClick={() => store.saveDivisionFee(id, v.trim() === "" ? null : Number(v))} busyLabel="保存中…">
        保存
      </ActionButton>
    </div>
  );
}
