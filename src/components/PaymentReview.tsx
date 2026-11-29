"use client";
import { useState } from "react";
import { usePhotoUrl, useStore } from "@/lib/store";
import { PAYMENT_STATUS_LABEL, type Team } from "@/lib/types";
import { paymentDiff } from "@/lib/validation";
import { Field } from "./Field";
import { ActionButton, formatDateTime, teamFee, yen } from "./ui";

/** 入金の確認（全日本：地区学連・事務局／リーグ：主催者） */
export function PaymentReview({ team }: { team: Team }) {
  const store = useStore();
  const fees = teamFee(store, team);
  const pay = store.payment(team.id);
  const url = usePhotoUrl(pay?.receiptPath ?? null);
  const [note, setNote] = useState("");
  const status = pay?.status ?? "unpaid";
  const diff = paymentDiff(fees.total, pay?.amountPaid ?? null);

  return (
    <section className="card stack">
      <div className="status-row">
        <h3>参加費の入金</h3>
        <span className={"badge pay-" + status}>{PAYMENT_STATUS_LABEL[status]}</span>
      </div>
      <table className="kv left">
        <tbody>
          <tr><th>請求額</th><td>{yen(fees.total)}{fees.insured > 0 && `（参加料 ${yen(fees.entryFee)}＋保険 ${fees.insured}名）`}</td></tr>
          <tr>
            <th>振込の報告</th>
            <td>{pay?.amountPaid != null ? `${pay.paidOn}　${yen(pay.amountPaid)}　名義：${pay.payerName}` : "まだ報告がありません"}</td>
          </tr>
          <tr>
            <th>振込控え</th>
            <td>{url ? <a href={url} target="_blank" rel="noreferrer">振込控えを開く</a> : "なし"}</td>
          </tr>
          {pay?.reviewedAt && <tr><th>確認</th><td>{formatDateTime(pay.reviewedAt)}（{pay.reviewedBy}）{pay.reviewerNote && `：${pay.reviewerNote}`}</td></tr>}
        </tbody>
      </table>
      {diff !== null && diff !== 0 && (
        <p className="returned-box pad-box" role="status">
          <strong>差額があります：</strong>請求額より {yen(Math.abs(diff))} {diff < 0 ? "不足" : "多い"}です。
        </p>
      )}
      {diff === 0 && <p className="ok-text">請求額と振込額が一致しています。</p>}
      <Field label="チームへの連絡（要確認にするときは必須）">
        <input id="pay-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：500円不足しています。追加で振り込んでください。" />
      </Field>
      <div className="row">
        {status !== "confirmed" && (
          <ActionButton onClick={() => store.reviewPayment(team.id, "confirmed", fees.total, note).then(() => setNote(""))}>入金確認済にする</ActionButton>
        )}
        <ActionButton className="btn danger-outline" onClick={() => store.reviewPayment(team.id, "problem", fees.total, note).then(() => setNote(""))}>
          要確認にする
        </ActionButton>
        {status !== "unpaid" && (
          <ActionButton className="btn link" onClick={() => store.reviewPayment(team.id, "unpaid", fees.total, note).then(() => setNote(""))}>
            未入金に戻す
          </ActionButton>
        )}
      </div>
    </section>
  );
}
