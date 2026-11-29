"use client";
import { useState, type ReactNode } from "react";
import { toMessage, type DataStore } from "@/lib/store";
import { GENDER_LABEL, TEAM_STATUS_LABEL, type BankAccount, type Member, type Team, type TeamStatus } from "@/lib/types";
import { feeSummary, type Issue } from "@/lib/validation";

/** 押すと非同期の処理を行い、処理中・エラーを表示するボタン */
export function ActionButton({
  onClick,
  children,
  className = "btn primary",
  busyLabel = "処理中…",
  disabled,
  type = "button",
}: {
  onClick: () => Promise<unknown>;
  children: ReactNode;
  className?: string;
  busyLabel?: string;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="action">
      <button
        type={type}
        className={className}
        disabled={busy || disabled}
        onClick={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await onClick();
          } catch (err) {
            setError(toMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? busyLabel : children}
      </button>
      {error && (
        <span className="msg-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

export function StatusBadge({ status }: { status: TeamStatus }) {
  return <span className={`badge status-${status}`}>{TEAM_STATUS_LABEL[status]}</span>;
}

export function LockBanner({ reason }: { reason: string | null }) {
  if (!reason) return null;
  return (
    <p className="lock-banner" role="status">
      <strong>変更できません：</strong>
      {reason}
    </p>
  );
}

export function teamLabel(team: Team, universityName: string | undefined) {
  return `${universityName ?? team.displayName}（${GENDER_LABEL[team.gender]}）`;
}

export function yen(n: number) {
  return n.toLocaleString("ja-JP") + "円";
}

export function formatDate(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  const w = "日月火水木金土"[new Date(y, m - 1, day).getDay()];
  return `${y}年${m}月${day}日（${w}）`;
}

/** 日時を日本時間で表示する（見ている端末の時刻設定に関係なく） */
export function formatDateTime(iso: string) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 指摘に氏名をつけ、「写真掲載の同意なし」は1行にまとめる（画面表示用） */
export function namedIssues(issues: Issue[], members: Member[]): Issue[] {
  const noConsent: string[] = [];
  const out: Issue[] = [];
  for (const i of issues) {
    const who = i.memberId ? members.find((m) => m.id === i.memberId) : undefined;
    if (i.field === "photoConsent" && who) {
      noConsent.push(who.name || "氏名未入力");
      continue;
    }
    out.push(who && !i.message.includes("重複") ? { ...i, message: `【${who.name || "氏名未入力"}】${i.message}` } : i);
  }
  if (noConsent.length)
    out.push({ level: "warning", message: `写真の掲載に同意していない人が${noConsent.length}名います（写真なしで掲載）：${noConsent.join("、")}` });
  return out;
}

/** そのチームの請求額（参加料＋保険料。部ごとの参加料があればそちらを使う） */
export function teamFee(store: DataStore, team: Team) {
  const f = store.features();
  const division = store.division(team.divisionId);
  return feeSummary(store.members(team.id), store.settings(), { insurance: f.insurance, entryFee: division?.entryFee });
}

/** 振込先口座：全日本はチームの地区の地区学連、リーグは主催者（地区が1つ）の口座 */
export function bankFor(store: DataStore, team: Team): BankAccount | undefined {
  const r = store.region(team.regionId);
  return r?.bankAccount;
}

export function bankText(b: BankAccount | undefined) {
  if (!b || !b.bank) return "（未登録）";
  return `${b.bank} ${b.branch} ${b.type} ${b.number}　名義：${b.holder}`;
}
