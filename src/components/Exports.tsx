"use client";
import { useStore } from "@/lib/store";
import { FOREIGN_LABEL, GENDER_LABEL, PAYMENT_STATUS_LABEL, TEAM_STATUS_LABEL } from "@/lib/types";
import { isInsured } from "@/lib/validation";
import { formatDateTime, teamFee } from "./ui";

/** CSV（Excelで開ける形式。文字化けしないよう先頭にBOMを付ける）を作ってダウンロードする */
function downloadCsv(filename: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = "\uFEFF" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 事務局（主催者）の出力：申込・入金の一覧、傷害保険の加入者名簿 */
export function Exports() {
  const store = useStore();
  const tour = store.tournament();
  const f = tour.features;
  const teams = [...store.teams()].sort((a, b) => (store.university(a.universityId)?.kana ?? "").localeCompare(store.university(b.universityId)?.kana ?? "", "ja"));
  const stamp = new Date().toISOString().slice(0, 10);

  function teamList() {
    downloadCsv(`${tour.shortName}_申込入金一覧_${stamp}.csv`, [
      ["大学", "男女", store.divisions().length ? "部" : "地区", "申込の状態", "提出日時", "エントリー選手数", "役員数", "請求額", "入金の状態", "振込日", "振込額", "振込名義", "連絡担当者", "電話", "メール"],
      ...teams.map((t) => {
        const ms = store.members(t.id);
        const fee = teamFee(store, t);
        const p = store.payment(t.id);
        return [
          store.university(t.universityId)?.name,
          GENDER_LABEL[t.gender],
          store.division(t.divisionId)?.name ?? store.region(t.regionId)?.name,
          TEAM_STATUS_LABEL[t.status],
          t.submittedAt ? formatDateTime(t.submittedAt) : "",
          ms.filter((m) => m.kind === "player" && m.isEntry).length,
          ms.filter((m) => m.kind === "staff").length,
          fee.total,
          PAYMENT_STATUS_LABEL[p?.status ?? "unpaid"],
          p?.paidOn ?? "",
          p?.amountPaid ?? "",
          p?.payerName ?? "",
          t.contactName,
          t.contactPhone,
          t.contactEmail,
        ];
      }),
    ]);
  }

  function insuranceList() {
    const rows: (string | number | null)[][] = [["No.", "大学", "男女", "区分", "役職", "氏名", "ふりがな", "生年月日", "学生", "加入の別"]];
    let n = 0;
    for (const t of teams) {
      for (const m of store.members(t.id)) {
        if (!(m.kind === "staff" || m.isEntry) || !isInsured(m)) continue;
        rows.push([
          ++n,
          store.university(t.universityId)?.name ?? "",
          GENDER_LABEL[t.gender],
          m.kind === "player" ? "選手" : "役員",
          m.kind === "staff" ? m.title : "",
          m.name,
          m.kana,
          m.birthDate,
          m.kind === "player" || m.isStudent ? "学生" : "",
          m.kind === "player" || m.isStudent ? "必須" : "任意",
        ]);
      }
    }
    downloadCsv(`${tour.shortName}_傷害保険加入者名簿_${stamp}.csv`, rows);
  }

  function rosterList() {
    const rows: (string | number | null)[][] = [["大学", "男女", "区分", "背番号", "氏名", "ふりがな", "学年", "ポジション", "留学生", ...(f.coachLicense ? ["指導者資格", "登録番号"] : [])]];
    for (const t of teams) {
      for (const m of store.members(t.id)) {
        if (!(m.kind === "staff" || m.isEntry)) continue;
        rows.push([
          store.university(t.universityId)?.name ?? "",
          GENDER_LABEL[t.gender],
          m.kind === "player" ? "選手" : `役員（${m.title}）`,
          m.number ?? "",
          m.name,
          m.kana,
          m.grade ?? "",
          m.position,
          m.foreignStatus === "none" ? "" : FOREIGN_LABEL[m.foreignStatus],
          ...(f.coachLicense ? [m.coachLicenseType, m.coachLicenseNumber] : []),
        ]);
      }
    }
    downloadCsv(`${tour.shortName}_エントリー名簿_${stamp}.csv`, rows);
  }

  return (
    <section className="card stack">
      <h3>出力（Excelで開けるCSVファイル）</h3>
      <div className="row">
        <button className="btn" onClick={teamList}>申込・入金の一覧</button>
        <button className="btn" onClick={rosterList}>エントリー名簿</button>
        {f.insurance && <button className="btn" onClick={insuranceList}>傷害保険の加入者名簿</button>}
      </div>
      <p className="hint">保険会社に出す名簿の項目が決まったら、それに合わせて列をそろえます。</p>
    </section>
  );
}
