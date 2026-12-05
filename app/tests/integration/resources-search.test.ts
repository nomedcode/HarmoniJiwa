import { beforeAll, describe, expect, it } from "vitest";
import { getResources } from "@/lib/resources/data";
import { contentHash } from "@/lib/resources/ingest";
import { anonClient, serviceClient } from "./helpers";

type Hit = { slug: string; rank: number };

const visitor = anonClient();

async function search(query: string, matchCount?: number): Promise<Hit[]> {
  const { data, error } = await visitor.rpc("search_resources", { query, match_count: matchCount });
  expect(error).toBeNull();
  return data as Hit[];
}

// The same rows scripts/ingest-resources.ts writes, so the table matches the repo data.
beforeAll(async () => {
  const rows = getResources().map((record) => ({ ...record, content_hash: contentHash(record) }));
  const { error } = await serviceClient().from("resources").upsert(rows, { onConflict: "slug" });
  if (error) throw new Error(`seed resources: ${error.code} ${error.message}`);
});

describe("search_resources", () => {
  it("finds an article by a word inside a title word ('cemas' in 'kecemasan')", async () => {
    const hits = await search("cemas");
    expect(hits[0]?.slug).toBe("mengenal-gangguan-kecemasan");
  });

  it("still finds it when another query word is not in the article title", async () => {
    const hits = await search("saya cemas berlebihan");
    expect(hits[0]?.slug).toBe("mengenal-gangguan-kecemasan");
  });

  it("finds an article by a word that only appears in its content", async () => {
    const hits = await search("relaksasi");
    expect(hits.map((hit) => hit.slug)).toEqual(["mengenal-gangguan-kecemasan"]);
  });

  it("returns only the listed columns", async () => {
    const [hit] = await search("depresi");
    expect(Object.keys(hit).sort()).toEqual(
      ["category", "id", "rank", "slug", "source_name", "source_url", "summary", "title"],
    );
  });

  it.each(["zzqxv", "", "   ", "&|!():*", "-zzqxv", "zzqxv or zzqyy"])("returns nothing for %j", async (query) => {
    await expect(search(query)).resolves.toEqual([]);
  });

  it("returns at least 1 and at most 10 rows", async () => {
    await expect(search("mental", 0)).resolves.toHaveLength(1);
    expect((await search("mental", 1000)).length).toBeLessThanOrEqual(10);
  });

  it("no longer exposes the vector search", async () => {
    const { error } = await visitor.rpc("match_resources", { query_embedding: "[0]", match_count: 1 });
    expect(error).not.toBeNull();
  });
});
