import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getResource, getResources } from "@/lib/resources/data";
import head from "../../../(app)/page-head.module.css";
import styles from "../sumber.module.css";

// Every article is known at build time; anything else is a 404.
export const dynamicParams = false;

export function generateStaticParams() {
  return getResources().map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps<"/sumber/[slug]">): Promise<Metadata> {
  const resource = getResource((await params).slug);
  return resource ? { title: resource.title, description: resource.summary } : {};
}

export default async function ResourcePage({ params }: PageProps<"/sumber/[slug]">) {
  const resource = getResource((await params).slug);
  if (!resource) notFound();

  return (
    <article className={styles.article} lang={resource.language}>
      <Link className={styles.back} href="/sumber">← Semua bacaan</Link>
      <header className={head.head}>
        <span className={styles.category}>{resource.category}</span>
        <h1>{resource.title}</h1>
        <p>{resource.summary}</p>
      </header>
      {resource.content.split(/\n{2,}/).map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
      <p className={styles.note}>
        Dirangkum dari{" "}
        <a href={resource.source_url} target="_blank" rel="noopener noreferrer">{resource.source_name}</a>
        . Bacaan ini untuk edukasi, bukan nasihat medis. Jika kamu merasa dalam bahaya, segera hubungi layanan darurat.
      </p>
    </article>
  );
}
