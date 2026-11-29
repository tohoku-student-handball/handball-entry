"use client";
// 大学・担当者のまとめ登録（Excel・Googleスプレッドシートから貼り付け）と、招待メールのまとめ送信
import { useState } from "react";
import { parseMembers, parseUniversities } from "@/lib/bulk";
import { toMessage, useStore } from "@/lib/store";
import { PARTICIPATION_LABEL, ROLE_LABEL } from "@/lib/types";
import { ActionButton } from "./ui";

export function BulkUniversities() {
  const store = useStore();
  const isLeague = store.tournament().kind === "league";
  const [text, setText] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const registered = store.tournamentUniversities().map((tu) => store.university(tu.universityId)?.name ?? "");
  const rows = text.trim() ? parseUniversities(text, { isLeague, divisions: store.divisions(), regions: store.regions(), registered }) : [];
  const ready = rows.filter((r) => !r.errors.length && !r.exists);
  const bad = rows.filter((r) => r.errors.length);
  const divName = (id: string | null) => (id ? store.division(id)?.name ?? "" : "");
  return (
    <details className="card">
      <summary><strong>参加大学をまとめて登録する（Excel・スプレッドシートから貼り付け）</strong></summary>
      <div className="stack">
        <p className="small">
          1行に1大学ずつ、<strong>大学名・ふりがな・男子・女子{isLeague ? "" : "・地区"}</strong>の順に並べた範囲をコピーして、下に貼り付けてください。
          {isLeague
            ? "男子・女子の欄には部の名前（例：男子1部、女子A）を書きます。参加しない区分は空欄。オープン参加のときは「男子2部（オープン）」のように書きます。"
            : "男子・女子の欄には、参加する区分に「○」を書きます。地区の欄には地区名（例：東北）。"}
        </p>
        <pre className="sample small">{isLeague ? "東北福祉大学\tトウホクフクシダイガク\t男子1部\t女子A\n盛岡大学\tモリオカダイガク\t男子2部（オープン）\t" : "東北学院大学\tトウホクガクインダイガク\t○\t○\t東北"}</pre>
        <textarea id="bulk-universities" rows={6} value={text} onChange={(e) => { setText(e.target.value); setDone(null); }} placeholder="ここに貼り付け" />
        {rows.length > 0 && (
          <div className="table-wrap">
            <table className="grid-table">
              <thead>
                <tr><th>行</th><th>大学名</th><th>ふりがな</th><th>参加区分</th>{isLeague && <th>男子の部</th>}{isLeague && <th>女子の部</th>}<th>確認</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.line} className={r.errors.length ? "row-error" : r.exists ? "row-off" : ""}>
                    <td>{r.line}</td>
                    <td>{r.name}</td>
                    <td className="small">{r.kana}</td>
                    <td>{r.participation ? PARTICIPATION_LABEL[r.participation] : "—"}</td>
                    {isLeague && <td>{divName(r.menDivisionId)}{r.menOpen && "（オープン）"}</td>}
                    {isLeague && <td>{divName(r.womenDivisionId)}{r.womenOpen && "（オープン）"}</td>}
                    <td className="wrap">{r.errors.length ? <span className="msg-error">{r.errors.join("。")}</span> : r.exists ? "登録済み（とばします）" : "OK"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {bad.length > 0 && <p className="msg-error">赤い行を直してから登録してください（{bad.length}行）。</p>}
        {done && <p className="ok-box">{done}</p>}
        <div>
          <ActionButton
            disabled={ready.length === 0 || bad.length > 0}
            onClick={async () => {
              for (const r of ready) {
                await store.addUniversity(r.name, r.kana, r.regionId ?? store.regions()[0]?.id, {
                  participation: r.participation!,
                  menDivisionId: r.menDivisionId,
                  womenDivisionId: r.womenDivisionId,
                  menOpen: r.menOpen,
                  womenOpen: r.womenOpen,
                });
              }
              setDone(`${ready.length}校を登録しました。`);
              setText("");
            }}
            busyLabel="登録中…"
          >
            {ready.length}校を登録する
          </ActionButton>
        </div>
      </div>
    </details>
  );
}

export function BulkMembers() {
  const store = useStore();
  const [text, setText] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const universities = store.tournamentUniversities().map((tu) => ({ id: tu.universityId, name: store.university(tu.universityId)?.name ?? "" }));
  const rows = text.trim() ? parseMembers(text, { universities, existing: store.allMemberships() }) : [];
  // 地区学連の担当者は、担当する地区を選ぶ必要があるので1人ずつ登録する
  const allowed = store.tournament().features.matches ? ["team", "office", "scorer"] : ["team", "office"];
  const roleBad = rows.filter((r) => !allowed.includes(r.role));
  const bad = rows.filter((r) => r.errors.length);
  const ready = rows.filter((r) => !r.errors.length && !r.exists && allowed.includes(r.role));
  return (
    <details className="card">
      <summary><strong>担当者をまとめて登録する（Googleフォームの回答などから貼り付け）</strong></summary>
      <div className="stack">
        <p className="small">
          1行に1人ずつ、<strong>大学名・氏名（肩書き）・メールアドレス</strong>が入った範囲をコピーして、下に貼り付けてください。
          列の順番は問いません（Googleフォームの回答のシートを、タイムスタンプの列ごと貼っても読み取れます）。
          記録員は、大学名の代わりに「記録員」と書きます。大学は先に「参加大学」として登録しておいてください。
        </p>
        <pre className="sample small">{"仙台大学\t仙台 太郎（主務）\ttaro@example.com\n記録員\t学連 記録係\tkiroku@example.com"}</pre>
        <textarea id="bulk-members" rows={6} value={text} onChange={(e) => { setText(e.target.value); setDone(null); }} placeholder="ここに貼り付け" />
        {rows.length > 0 && (
          <div className="table-wrap">
            <table className="grid-table">
              <thead>
                <tr><th>行</th><th>役割</th><th>担当する大学</th><th>氏名・肩書き</th><th>メールアドレス</th><th>確認</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.line} className={r.errors.length || !allowed.includes(r.role) ? "row-error" : r.exists ? "row-off" : ""}>
                    <td>{r.line}</td>
                    <td>{ROLE_LABEL[r.role]}</td>
                    <td>{r.universityName || "—"}</td>
                    <td>{r.displayName}</td>
                    <td className="small">{r.email}</td>
                    <td className="wrap">
                      {r.errors.length ? (
                        <span className="msg-error">{r.errors.join("。")}</span>
                      ) : !allowed.includes(r.role) ? (
                        <span className="msg-error">{r.role === "region" ? "地区学連の担当者は、下の「担当者の登録と招待」で1人ずつ登録してください" : "この大会では使わない役割です"}</span>
                      ) : r.exists ? (
                        "登録済み（とばします）"
                      ) : (
                        "OK"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(bad.length > 0 || roleBad.length > 0) && <p className="msg-error">赤い行を直してから登録してください（{bad.length + roleBad.length}行）。</p>}
        {done && <p className="ok-box">{done}</p>}
        <div>
          <ActionButton
            disabled={ready.length === 0 || bad.length > 0 || roleBad.length > 0}
            onClick={async () => {
              for (const r of ready) {
                await store.addMembership({ email: r.email, role: r.role, displayName: r.displayName, universityId: r.universityId, regionId: null });
              }
              setDone(`${ready.length}名を登録しました。下の一覧の「招待メールをまとめて送る」で、ログイン用のメールを送れます。`);
              setText("");
            }}
            busyLabel="登録中…"
          >
            {ready.length}名を登録する
          </ActionButton>
        </div>
      </div>
    </details>
  );
}

/** まだ招待メールを送っていない人に、まとめて送る */
export function BulkInvite() {
  const store = useStore();
  const targets = [...new Set(store.allMemberships().filter((m) => !m.invitedAt && m.email !== store.email()).map((m) => m.email))];
  const [progress, setProgress] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  if (targets.length === 0 && !progress) return null;
  return (
    <div className="stack bulk-invite">
      <div className="row center">
        <ActionButton
          disabled={targets.length === 0}
          onClick={async () => {
            const errs: string[] = [];
            let n = 0;
            for (const email of targets) {
              setProgress(`送信中… ${n + 1} / ${targets.length}`);
              try {
                await store.sendLoginLink(email);
              } catch (e) {
                errs.push(`${email}：${toMessage(e)}`);
              }
              n++;
            }
            setErrors(errs);
            setProgress(`${n - errs.length}名に送りました。${errs.length ? `${errs.length}名は送れませんでした。` : ""}`);
          }}
          busyLabel="送信中…"
        >
          招待メールをまとめて送る（未送信 {targets.length}名）
        </ActionButton>
        {progress && <span className="small">{progress}</span>}
      </div>
      {errors.length > 0 && (
        <ul className="error-list">
          {errors.map((e) => <li key={e}>{e}</li>)}
        </ul>
      )}
      <p className="hint">メールの送信は1時間に100通までです（Supabaseの設定）。届かない人には、一覧の「再送する」で送り直してください。</p>
    </div>
  );
}
