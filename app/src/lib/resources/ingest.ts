import { createHash } from "node:crypto";
import { EMBED_MODEL_ID } from "../ai/bedrock";

/** One curated article, as stored in data/resources.json and the `resources` table. */
export type ResourceRecord = {
  slug: string;
  title: string;
  summary: string;
  content: string;
  category: string;
  source_name: string;
  source_url: string;
  language: "id" | "en";
};

/** Field order is part of the hash: changing it re-upserts every row once. */
const FIELDS = ["slug", "title", "summary", "content", "category", "source_name", "source_url", "language"] as const;

/** Upper bounds from the table's CHECK constraints (migrations/*_resources_and_vector_search.sql). */
const MAX_LENGTH = { title: 200, summary: 600, content: 8000, category: 60, source_name: 200 } as const;

/** Characters as Postgres length() counts them (code points). */
function charCount(value: string): number {
  return [...value].length;
}

function isHttpsUrl(value: unknown): boolean {
  if (typeof value !== "string" || !value.startsWith("https://")) return false;
  try {
    return new URL(value).hostname.length > 0;
  } catch {
    return false;
  }
}

/** Returns the names of every field that would fail a table check (empty when valid). */
export function validateResource(value: unknown): string[] {
  if (typeof value !== "object" || value === null) return ["record"];
  const record = value as Record<string, unknown>;
  const errors: string[] = [];
  if (typeof record.slug !== "string" || !/^[a-z0-9-]{3,80}$/.test(record.slug)) errors.push("slug");
  for (const [field, max] of Object.entries(MAX_LENGTH)) {
    const text = record[field];
    if (typeof text !== "string" || charCount(text) < 1 || charCount(text) > max) errors.push(field);
  }
  if (!isHttpsUrl(record.source_url)) errors.push("source_url");
  if (record.language !== "id" && record.language !== "en") errors.push("language");
  return errors;
}

/**
 * sha256 over the embedding model and every stored field, so an unchanged
 * record is skipped. The model is part of the hash because changing it must
 * re-upsert and re-embed every row exactly once: vectors from two models are
 * not comparable.
 */
export function contentHash(record: ResourceRecord, model: string = EMBED_MODEL_ID): string {
  const values = FIELDS.map((field) => record[field]);
  return createHash("sha256").update(JSON.stringify([model, ...values])).digest("hex");
}

/**
 * The row an upsert writes: the table's fields only (never extra keys from the
 * data file), the hash, and a cleared embedding, so the ingest backfill embeds
 * a new or changed article again.
 */
export function toRow(record: ResourceRecord) {
  const fields = Object.fromEntries(FIELDS.map((field) => [field, record[field]])) as ResourceRecord;
  return { ...fields, content_hash: contentHash(record), embedding: null };
}

/** The text an article is embedded from: what a reader's question can match. */
export function embeddingText(record: Pick<ResourceRecord, "title" | "category" | "summary" | "content">): string {
  return `${record.title}\n${record.category}\n${record.summary}\n\n${record.content}`;
}

/** pgvector's text form, which the Data API accepts for a vector column or argument. */
export function toVectorLiteral(values: number[]): string {
  return `[${values.join(",")}]`;
}

export type ExistingRow = { slug: string; content_hash: string };

export type IngestPlan = {
  /** New or changed: upsert. */
  upsert: ResourceRecord[];
  /** Same hash as the stored row: nothing to do. */
  unchanged: string[];
  /** In the table but no longer in the data file: reported, never deleted automatically. */
  orphans: string[];
};

export function planIngest(records: ResourceRecord[], existing: ExistingRow[]): IngestPlan {
  const stored = new Map(existing.map((row) => [row.slug, row.content_hash]));
  const wanted = new Set(records.map((record) => record.slug));
  const plan: IngestPlan = { upsert: [], unchanged: [], orphans: [] };
  for (const record of records) {
    if (stored.get(record.slug) === contentHash(record)) plan.unchanged.push(record.slug);
    else plan.upsert.push(record);
  }
  plan.orphans = existing.filter((row) => !wanted.has(row.slug)).map((row) => row.slug);
  return plan;
}
