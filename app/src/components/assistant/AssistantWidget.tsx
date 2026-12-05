"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { SearchIcon } from "@/components/app/icons";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { ApiError, formatApiError, searchResources, type ResourceHit } from "@/lib/api";
import { CRISIS, isCrisis } from "@/lib/assistant/crisis";
import styles from "./AssistantWidget.module.css";

type SearchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; hits: ResourceHit[] }
  | { status: "error"; message: string };

/**
 * Harmoni Assistant (DESIGN.md exception 3): reading search only, not a chat.
 * Floating bottom-left; a bottom sheet under 960px. The crisis check runs in
 * the browser before the search, so the contacts show even if it fails.
 */
export function AssistantWidget() {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [crisis, setCrisis] = useState(false);
  const [search, setSearch] = useState<SearchState>({ status: "idle" });
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const inputId = useId();
  // Stable: useFocusTrap re-runs (and moves focus) whenever onClose changes.
  // Closing forgets everything, so the next person on a shared device sees nothing.
  const close = useCallback(() => {
    setOpen(false);
    setQuestion("");
    setCrisis(false);
    setSearch({ status: "idle" });
  }, []);
  useFocusTrap(panelRef, open, close);
  // Runs after the trap's effect, which focuses the close button first.
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text || search.status === "loading") return;
    // Once shown, the contacts stay until the panel closes.
    setCrisis((shown) => shown || isCrisis(text));
    setSearch({ status: "loading" });
    try {
      setSearch({ status: "done", hits: await searchResources(text) });
    } catch (error) {
      const message = error instanceof ApiError ? formatApiError(error) : "Pencarian gagal. Coba lagi.";
      setSearch({ status: "error", message });
    }
  }

  return (
    <>
      <button
        className={styles.trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <SearchIcon width={20} height={20} />
        <span>Cari bacaan</span>
      </button>

      {open && (
        <div
          className={styles.overlay}
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div className={styles.panel} ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId}>
            <div className={styles.head}>
              <h2 id={titleId}>Harmoni Assistant</h2>
              <button className={styles.close} type="button" onClick={close} aria-label="Tutup Harmoni Assistant">
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <p className={styles.note}>Jawaban otomatis, bukan nasihat medis. Hasilnya bacaan dari pustaka Sumber.</p>

            <form className={styles.form} role="search" onSubmit={onSubmit}>
              <label htmlFor={inputId}>Apa yang sedang kamu rasakan?</label>
              <div className={styles.row}>
                <input
                  ref={inputRef}
                  id={inputId}
                  type="search"
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  maxLength={200}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Misalnya: cemas"
                />
                {/* Not disabled while loading: a disabled button drops focus out of the dialog. */}
                <button className="primary-button" type="submit" aria-disabled={search.status === "loading"}>
                  Cari
                </button>
              </div>
            </form>

            {crisis && (
              <div className={styles.crisis} role="alert">
                <p>{CRISIS.message}</p>
                <div className={styles.crisisActions}>
                  <a href={CRISIS.whatsappUrl} target="_blank" rel="noopener noreferrer">Buka healing119.id</a>
                  <a href={`tel:${CRISIS.emergencyNumber}`}>Telepon {CRISIS.emergencyNumber}</a>
                </div>
              </div>
            )}

            <div className={styles.answer} aria-live="polite">
              {search.status === "loading" && <p className={styles.muted}>Mencari bacaan…</p>}
              {search.status === "error" && <p className={styles.error}>{search.message}</p>}
              {search.status === "done" && search.hits.length > 0 && (
                <ul className={styles.results}>
                  {search.hits.map((hit) => (
                    <li key={hit.slug}>
                      <Link className={styles.result} href={`/sumber/${encodeURIComponent(hit.slug)}`} onClick={close}>
                        <span className={styles.category}>{hit.category}</span>
                        <strong>{hit.title}</strong>
                        <span className={styles.summary}>{hit.summary}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {search.status === "done" && search.hits.length === 0 && (
                <p className={styles.muted}>
                  Belum ada bacaan yang cocok. <Link href="/sumber" onClick={close}>Lihat semua bacaan</Link>
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
