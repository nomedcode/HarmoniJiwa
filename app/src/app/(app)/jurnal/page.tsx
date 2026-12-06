import type { Metadata } from "next";
import { JournalList } from "@/components/journal/JournalList";
import styles from "../page-head.module.css";

export const metadata: Metadata = {
  title: "Jurnal",
  description: "Catatan pribadi yang hanya bisa kamu baca.",
  robots: { index: false, follow: false },
};

export default function JournalPage() {
  return (
    <>
      <header className={styles.head}>
        <h1>Jurnal</h1>
        <p>Tulis apa yang kamu rasakan. Catatan tersimpan di akunmu dan tidak dibagikan ke siapa pun, termasuk tim klinik.</p>
      </header>
      <JournalList />
    </>
  );
}
