"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { SearchIcon } from "@/components/app/icons";
import { useAuth } from "@/components/auth/AuthProvider";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import {
  ApiError,
  askAssistant,
  formatApiError,
  searchResources,
  type AssistantSource,
  type AssistantTurn,
  type ResourceHit,
} from "@/lib/api";
import { CRISIS, isCrisis } from "@/lib/assistant/crisis";
import styles from "./AssistantWidget.module.css";

type SearchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; hits: ResourceHit[] }
  | { status: "error"; message: string };

type ChatTurn = AssistantTurn & { sources?: AssistantSource[]; warning?: boolean };

/** Earlier turns sent with each question; the route accepts at most 6. */
const MAX_HISTORY = 6;
/** The route rejects any longer turn, and answers often are longer. */
const MAX_TURN_CHARS = 500;

/**
 * Harmoni Assistant (docs/DESIGN.md amendment 3). Visitors get a reading search;
 * signed-in users chat with sourced or general answers.
 * Floating bottom-left; a bottom sheet under 960px. The crisis check runs in
 * the browser first, so the contacts show even if the server is down.
 * Answers render as plain text, never HTML.
 */
export function AssistantWidget() {
  const { session } = useAuth();
  // Remounts on sign-in or sign-out, so no chat carries over to another account.
  return <Assistant key={session?.user.id ?? "visitor"} />;
}

function Assistant() {
  const { session, openModal } = useAuth();
  const chatMode = session !== null;
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [crisis, setCrisis] = useState(false);
  const [search, setSearch] = useState<SearchState>({ status: "idle" });
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [pending, setPending] = useState(false);
  const [chatError, setChatError] = useState("");
  // Bumped on close, so an answer that arrives later is dropped, not shown to the next person.
  const conversation = useRef(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const inputId = useId();
  // Stable: useFocusTrap re-runs (and moves focus) whenever onClose changes.
  // Closing forgets everything, so the next person on a shared device sees nothing.
  const close = useCallback(() => {
    conversation.current += 1;
    setOpen(false);
    setQuestion("");
    setCrisis(false);
    setSearch({ status: "idle" });
    setTurns([]);
    setPending(false);
    setChatError("");
  }, []);
  useFocusTrap(panelRef, open, close);
  // Runs after the trap's effect, which focuses the close button first.
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  // Keep the newest turn and the input in view.
  useEffect(() => {
    const panel = panelRef.current;
    if (panel && turns.length) panel.scrollTop = panel.scrollHeight;
  }, [turns, pending, chatError, crisis]);

  async function runSearch(text: string) {
    // Before the guard: a crisis message must never be dropped.
    // Once shown, the contacts stay until the panel closes.
    setCrisis((shown) => shown || isCrisis(text));
    if (search.status === "loading") return;
    setSearch({ status: "loading" });
    try {
      setSearch({ status: "done", hits: await searchResources(text) });
    } catch (error) {
      const message = error instanceof ApiError ? formatApiError(error) : "Pencarian gagal. Coba lagi.";
      setSearch({ status: "error", message });
    }
  }

  async function ask(text: string) {
    // A crisis message goes through even while an answer is pending.
    const urgent = isCrisis(text);
    if (pending && !urgent) return;
    const history = turns
      .slice(-MAX_HISTORY)
      .map(({ role, content }) => ({ role, content: content.slice(0, MAX_TURN_CHARS) }));
    setQuestion("");
    setChatError("");
    setTurns((current) => [...current, { role: "user", content: text }]);
    // No request: the contacts need no server, and the turn stays in the history.
    if (urgent) {
      setCrisis(true);
      return;
    }
    const current = conversation.current;
    setPending(true);
    try {
      const reply = await askAssistant(text, history);
      if (current !== conversation.current) return;
      if (reply.mode === "crisis") setCrisis(true);
      else {
        const turn = { role: "assistant" as const, content: reply.answer, sources: reply.sources };
        setTurns((all) => [...all, reply.mode === "warning" ? { ...turn, warning: true } : turn]);
      }
    } catch (error) {
      if (current !== conversation.current) return;
      setChatError(error instanceof ApiError ? error.message : "Asisten gagal menjawab. Coba lagi.");
    } finally {
      if (current === conversation.current) setPending(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = question.trim();
    if (!text) return;
    void (chatMode ? ask(text) : runSearch(text));
  }

  const crisisBox = crisis && (
    <div className={styles.crisis} role="alert">
      <p>{CRISIS.message}</p>
      <div className={styles.crisisActions}>
        <a href={CRISIS.whatsappUrl} target="_blank" rel="noopener noreferrer">Buka healing119.id</a>
        <a href={`tel:${CRISIS.emergencyNumber}`}>Telepon {CRISIS.emergencyNumber}</a>
      </div>
    </div>
  );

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
        <span>{chatMode ? "Tanya Harmoni" : "Cari bacaan"}</span>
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

            {chatMode ? (
              <>
                <p className={styles.note}>
                  Jawaban otomatis, bukan nasihat medis. Jangan bagikan data pribadi seperti nama, nomor telepon,
                  atau isi jurnal.
                </p>

                <div className={styles.answer} aria-live="polite">
                  {turns.length > 0 && (
                    <ol className={styles.transcript} aria-label="Percakapan">
                      {turns.map((turn, index) => (
                        <li
                          key={index}
                          className={turn.role === "user" ? styles.you : turn.warning ? styles.warning : styles.bot}
                        >
                          {turn.warning ? (
                            <strong className={styles.warningLabel}>Peringatan:</strong>
                          ) : (
                            <span className="visually-hidden">{turn.role === "user" ? "Kamu: " : "Harmoni Assistant: "}</span>
                          )}
                          <p className={styles.text}>{turn.content}</p>
                          {turn.sources && turn.sources.length > 0 && (
                            <ol className={styles.sources} aria-label="Sumber jawaban">
                              {turn.sources.map((source, n) => (
                                <li key={`${source.slug}-${n}`}>
                                  <Link href={`/sumber/${encodeURIComponent(source.slug)}`} onClick={close}>
                                    [{n + 1}] {source.title}
                                  </Link>
                                </li>
                              ))}
                            </ol>
                          )}
                        </li>
                      ))}
                    </ol>
                  )}
                  {pending && <p className={styles.muted}>Menulis jawaban…</p>}
                  {chatError && <p className={styles.error}>{chatError}</p>}
                </div>

                {crisisBox}

                <form className={styles.form} onSubmit={onSubmit}>
                  <label htmlFor={inputId}>Tulis pertanyaanmu</label>
                  <div className={styles.row}>
                    <input
                      ref={inputRef}
                      id={inputId}
                      type="text"
                      value={question}
                      onChange={(event) => setQuestion(event.target.value)}
                      maxLength={500}
                      autoComplete="off"
                      placeholder="Misalnya: apa itu cemas?"
                    />
                    {/* Not disabled while loading: a disabled button drops focus out of the dialog. */}
                    <button className="primary-button" type="submit" aria-disabled={pending}>
                      Kirim
                    </button>
                  </div>
                </form>
              </>
            ) : (
              <>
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

                {crisisBox}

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

                <button
                  className={`secondary-button ${styles.signIn}`}
                  type="button"
                  onClick={() => {
                    close();
                    openModal();
                  }}
                >
                  Masuk untuk mengobrol
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
