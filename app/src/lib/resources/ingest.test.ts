// @vitest-environment node
import { describe, expect, it } from "vitest";
import { contentHash, planIngest, toEmbeddingText, validateResource, type ResourceRecord } from "@/lib/resources/ingest";

const MODEL = "cohere.embed-multilingual-v3";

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
    expect(contentHash(base, MODEL)).toMatch(/^[0-9a-f]{64}$/);
    expect(contentHash(reordered, MODEL)).toBe(contentHash(base, MODEL));
  });

  it.each(Object.keys(base))("changes when %s changes", (field) => {
    const changed = { ...base, [field]: field === "language" ? "en" : `${base[field as keyof ResourceRecord]}-x` };
    expect(contentHash(changed as ResourceRecord, MODEL)).not.toBe(contentHash(base, MODEL));
  });

  it("changes when the embedding model changes", () => {
    expect(contentHash(base, "cohere.embed-english-v3")).not.toBe(contentHash(base, MODEL));
  });
});

describe("toEmbeddingText", () => {
  it("embeds the title, summary and content together", () => {
    expect(toEmbeddingText(base)).toBe("Susah tidur\n\nRingkasan singkat.\n\nIsi lengkap tentang tidur.");
  });
});

describe("planIngest", () => {
  it("embeds new and changed records, skips unchanged ones and reports orphans", () => {
    const unchanged = { ...base, slug: "tetap-sama" };
    const changed = { ...base, slug: "berubah" };
    const fresh = { ...base, slug: "baru" };
    const existing = [
      { slug: "tetap-sama", content_hash: contentHash(unchanged, MODEL) },
      { slug: "berubah", content_hash: "hash-lama" },
      { slug: "dihapus-dari-data", content_hash: "apa-saja" },
    ];

    const plan = planIngest([unchanged, changed, fresh], existing, MODEL);

    expect(plan.embed.map((record) => record.slug)).toEqual(["berubah", "baru"]);
    expect(plan.unchanged).toEqual(["tetap-sama"]);
    expect(plan.orphans).toEqual(["dihapus-dari-data"]);
  });
});
