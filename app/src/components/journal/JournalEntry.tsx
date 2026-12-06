"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import {
  ApiError,
  deleteJournal,
  formatApiError,
  getJournal,
  updateJournal,
  type JournalEntry,
  type JournalInput,
} from "@/lib/api";
import { formatClinicSchedule } from "@/lib/office-hours";
import { JournalFields } from "./JournalList";
import listStyles from "./JournalList.module.css";
import styles from "./JournalEntry.module.css";

/** Route ids are positive integers; anything else can never match a row. */
function parseEntryId(value: string): number | null {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

type Load =
  | { key: string; entry: JournalEntry }
  | { key: string; notFound: true }
  | { key: string; error: string };

function NotFound() {
  return (
    <section className={listStyles.empty} aria-labelledby="journal-missing-title">
      <h1 id="journal-missing-title" className={styles.missingTitle}>Catatan tidak ditemukan</h1>
      <p className={styles.missingText}>Catatan ini sudah dihapus atau bukan milik akun kamu.</p>
      <Link className="secondary-button" href="/jurnal">Kembali ke jurnal</Link>
    </section>
  );
}

/**
 * Keyed by id: a client-side move to another entry remounts with fresh state,
 * so an open draft for one entry can never be saved onto the next.
 */
export function JournalEntryView({ id }: { id: string }) {
  return <JournalEntryContent key={id} id={id} />;
}

function JournalEntryContent({ id }: { id: string }) {
  const entryId = parseEntryId(id);
  const { session } = useAuth();
  const userId = session?.user.id;
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<Load | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<JournalInput>({ title: "", body: "" });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusHeading = useRef(false);
  // A ref, not state: the focus trap's Escape handler must see it without re-subscribing.
  const deletingRef = useRef(false);

  const closeConfirm = useCallback(() => {
    if (deletingRef.current) return;
    setConfirming(false);
    setDeleteError("");
  }, []);
  useFocusTrap(dialogRef, confirming, closeConfirm);

  const requestKey = `${id}:${attempt}`;

  useEffect(() => {
    if (!userId || entryId === null) return;
    let active = true;
    getJournal(entryId)
      .then((entry) => {
        if (active) setLoad({ key: requestKey, entry });
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        if (loadError instanceof ApiError && loadError.status === 404) setLoad({ key: requestKey, notFound: true });
        else setLoad({ key: requestKey, error: formatApiError(loadError) });
      });
    return () => {
      active = false;
    };
  }, [userId, entryId, requestKey]);

  // After saving or discarding an edit, the button that started it is gone: land on the title.
  useEffect(() => {
    if (!editing && focusHeading.current) {
      focusHeading.current = false;
      headingRef.current?.focus();
    }
  }, [editing]);

  if (entryId === null) return <NotFound />;

  if (!load || load.key !== requestKey) {
    return (
      <div className={listStyles.skeleton} aria-busy="true">
        <span className="visually-hidden">Memuat catatan…</span>
        <span className={listStyles.ghost} /><span className={listStyles.ghost} />
      </div>
    );
  }

  if ("notFound" in load) return <NotFound />;

  if ("error" in load) {
    return (
      <div className={listStyles.error} role="alert">
        <p><strong>Catatan belum bisa dimuat.</strong> {load.error}</p>
        <button className="secondary-button" type="button" onClick={() => setAttempt((count) => count + 1)}>
          Coba lagi
        </button>
      </div>
    );
  }

  const { entry } = load;
  const currentId = entryId;

  function startEditing() {
    setDraft({ title: entry.title, body: entry.body });
    setFormError("");
    setNotice("");
    setEditing(true);
  }

  function stopEditing() {
    focusHeading.current = true;
    setEditing(false);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormError("");
    try {
      const updated = await updateJournal(currentId, draft);
      setLoad({ key: requestKey, entry: updated });
      setNotice("Perubahan tersimpan.");
      stopEditing();
    } catch (saveError) {
      setFormError(formatApiError(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError("");
    try {
      await deleteJournal(currentId);
      router.push("/jurnal");
    } catch (removeError) {
      deletingRef.current = false;
      setDeleteError(formatApiError(removeError));
      setDeleting(false);
    }
  }

  const edited = entry.updated_at !== entry.created_at;

  return (
    <article className={styles.entry}>
      <Link className={styles.back} href="/jurnal">Semua catatan</Link>

      {editing ? (
        <form className={listStyles.form} onSubmit={handleSave} aria-labelledby="journal-edit-heading" noValidate>
          <h1 id="journal-edit-heading" className={styles.editTitle}>Ubah catatan</h1>
          <JournalFields idPrefix="journal-edit" value={draft} onChange={setDraft} />
          {formError && <p className="form-error" role="alert">{formError}</p>}
          <div className={styles.actions}>
            {/* aria-disabled, not disabled: a disabled button drops keyboard focus mid-request. */}
            <button className={`primary-button ${listStyles.busy}`} type="submit" aria-disabled={saving}>
              {saving ? "Menyimpan…" : "Simpan perubahan"}
            </button>
            <button
              className={`secondary-button ${listStyles.busy}`}
              type="button"
              aria-disabled={saving}
              onClick={() => {
                if (!saving) stopEditing();
              }}
            >
              Batalkan perubahan
            </button>
          </div>
        </form>
      ) : (
        <>
          <header className={styles.head}>
            <h1 ref={headingRef} tabIndex={-1}>{entry.title}</h1>
            <p className={styles.meta}>
              Ditulis <time dateTime={entry.created_at}>{formatClinicSchedule(entry.created_at)}</time>
              {edited && (
                <> · diubah <time dateTime={entry.updated_at}>{formatClinicSchedule(entry.updated_at)}</time></>
              )}
            </p>
          </header>
          <div className={styles.body}>{entry.body}</div>
          <div className={styles.actions}>
            <button className="secondary-button" type="button" onClick={startEditing}>Ubah catatan</button>
            <button className={`secondary-button ${styles.dangerOutline}`} type="button" onClick={() => setConfirming(true)}>
              Hapus catatan
            </button>
          </div>
        </>
      )}

      <p className={listStyles.notice} role="status">{notice}</p>

      {confirming && (
        <div className={styles.backdrop}>
          <div
            ref={dialogRef}
            className={styles.dialog}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="journal-delete-title"
            aria-describedby="journal-delete-text"
          >
            <h2 id="journal-delete-title">Hapus catatan ini?</h2>
            <p id="journal-delete-text">Catatan yang dihapus tidak bisa dikembalikan.</p>
            {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
            <div className={styles.actions}>
              <button className={`secondary-button ${listStyles.busy}`} type="button" onClick={closeConfirm} aria-disabled={deleting}>
                Jangan hapus
              </button>
              <button
                className={`primary-button ${styles.dangerFill} ${listStyles.busy}`}
                type="button"
                onClick={() => void handleDelete()}
                aria-disabled={deleting}
              >
                {deleting ? "Menghapus…" : "Hapus permanen"}
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
