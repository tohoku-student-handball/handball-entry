"use client";
// 「使い方」のページ（ログインしていなくても見られる）
import { MANUALS, manual, type ManualId } from "@/lib/manuals";
import { href } from "./router";

export function HelpPage({ id }: { id: string }) {
  const m = manual(id) ?? MANUALS[0];
  return (
    <>
      <header className="topbar no-print">
        <div className="topbar-inner">
          <p className="event">申込システムの使い方</p>
          <p className="uni">{m.audience}</p>
        </div>
      </header>
      <main className="container stack help-page">
        <nav className="div-tabs" aria-label="説明書の切り替え">
          {MANUALS.map((x) => (
            <a
              key={x.id}
              href={href("help", x.id)}
              className={"tab-link" + (x.id === m.id ? " on" : "")}
              onClick={(e) => {
                // 切り替えても「前の画面に戻る」の戻り先が変わらないように、履歴を増やさない
                e.preventDefault();
                window.location.replace(href("help", x.id));
                window.scrollTo(0, 0);
              }}
            >
              {x.title.replace(/ 使い方.*| 運用の流れ/, "")}
            </a>
          ))}
        </nav>
        <BackLink />
        <section className="card stack">
          <h1 className="help-title">{m.title}</h1>
          <p>{m.intro}</p>
          <div className="row">
            <a className="btn" href={`manuals/${m.id}.pdf`} target="_blank" rel="noreferrer">PDF版（画面の写真つき）を開く</a>
          </div>
          <nav className="help-toc" aria-label="目次">
            <ol>
              {m.sections.map((s, i) => (
                <li key={i}><a href={`#help--${m.id}--${i}`} onClick={(e) => { e.preventDefault(); document.getElementById(`help-${i}`)?.scrollIntoView({ behavior: "smooth" }); }}>{s.title.replace(/^\d+\.\s*/, "")}</a></li>
              ))}
            </ol>
          </nav>
        </section>
        {m.sections.map((s, i) => (
          <section key={i} id={`help-${i}`} className="card stack help-section">
            <h2>{s.title}</h2>
            {s.steps && (
              <ol className="help-steps">
                {s.steps.map((t, j) => <li key={j}>{t}</li>)}
              </ol>
            )}
            {s.notes && (
              <ul className="help-notes">
                {s.notes.map((t, j) => <li key={j}>{t}</li>)}
              </ul>
            )}
            {s.tips && s.tips.map((t, j) => <p key={j} className="notice small">{t}</p>)}
          </section>
        ))}
        <BackLink />
      </main>
    </>
  );
}

/** 前の画面に戻る（「使い方」を直接開いたときはトップへ） */
function BackLink() {
  const hasHistory = typeof window !== "undefined" && window.history.length > 1;
  return (
    <div className="help-back">
      <a
        href="#"
        className="back-btn primary-back"
        onClick={(e) => {
          e.preventDefault();
          if (hasHistory) window.history.back();
          else window.location.hash = "";
        }}
      >
        ← {hasHistory ? "前の画面に戻る" : "トップに戻る"}
      </a>
    </div>
  );
}

/** 役割ごとの説明書 */
export function helpFor(area: string | null): ManualId {
  return area === "scorer" ? "scorer" : area === "office" || area === "region" ? "office" : "team";
}
