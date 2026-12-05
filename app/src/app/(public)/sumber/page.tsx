import type { Metadata } from "next";
import Link from "next/link";
import { getResources } from "@/lib/resources/data";
import head from "../../(app)/page-head.module.css";
import styles from "./sumber.module.css";

export const metadata: Metadata = {
  title: "Sumber",
  description: "Bacaan singkat tentang kesehatan mental dari sumber terpercaya.",
};

export default function ResourcesPage() {
  return (
    <>
      <header className={head.head}>
        <h1>Sumber</h1>
        <p>Bacaan singkat tentang kesehatan mental, dirangkum dari sumber terpercaya. Bacaan ini untuk edukasi, bukan pengganti konsultasi.</p>
      </header>
      <ul className={styles.list}>
        {getResources().map((resource) => (
          <li key={resource.slug}>
            <Link className={styles.item} href={`/sumber/${resource.slug}`}>
              <span className={styles.category}>{resource.category}</span>
              <span className={styles.itemTitle}>{resource.title}</span>
              <span className={styles.itemSummary}>{resource.summary}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
