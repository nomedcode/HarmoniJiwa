// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { AzureError, azureConfig, chat, embed, EMBEDDING_DIMENSIONS, type AzureConfig } from "@/lib/ai/azure";

const config: AzureConfig = {
  endpoint: "https://contoh.openai.azure.com",
  apiKey: "test-key",
  chatDeployment: "gpt-4.1-mini",
  embedDeployment: "text-embedding-3-small",
};

const vector = (fill: number) => Array.from({ length: EMBEDDING_DIMENSIONS }, () => fill);

function respond(status: number, body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("azureConfig", () => {
  it("reads the endpoint, key and deployment names from server environment variables", () => {
    expect(
      azureConfig({
        AZURE_OPENAI_ENDPOINT: "https://contoh.openai.azure.com/",
        AZURE_OPENAI_API_KEY: "k",
        AZURE_OPENAI_CHAT_DEPLOYMENT: "chat",
        AZURE_OPENAI_EMBEDDING_DEPLOYMENT: "emb",
      }),
    ).toEqual({ endpoint: "https://contoh.openai.azure.com", apiKey: "k", chatDeployment: "chat", embedDeployment: "emb" });
  });

  it("refuses a missing key or a non-https endpoint", () => {
    expect(() => azureConfig({ AZURE_OPENAI_ENDPOINT: "https://contoh.openai.azure.com" })).toThrow(AzureError);
    expect(() =>
      azureConfig({
        AZURE_OPENAI_ENDPOINT: "http://contoh.openai.azure.com",
        AZURE_OPENAI_API_KEY: "k",
        AZURE_OPENAI_CHAT_DEPLOYMENT: "chat",
        AZURE_OPENAI_EMBEDDING_DEPLOYMENT: "emb",
      }),
    ).toThrow(AzureError);
  });
});

describe("embed", () => {
  it("posts to the v1 embeddings endpoint with 1024 dimensions and returns vectors in input order", async () => {
    const fetchMock = respond(200, {
      data: [
        { index: 1, embedding: vector(0.2) },
        { index: 0, embedding: vector(0.1) },
      ],
    });

    const vectors = await embed(["satu", "dua"], config);

    expect(vectors.map((values) => values[0])).toEqual([0.1, 0.2]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://contoh.openai.azure.com/openai/v1/embeddings");
    expect(init.method).toBe("POST");
    expect(init.headers["api-key"]).toBe("test-key");
    expect(JSON.parse(init.body)).toEqual({ model: "text-embedding-3-small", input: ["satu", "dua"], dimensions: 1024 });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("rejects vectors of the wrong length", async () => {
    respond(200, { data: [{ index: 0, embedding: [0.1, 0.2] }] });
    await expect(embed(["satu"], config)).rejects.toMatchObject({ kind: "invalid" });
  });

  it("reports an HTTP error by status only, never the response body", async () => {
    respond(429, { error: { message: "prompt echo: rahasia pasien" } });
    const error = await embed(["satu"], config).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(AzureError);
    expect(error).toMatchObject({ kind: "http", status: 429 });
    expect(String((error as Error).message)).not.toContain("rahasia");
  });

  it("turns an aborted request into a timeout error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new DOMException("The operation timed out.", "TimeoutError")));
    await expect(embed(["satu"], config)).rejects.toMatchObject({ kind: "timeout" });
  });

  it("turns a failed connection into a network error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    await expect(embed(["satu"], config)).rejects.toMatchObject({ kind: "network" });
  });
});

describe("chat", () => {
  const messages = [
    { role: "system" as const, content: "aturan" },
    { role: "user" as const, content: "pertanyaan" },
  ];

  it("posts the messages to the chat deployment and returns the answer text", async () => {
    const fetchMock = respond(200, { choices: [{ message: { role: "assistant", content: "  Jawaban [1]  " } }] });

    await expect(chat(messages, config)).resolves.toBe("Jawaban [1]");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://contoh.openai.azure.com/openai/v1/chat/completions");
    const body = JSON.parse(init.body);
    expect(body.model).toBe("gpt-4.1-mini");
    expect(body.messages).toEqual(messages);
    expect(body.max_completion_tokens).toBeGreaterThan(0);
  });

  it("rejects an empty answer", async () => {
    respond(200, { choices: [{ message: { role: "assistant", content: "" } }] });
    await expect(chat(messages, config)).rejects.toMatchObject({ kind: "invalid" });
  });

  it("reports a prompt blocked by the content filter as filtered, without the body", async () => {
    respond(400, { error: { message: "The response was filtered: rahasia", code: "content_filter", status: 400 } });
    const error = await chat(messages, config).catch((reason: unknown) => reason);
    expect(error).toMatchObject({ kind: "filtered", status: 400 });
    expect(String((error as Error).message)).not.toContain("rahasia");
  });

  it("reports a filtered answer as filtered", async () => {
    respond(200, { choices: [{ finish_reason: "content_filter", message: { role: "assistant", content: "" } }] });
    await expect(chat(messages, config)).rejects.toMatchObject({ kind: "filtered" });
  });

  it("keeps other 400 errors as HTTP errors", async () => {
    respond(400, { error: { code: "invalid_request_error" } });
    await expect(chat(messages, config)).rejects.toMatchObject({ kind: "http", status: 400 });
  });
});
