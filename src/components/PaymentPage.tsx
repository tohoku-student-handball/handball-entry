"use client";
import { useRef, useState } from "react";
import { toMessage, usePhotoUrl, useStore } from "@/lib/store";
import { PAYMENT_STATUS_LABEL, type Team } from "@/lib/types";
import { paymentDiff, transferName } from "@/lib/validation";
import { Field } from "./Field";
import { go } from "./router";
import { ActionButton, bankFor, bankText, formatDateTime, teamFee, yen } from "./ui";

/** 参加費の振込：請求額・振込先・振込名義のルールを表示し、振込を報告する */
export function PaymentPage({ team }: { team: Team }) {
  const store = useStore();
  const s = store.settings();
  const f = store.features();
  const fees = teamFee(store, team);
  const pay = store.payment(team.id);
  const uni = store.university(team.universityId);
  // 男女とも参加する大学かどうかは、参加大学の登録（参加区分）で決める
  const tu = store.tournamentUniversities().find((x) => x.universityId === team.universityId);
  const bothGenders = tu ? tu.men && tu.women : store.teams().filter((t) => t.universityId === team.universityId).length > 1;
  const suggested = transferName(uni?.kana ?? "", team.gender, bothGenders);
  const bank = bankFor(store, team);
  const oneStep = store.tournament().reviewFlow === "one_step";
  const confirmed = pay?.status === "confirmed";

  const [amount, setAmount] = useState(pay?.amountPaid?.toString() ?? String(fees.total));
  const [paidOn, setPaidOn] = useState(pay?.paidOn ?? "");
  const [payer, setPayer] = useState(pay?.payerName || suggested);
  const [receipt, setReceipt] = useState<string | null>(pay?.receiptPath ?? null);
  const [copied, setCopied] = useState(false);
  const diff = paymentDiff(fees.total, amount.trim() === "" ? null : Number(amount));

  return (
    <div className="stack">
      <section className="card">
        <div className="status-row">
          <h3>参加費</h3>
          <span className={"badge pay-" + (pay?.status ?? "unpaid")}>{PAYMENT_STATUS_LABEL[pay?.status ?? "unpaid"]}</span>
        </div>
        <table className="kv">
          <tbody>
            <tr>
              <th>参加料{store.division(team.divisionId) ? `（${store.division(team.divisionId)!.name}）` : ""}</th>
              <td>{yen(fees.entryFee)}</td>
            </tr>
            {f.insurance && (
              <tr>
                <th>傷害保険料</th>
                <td>
                  {yen(s.fees.insurancePerPerson)} × {fees.insured}名 = {yen(fees.insuranceFee)}
                </td>
              </tr>
            )}
            <tr className="total">
              <th>振込額</th>
              <td>{yen(fees.total)}</td>
            </tr>
          </tbody>
        </table>
        {s.paymentDeadline && (
          <p>
            振込締切：<strong>{formatDateTime(s.paymentDeadline)}</strong>
          </p>
        )}
        {f.insurance && <p className="hint">保険料は、エントリーした選手・学生役員の人数で計算しています。エントリーを変えると金額も変わります。</p>}
        {pay?.status === "problem" && (
          <p className="returned-box pad-box">
            <strong>確認者からの連絡：</strong>
            {pay.reviewerNote}
          </p>
        )}
        {confirmed && <p className="ok-box">入金を確認しました（{yen(pay!.amountDue ?? fees.total)}）。</p>}
      </section>

      <section className="card">
        <h3>振込先</h3>
        <p className="bank">{bankText(bank)}</p>
        {!bank?.bank && <p className="hint">振込先が未登録です。{oneStep ? "主催者" : "所属地区の地区学連"}が登録するまでお待ちください。</p>}
        <h3>振込名義のルール</h3>
        <p>
          振込名義は<strong>必ず大学名</strong>にしてください。男子・女子の両方が参加する大学は、末尾に「ダンシ」「ジョシ」を付けます。
        </p>
        <p>
          この大学の振込名義：<strong className="copy-text">{suggested || "（大学のふりがな未登録）"}</strong>
          {suggested && (
            <button
              type="button"
              className="btn link"
              onClick={() =>
                navigator.clipboard
                  ?.writeText(suggested)
                  .then(() => setCopied(true))
                  .catch(() => setCopied(false))
              }
            >
              {copied ? "コピーしました" : "コピー"}
            </button>
          )}
        </p>
      </section>

      <section className="card">
        <h3>振込の報告</h3>
        {confirmed ? (
          <p className="muted">入金確認済みのため、変更できません。</p>
        ) : (
          <form className="stack" onSubmit={(e) => e.preventDefault()}>
            <p className="hint">振り込んだら、振込日・金額・名義を入力し、振込控え（利用明細の写真やPDF）を添えて報告してください。</p>
            <div className="grid2 stack-phone">
              <Field label="振込日" required>
                <input id="pay-date" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
              </Field>
              <Field label="振込額（円）" required>
                <input id="pay-amount" type="number" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </Field>
            </div>
            {diff !== null && diff !== 0 && (
              <p className="msg-warn" role="status">
                請求額（{yen(fees.total)}）より {yen(Math.abs(diff))} {diff < 0 ? "少ない" : "多い"}金額です。
              </p>
            )}
            <Field label="振込名義" required hint="通帳や明細に表示される名義">
              <input id="pay-payer" value={payer} onChange={(e) => setPayer(e.target.value)} />
            </Field>
            <ReceiptUpload teamId={team.id} value={receipt} onChange={setReceipt} />
            <div className="actions">
              <button type="button" className="btn" onClick={() => go(team.gender)}>
                戻る
              </button>
              <ActionButton
                onClick={async () => {
                  const n = Number(amount);
                  if (!paidOn) throw new Error("振込日を入力してください。");
                  if (!amount.trim() || !Number.isInteger(n) || n <= 0) throw new Error("振込額を入力してください。");
                  if (!payer.trim()) throw new Error("振込名義を入力してください。");
                  if (!receipt) throw new Error("振込控え（写真またはPDF）を添付してください。");
                  await store.reportPayment(team.id, { amountPaid: n, paidOn, payerName: payer.trim(), receiptPath: receipt });
                }}
                busyLabel="送信中…"
              >
                {pay && pay.status !== "unpaid" ? "報告し直す" : "振込を報告する"}
              </ActionButton>
            </div>
          </form>
        )}
        {pay && pay.status !== "unpaid" && (
          <p className="small muted">
            報告済み：{pay.paidOn}・{yen(pay.amountPaid ?? 0)}・{pay.payerName}
            {pay.reviewedAt && `／確認：${formatDateTime(pay.reviewedAt)}`}
          </p>
        )}
      </section>
    </div>
  );
}

