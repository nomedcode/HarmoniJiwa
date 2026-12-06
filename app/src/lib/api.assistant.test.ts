import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const token = vi.fn();
vi.mock("@/lib/backend", () => ({ backend: () => ({ rpc, auth: { token } }) }));

import { ApiError, askAssistant, searchResources } from "@/lib/api";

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

describe("askAssistant", () => {
  const fetchMock = vi.fn();
  const reply = {
    answer: "Kecemasan adalah respons alami [1].",
    sources: [{ slug: "mengenal-gangguan-kecemasan", title: "Mengenal gangguan kecemasan", similarity: 0.8 }],
    mode: "vector",
  };

  function respond(status: number, body: unknown) {
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }

  async function failure(promise: Promise<unknown>) {
    const error = await promise.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }

  beforeEach(() => {
    token.mockReset().mockResolvedValue({ data: { token: "jwt-123" }, error: null });
    fetchMock.mockReset().mockResolvedValue(respond(200, reply));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the trimmed message and history with the session token", async () => {
    const history = [
      { role: "user" as const, content: "halo" },
      { role: "assistant" as const, content: "Halo!" },
    ];

    await expect(askAssistant("  apa itu cemas  ", history)).resolves.toEqual(reply);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/assistant");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ authorization: "Bearer jwt-123", "content-type": "application/json" });
    expect(JSON.parse(init.body)).toEqual({ message: "apa itu cemas", history });
  });

  it("refuses without a session token and never calls the route", async () => {
    token.mockResolvedValue({ data: null, error: { code: "UNAUTHORIZED" } });

    const error = await failure(askAssistant("apa itu cemas"));
    expect(error.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("carries the route's message, status and code", async () => {
    fetchMock.mockResolvedValue(
      respond(429, { error: "RATE_LIMITED", message: "Batas pertanyaan per jam sudah tercapai. Coba lagi nanti." }),
    );

    const error = await failure(askAssistant("apa itu cemas"));
    expect(error.status).toBe(429);
    expect(error.message).toBe("Batas pertanyaan per jam sudah tercapai. Coba lagi nanti.");
    expect(error.payload?.code).toBe("RATE_LIMITED");
  });

  it("falls back to a generic message when the error body is not JSON", async () => {
    fetchMock.mockResolvedValue(respond(500, "<html>oops</html>"));

    const error = await failure(askAssistant("apa itu cemas"));
    expect(error.status).toBe(500);
    expect(error.message).not.toContain("html");
  });

  it("reports a network failure", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    const error = await failure(askAssistant("apa itu cemas"));
    expect(error.kind).toBe("network");
  });

  it.each([
    ["a null source", { ...reply, sources: [null] }],
    ["a source without a title", { ...reply, sources: [{ slug: "x" }] }],
    ["an unknown mode", { ...reply, mode: "bogus" }],
  ])("rejects a reply with %s", async (_name, body) => {
    fetchMock.mockResolvedValue(respond(200, body));

    const error = await failure(askAssistant("apa itu cemas"));
    expect(error.status).toBe(200);
  });

  it.each([
    [400, "INVALID_REQUEST", "Pesan tidak valid."],
    [401, "AUTH_REQUIRED", "Sesi login sudah berakhir."],
    [502, "AI_UNAVAILABLE", "Asisten sedang tidak tersedia."],
  ])("maps HTTP %i to the route's message", async (status, code, message) => {
    fetchMock.mockResolvedValue(respond(status, { error: code, message }));

    const error = await failure(askAssistant("apa itu cemas"));
    expect(error.status).toBe(status);
    expect(error.message).toBe(message);
  });

  it("ignores the message of an unknown error code", async () => {
    fetchMock.mockResolvedValue(respond(500, { error: "Internal", message: "stack trace here" }));

    const error = await failure(askAssistant("apa itu cemas"));
    expect(error.message).toBe("Asisten sedang tidak tersedia. Coba lagi sebentar lagi.");
  });

  it("turns a failed token lookup into a network ApiError", async () => {
    token.mockRejectedValue(new TypeError("Failed to fetch"));

    const error = await failure(askAssistant("apa itu cemas"));
    expect(error.kind).toBe("network");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["general", "warning"])("accepts a %s reply", async (mode) => {
    fetchMock.mockResolvedValue(respond(200, { answer: "Jawaban.", sources: [], mode }));

    await expect(askAssistant("apa itu cemas")).resolves.toMatchObject({ mode });
  });

  it("sends an empty history by default", async () => {
    await askAssistant("apa itu cemas");

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).history).toEqual([]);
  });

  it("rejects a reply without an answer or sources", async () => {
    fetchMock.mockResolvedValue(respond(200, { answer: 42 }));

    const error = await failure(askAssistant("apa itu cemas"));
    expect(error.status).toBe(200);
  });
});
