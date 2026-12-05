"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { createJournal, formatApiError, listJournal, type JournalInput, type JournalSummary } from "@/lib/api";
import { formatClinicSchedule } from "@/lib/office-hours";
import styles from "./JournalList.module.css";

type FieldsProps = {
  idPrefix: string;
  value: JournalInput;
  onChange: (value: JournalInput) => void;
};

/** Title and body inputs, shared by the create form and the edit form. */
export function JournalFields({ idPrefix, value, onChange }: FieldsProps) {
  return (
    <>
      <label htmlFor={`${idPrefix}-title`}>
        Judul
        <input
          id={`${idPrefix}-title`}
          name="title"
          maxLength={120}
          autoComplete="off"
          value={value.title}
          onChange={(event) => onChange({ ...value, title: event.target.value })}
        />
      </label>
      <label htmlFor={`${idPrefix}-body`}>
        Isi catatan
        <textarea
          id={`${idPrefix}-body`}
          name="body"
          className={styles.textarea}
          rows={8}
          maxLength={10000}
          value={value.body}
          onChange={(event) => onChange({ ...value, body: event.target.value })}
        />
      </label>
    </>
  );
}

type LoadResult = { key: string; data: JournalSummary[]; lastPage: number } | { key: string; error: string };

const EMPTY_DRAFT: JournalInput = { title: "", body: "" };

export function JournalList() {
  const { session } = useAuth();
  const userId = session?.user.id;
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<LoadResult | null>(null);
  const [draft, setDraft] = useState<JournalInput>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");

  const requestKey = `${page}:${attempt}`;

  useEffect(() => {
    if (!userId) return;
    let active = true;
    listJournal(page)
      .then((response) => {
        if (active) setResult({ key: requestKey, data: response.data, lastPage: response.last_page });
      })
      .catch((loadError: unknown) => {
        if (active) setResult({ key: requestKey, error: formatApiError(loadError) });
      });
    return () => {
      active = false;
    };
  }, [userId, page, requestKey]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFormError("");
    setNotice("");
    try {
      const created = await createJournal(draft);
      if (page === 1 && result && "data" in result) {
        setResult({ ...result, data: [created, ...result.data] });
      } else if (page === 1) {
        // The list had failed to load: fetch it again so the new entry shows.
        setAttempt((count) => count + 1);
      } else {
        setPage(1);
      }
      setDraft(EMPTY_DRAFT);
      setNotice("Catatan tersimpan.");
    } catch (saveError) {
      setFormError(formatApiError(saveError));
    } finally {
      setSaving(false);
    }
  }

  const loading = !result || result.key !== requestKey;
  const entries = result && "data" in result ? result.data : [];
  const lastPage = result && "data" in result ? result.lastPage : 1;

  return (
    <div className={styles.layout}>
      <form className={styles.form} onSubmit={handleSubmit} aria-labelledby="journal-new-heading" noValidate>
        <h2 id="journal-new-heading">Tulis catatan baru</h2>
        <p className={styles.privacy}>Hanya kamu yang bisa membaca catatan ini. Tim klinik tidak memiliki akses ke jurnal.</p>
        <JournalFields idPrefix="journal-new" value={draft} onChange={setDraft} />
        {formError && <p className="form-error" role="alert">{formError}</p>}
        <p className={styles.notice} role="status">{notice}</p>
        {/* aria-disabled, not disabled: a disabled button drops keyboard focus mid-request. */}
        <button className={`primary-button ${styles.busy}`} type="submit" aria-disabled={saving}>
          {saving ? "Menyimpan…" : "Simpan catatan"}
        </button>
      </form>

      <section className={styles.entries} aria-labelledby="journal-entries-title" aria-busy={loading}>
        <h2 id="journal-entries-title">Catatan kamu</h2>
        {loading ? (
          <div className={styles.skeleton}>
            <span className="visually-hidden">Memuat jurnal…</span>
            <span className={styles.ghost} /><span className={styles.ghost} />
          </div>
        ) : result && "error" in result ? (
          <div className={styles.error} role="alert">
            <p><strong>Jurnal belum bisa dimuat.</strong> {result.error}</p>
            <button className="secondary-button" type="button" onClick={() => setAttempt((count) => count + 1)}>
              Coba lagi
            </button>
          </div>
        ) : entries.length === 0 ? (
          <div className={styles.empty}>
            <h3>Belum ada catatan</h3>
            <p>Mulai dari satu kalimat tentang perasaanmu hari ini. Catatan baru muncul di sini.</p>
          </div>
        ) : (
          <ul className={styles.list} aria-label="Catatan jurnal">
            {entries.map((entry) => (
              <li key={entry.id}>
                <Link className={styles.item} href={`/jurnal/${entry.id}`}>
                  <span className={styles.itemTitle}>{entry.title}</span>
                  <span className={styles.itemDate}>{formatClinicSchedule(entry.created_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}

        {!loading && lastPage > 1 && (
          <nav className={styles.pagination} aria-label="Halaman jurnal">
            <button className="secondary-button" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Sebelumnya
            </button>
            <span>Halaman {page} dari {lastPage}</span>
            <button className="secondary-button" type="button" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>
              Berikutnya
            </button>
          </nav>
        )}
      </section>
    </div>
  );
}
