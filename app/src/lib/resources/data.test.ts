// @vitest-environment node
import { describe, expect, it } from "vitest";
import { getResource, getResources, parseResources } from "@/lib/resources/data";
import type { ResourceRecord } from "@/lib/resources/ingest";

const record = (slug: string, title: string): ResourceRecord => ({
  slug,
  title,
  summary: "Ringkasan singkat.",
  content: "Isi lengkap.",
  category: "Umum",
  source_name: "WHO",
  source_url: "https://www.who.int/news-room/fact-sheets/detail/depression",
  language: "id",
});

describe("parseResources", () => {
  it("returns valid records sorted by title", () => {
    const parsed = parseResources([record("tidur-cukup", "Tidur cukup"), record("cemas-wajar", "Cemas yang wajar")]);
    expect(parsed.map((r) => r.slug)).toEqual(["cemas-wajar", "tidur-cukup"]);
  });

  it("rejects a file that is not an array", () => {
    expect(() => parseResources({ slug: "x" })).toThrow(/array/);
  });

  it("names the record and the fields that fail validation", () => {
    expect(() => parseResources([record("ok-satu", "A"), { ...record("BAD SLUG", "B"), source_url: "http://x.id" }])).toThrow(
      /\[1\].*slug, source_url/,
    );
  });

  it("rejects a duplicate slug", () => {
    expect(() => parseResources([record("sama-saja", "A"), record("sama-saja", "B")])).toThrow(/duplicate slug sama-saja/);
  });
});

describe("shipped data/resources.json", () => {
  it("contains at least one valid resource", () => {
    expect(getResources().length).toBeGreaterThan(0);
  });

  it("finds a resource by slug and returns undefined for an unknown slug", () => {
    const first = getResources()[0];
    expect(getResource(first.slug)).toBe(first);
    expect(getResource("tidak-ada-di-data")).toBeUndefined();
  });
});
