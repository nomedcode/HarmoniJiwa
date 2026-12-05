import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getResources } from "@/lib/resources/data";
import { contentHash } from "@/lib/resources/ingest";
import { anonClient, deleteCreatedUsers, newUser, serviceClient, type Client } from "./helpers";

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

});

describe("match_resources", () => {
  type Match = { slug: string; similarity: number; content: string };
  const slugs = getResources().map((record) => record.slug);
  let member: Client;

  /** A 1024-dimension vector pointing along `axis`, as the Data API takes it. */
  function axisVector(axis: number, nudge = 0): string {
    const values = Array.from({ length: 1024 }, (_, index) => (index === axis ? 1 : index === axis + 1 ? nudge : 0));
    return `[${values.join(",")}]`;
  }

  async function match(args: Record<string, unknown>, client: Client = member): Promise<Match[]> {
    const { data, error } = await client.rpc("match_resources", args);
    expect(error).toBeNull();
    return data as Match[];
  }

  // Synthetic embeddings: article i points along axis 10*i, so the nearest article is known.
  beforeAll(async () => {
    member = (await newUser("match")).client;
    for (const [index, slug] of slugs.entries()) {
      const { error } = await serviceClient().from("resources").update({ embedding: axisVector(index * 10) }).eq("slug", slug);
      if (error) throw new Error(`seed embedding ${slug}: ${error.code} ${error.message}`);
    }
  });

  afterAll(deleteCreatedUsers);

  it("ranks articles by cosine similarity and returns the content for answering", async () => {
    const hits = await match({ query_embedding: axisVector(10, 0.2), match_count: 3 });
    expect(hits[0].slug).toBe(slugs[1]);
    expect(hits[0].similarity).toBeCloseTo(1 / Math.sqrt(1.04), 5);
    expect(hits[0].content.length).toBeGreaterThan(0);
    expect(hits.map((hit) => hit.similarity)).toEqual([...hits.map((hit) => hit.similarity)].sort((a, b) => b - a));
  });

  it("drops articles under min_similarity", async () => {
    const hits = await match({ query_embedding: axisVector(10), match_count: 3, min_similarity: 0.5 });
    expect(hits.map((hit) => hit.slug)).toEqual([slugs[1]]);
  });

  it("returns at least 1 and at most 10 rows", async () => {
    await expect(match({ query_embedding: axisVector(0), match_count: 0 })).resolves.toHaveLength(1);
    expect((await match({ query_embedding: axisVector(0), match_count: 1000 })).length).toBeLessThanOrEqual(10);
  });

  it("is refused to visitors", async () => {
    const { error } = await visitor.rpc("match_resources", { query_embedding: axisVector(0), match_count: 1 });
    expect(error).not.toBeNull();
  });
});
