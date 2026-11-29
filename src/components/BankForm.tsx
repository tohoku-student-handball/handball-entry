"use client";
import { useState } from "react";
import { useStore } from "@/lib/store";
import { EMPTY_BANK, type BankAccount, type Region } from "@/lib/types";
import { Field } from "./Field";
import { ActionButton } from "./ui";

/** 振込先口座の登録（地区ごと） */
export function BankForm({ region, title }: { region: Region; title?: string }) {
  const store = useStore();
  const [b, setB] = useState<BankAccount>({ ...EMPTY_BANK, ...region.bankAccount });
  const [saved, setSaved] = useState(false);
  const set = (k: keyof BankAccount, v: string) => {
    setSaved(false);
    setB({ ...b, [k]: v });
  };
  return (
    <div className="stack-tight bank-form">
      {title && <p className="field-label">{title}</p>}
      <div className="grid2 stack-phone">
        <Field label="銀行名">
          <input id={`bank-${region.id}-bank`} value={b.bank} onChange={(e) => set("bank", e.target.value)} placeholder="例：七十七銀行" />
        </Field>
        <Field label="支店名">
          <input id={`bank-${region.id}-branch`} value={b.branch} onChange={(e) => set("branch", e.target.value)} />
        </Field>
        <Field label="種別">
          <select id={`bank-${region.id}-type`} value={b.type} onChange={(e) => set("type", e.target.value)}>
            <option>普通</option>
            <option>当座</option>
          </select>
        </Field>
        <Field label="口座番号">
          <input id={`bank-${region.id}-number`} value={b.number} inputMode="numeric" onChange={(e) => set("number", e.target.value)} />
        </Field>
      </div>
      <Field label="口座名義（カタカナ）">
        <input id={`bank-${region.id}-holder`} value={b.holder} onChange={(e) => set("holder", e.target.value)} />
      </Field>
      <div className="row">
        <ActionButton className="btn" onClick={async () => { await store.saveRegionBank(region.id, b); setSaved(true); }} busyLabel="保存中…">
          口座を保存する
        </ActionButton>
        {saved && <span className="ok-text">保存しました</span>}
      </div>
    </div>
  );
}
