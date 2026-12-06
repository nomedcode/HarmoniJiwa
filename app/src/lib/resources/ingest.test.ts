// @vitest-environment node
import { describe, expect, it } from "vitest";
import { EMBED_MODEL_ID } from "@/lib/ai/bedrock";
import {
  contentHash,
  embeddingText,
  planIngest,
  toRow,
  toVectorLiteral,
  validateResource,
  type ResourceRecord,
} from "@/lib/resources/ingest";

const base: ResourceRecord = {
  slug: "susah-tidur",
  title: "Susah tidur",
  summary: "Ringkasan singkat.",
  content: "Isi lengkap tentang tidur.",
  category: "Tidur",
  source_name: "WHO",
  source_url: "https://www.who.int/news-room/fact-sheets/detail/depression",
  language: "id",
};

describe("validateResource", () => {
  it("accepts a record that satisfies every table check", () => {
    expect(validateResource(base)).toEqual([]);
  });

  it.each([
    ["slug", { slug: "Susah Tidur" }],
    ["slug", { slug: "ab" }],
    ["title", { title: "" }],
    ["summary", { summary: "x".repeat(601) }],
    ["content", { content: "x".repeat(8001) }],
    ["category", { category: "" }],
    ["source_name", { source_name: "" }],
    ["source_url", { source_url: "http://www.who.int/x" }],
    ["source_url", { source_url: "https://" }],
    ["language", { language: "jv" }],
  ])("flags an invalid %s", (field, patch) => {
    expect(validateResource({ ...base, ...patch })).toContain(field);
  });

  it("counts characters the way Postgres does", () => {
    expect(validateResource({ ...base, summary: "🙂".repeat(600) })).toEqual([]);
  });

  it("rejects values that are not records", () => {
    expect(validateResource(null)).toContain("record");
    expect(validateResource({ ...base, title: 42 })).toContain("title");
  });
});

describe("contentHash", () => {
  it("is a stable sha256 hex digest that ignores key order", () => {
    const reordered = Object.fromEntries(Object.entries(base).reverse()) as ResourceRecord;
    expect(contentHash(base)).toMatch(/^[0-9a-f]{64}$/);
    expect(contentHash(reordered)).toBe(contentHash(base));
  });

  it.each(Object.keys(base))("changes when %s changes", (field) => {
    const changed = { ...base, [field]: field === "language" ? "en" : `${base[field as keyof ResourceRecord]}-x` };
    expect(contentHash(changed as ResourceRecord)).not.toBe(contentHash(base));
  });

  it("defaults to the current embedding model and changes with another one", () => {
    expect(contentHash(base)).toBe(contentHash(base, EMBED_MODEL_ID));
    expect(contentHash(base, "another-embed-model")).not.toBe(contentHash(base));
  });
});

describe("planIngest", () => {
  it("upserts new and changed records, skips unchanged ones and reports orphans", () => {
    const unchanged = { ...base, slug: "tetap-sama" };
    const changed = { ...base, slug: "berubah" };
    const fresh = { ...base, slug: "baru" };
    const existing = [
      { slug: "tetap-sama", content_hash: contentHash(unchanged) },
      { slug: "berubah", content_hash: "hash-lama" },
      { slug: "dihapus-dari-data", content_hash: "apa-saja" },
    ];

    const plan = planIngest([unchanged, changed, fresh], existing);

    expect(plan.upsert.map((record) => record.slug)).toEqual(["berubah", "baru"]);
    expect(plan.unchanged).toEqual(["tetap-sama"]);
    expect(plan.orphans).toEqual(["dihapus-dari-data"]);
  });

  it("upserts a row whose stored hash was made under another embedding model", () => {
    const existing = [{ slug: base.slug, content_hash: contentHash(base, "another-embed-model") }];
    expect(planIngest([base], existing).upsert).toEqual([base]);
  });
});

describe("toRow", () => {
  it("writes only the table's fields plus the hash, and clears the embedding for the backfill", () => {
    const row = toRow({ ...base, embedding: "[9]", owner_id: "x" } as ResourceRecord);

    expect(Object.keys(row).sort()).toEqual(
      ["category", "content", "content_hash", "embedding", "language", "slug", "source_name", "source_url", "summary", "title"],
    );
    expect(row.content_hash).toBe(contentHash(base));
    expect(row.embedding).toBeNull();
  });
});

describe("embeddingText", () => {
  it("joins what a reader's question can match: title, category, summary and content", () => {
    expect(embeddingText(base)).toBe("Susah tidur\nTidur\nRingkasan singkat.\n\nIsi lengkap tentang tidur.");
  });
});

describe("toVectorLiteral", () => {
  it("formats a vector the way the Data API takes it", () => {
    expect(toVectorLiteral([0.5, -1, 0])).toBe("[0.5,-1,0]");
  });
});
