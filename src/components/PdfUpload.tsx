"use client";
import { useRef, useState } from "react";
import { toMessage, usePhotoUrl } from "@/lib/store";

/** PDFの提出（大会参加承諾書など）。10MBまで */
export function PdfUpload({
  value,
  onSave,
  disabled,
  label,
}: {
  value: string | null;
  onSave: (file: File) => Promise<void>;
  disabled?: boolean;
  label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const url = usePhotoUrl(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (file.type !== "application/pdf") {
      setError("PDFファイルを選んでください。紙をスマホで撮影した場合は、スキャンアプリなどでPDFにしてから選んでください。");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError(`ファイルの容量が大きすぎます（${(file.size / 1024 / 1024).toFixed(1)}MB）。10MB以下にしてください。`);
      return;
    }
    setBusy(true);
    try {
      await onSave(file);
    } catch (e) {
      setError(toMessage(e));
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  }

  return (
    <div className="stack-tight">
      <div className="row">
        {value ? (
          <span className="badge okb">提出済み</span>
        ) : (
          <span className="badge err">未提出</span>
        )}
        {value && url && (
          <a className="btn link" href={url} target="_blank" rel="noreferrer">
            提出した{label}を開く
          </a>
        )}
      </div>
      {!disabled && (
        <div>
          <input ref={ref} type="file" accept="application/pdf" hidden onChange={(e) => onFile(e.target.files?.[0])} />
          <button type="button" className="btn" onClick={() => ref.current?.click()} disabled={busy}>
            {busy ? "送信中…" : value ? `${label}（PDF）を差し替える` : `${label}（PDF）を選ぶ`}
          </button>
        </div>
      )}
      {error && (
        <p className="msg-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
