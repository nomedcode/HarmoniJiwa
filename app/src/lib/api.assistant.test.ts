import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/backend", () => ({ backend: () => ({ rpc }) }));

import { ApiError, searchResources } from "@/lib/api";

const hit = {
  id: 2,
  slug: "mengenal-gangguan-kecemasan",
  title: "Mengenal gangguan kecemasan",
  summary: "Ringkasan.",
  category: "Kecemasan",
  source_name: "WHO",
  source_url: "https://www.who.int/news-room/fact-sheets/detail/anxiety-disorders",
  rank: 1,
};

describe("searchResources", () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it("asks search_resources for the top 3 matches of the trimmed query", async () => {
    rpc.mockResolvedValueOnce({ data: [hit], error: null, status: 200 });

    await expect(searchResources("  cemas  ")).resolves.toEqual([hit]);
    expect(rpc).toHaveBeenCalledWith("search_resources", { query: "cemas", match_count: 3 });
  });

  it("returns nothing for a blank query without calling the backend", async () => {
    await expect(searchResources("   ")).resolves.toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("treats a missing or malformed body as no matches", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null, status: 200 });
    rpc.mockResolvedValueOnce({ data: { slug: "x" }, error: null, status: 200 });

    await expect(searchResources("cemas")).resolves.toEqual([]);
    await expect(searchResources("cemas")).resolves.toEqual([]);
  });

  it("turns a backend failure into an ApiError", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "fetch failed" }, status: 0 });

    const error = await searchResources("cemas").catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe("network");
  });
});