/** 振込控え（写真またはPDF、10MBまで） */
function ReceiptUpload({ teamId, value, onChange }: { teamId: string; value: string | null; onChange: (path: string) => void }) {
  const store = useStore();
  const ref = useRef<HTMLInputElement>(null);
  const url = usePhotoUrl(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="field">
      <span className="field-label">
        振込控え<span className="req">必須</span>
      </span>
      <div className="row">
        {value ? <span className="badge okb">添付済み</span> : <span className="badge err">未添付</span>}
        {value && url && (
          <a className="btn link" href={url} target="_blank" rel="noreferrer">
            添付した振込控えを開く
          </a>
        )}
      </div>
      <input
        ref={ref}
        type="file"
        accept="image/jpeg,image/png,application/pdf"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          setError(null);
          if (!file) return;
          if (!["image/jpeg", "image/png", "application/pdf"].includes(file.type)) {
            setError("JPEG・PNGの写真か、PDFを選んでください（iPhoneのHEIC形式は使えません）。");
            return;
          }
          if (file.size > 10 * 1024 * 1024) {
            setError("10MB以下のファイルにしてください。");
            return;
          }
          setBusy(true);
          try {
            onChange(await store.putReceipt(teamId, file));
          } catch (err) {
            setError(toMessage(err));
          } finally {
            setBusy(false);
            if (ref.current) ref.current.value = "";
          }
        }}
      />
      <div>
        <button type="button" className="btn" onClick={() => ref.current?.click()} disabled={busy}>
          {busy ? "送信中…" : value ? "振込控えを差し替える" : "振込控えを選ぶ"}
        </button>
      </div>
      {error && <p className="msg-error">{error}</p>}
    </div>
  );
}
