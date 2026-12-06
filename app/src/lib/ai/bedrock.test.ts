// @vitest-environment node
import {
  AccessDeniedException,
  ConverseCommand,
  InvokeModelCommand,
  ModelTimeoutException,
  ThrottlingException,
  ValidationException,
} from "@aws-sdk/client-bedrock-runtime";
import { describe, expect, it, vi } from "vitest";
import {
  BedrockError,
  CHAT_MODEL_ID,
  EMBEDDING_DIMENSIONS,
  EMBED_MODEL_ID,
  MAX_EMBED_TEXTS,
  chat,
  embed,
  toConverse,
  type ChatMessage,
  type ChatSender,
  type EmbedSender,
} from "@/lib/ai/bedrock";

const vector = (fill: number, length = EMBEDDING_DIMENSIONS) => Array.from({ length }, () => fill);

/** An embed sender that answers like InvokeModel: the JSON body as bytes. */
function embedSender(responseBody: unknown) {
  return vi.fn<EmbedSender>(async () => ({
    body: new TextEncoder().encode(typeof responseBody === "string" ? responseBody : JSON.stringify(responseBody)),
  }));
}

function chatSender(output: { stopReason?: string; content?: { text?: string }[] }) {
  return vi.fn<ChatSender>(async () => ({
    stopReason: output.stopReason ?? "end_turn",
    output: { message: { role: "assistant", content: output.content ?? [] } },
  }));
}

const failing = (error: unknown) =>
  vi.fn(async () => {
    throw error;
  });

const asBody = (command: InvokeModelCommand) => JSON.parse(command.input.body as string);

describe("embed", () => {
  it("invokes the Cohere multilingual model as JSON and passes the input type through", async () => {
    const send = embedSender({ embeddings: [vector(0.5)], response_type: "embeddings_floats" });

    await expect(embed(["cemas sebelum ujian"], "search_query", send)).resolves.toEqual([vector(0.5)]);

    const command = send.mock.calls[0][0];
    expect(command).toBeInstanceOf(InvokeModelCommand);
    expect(command.input).toMatchObject({ modelId: EMBED_MODEL_ID, contentType: "application/json", accept: "application/json" });
    expect(asBody(command)).toEqual({ texts: ["cemas sebelum ujian"], input_type: "search_query", truncate: "END" });

    const documents = embedSender({ embeddings: [vector(0.1)] });
    await embed(["artikel"], "search_document", documents);
    expect(asBody(documents.mock.calls[0][0]).input_type).toBe("search_document");
  });

  it("cuts each text to 2048 characters", async () => {
    const send = embedSender({ embeddings: [vector(0.1)] });
    await embed(["a".repeat(3000)], "search_document", send);
    expect(asBody(send.mock.calls[0][0]).texts).toEqual(["a".repeat(2048)]);
  });

  it("returns vectors in input order", async () => {
    const send = embedSender({ embeddings: [vector(0.1), vector(0.2)] });
    const vectors = await embed(["satu", "dua"], "search_document", send);
    expect(vectors.map((values) => values[0])).toEqual([0.1, 0.2]);
  });

  it("also reads the typed float shape", async () => {
    const send = embedSender({ embeddings: { float: [vector(0.3)] } });
    await expect(embed(["satu"], "search_query", send)).resolves.toEqual([vector(0.3)]);
  });

  it("accepts exactly 96 texts and rejects 97 or none before calling Bedrock", async () => {
    const ok = embedSender({ embeddings: Array.from({ length: MAX_EMBED_TEXTS }, () => vector(0)) });
    await expect(embed(Array(MAX_EMBED_TEXTS).fill("x"), "search_document", ok)).resolves.toHaveLength(96);

    const send = embedSender({ embeddings: [] });
    await expect(embed(Array(MAX_EMBED_TEXTS + 1).fill("x"), "search_document", send)).rejects.toThrow(RangeError);
    await expect(embed([], "search_document", send)).rejects.toThrow(RangeError);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ["a vector with the wrong dimension", { embeddings: [vector(0.1, 1023)] }],
    ["a missing embeddings field", { id: "x" }],
    ["fewer vectors than texts", { embeddings: [] }],
    ["more vectors than texts", { embeddings: [vector(0.1), vector(0.1)] }],
    ["a non-numeric value", { embeddings: [[...vector(0.1, 1023), "x"]] }],
    ["a null value", { embeddings: [[...vector(0.1, 1023), null]] }],
    ["bad JSON", "not json"],
  ])("rejects %s as invalid", async (_label, body) => {
    await expect(embed(["satu"], "search_query", embedSender(body))).rejects.toMatchObject({ kind: "invalid" });
  });

  it("rejects a response without a body as invalid", async () => {
    const send = vi.fn(async () => ({}));
    await expect(embed(["satu"], "search_query", send)).rejects.toMatchObject({ kind: "invalid" });
  });
});

describe("chat", () => {
  const messages: ChatMessage[] = [
    { role: "system", content: "aturan" },
    { role: "user", content: "pertanyaan" },
  ];

  it("sends the converted messages to the chat model and returns the trimmed answer", async () => {
    const send = chatSender({ content: [{ text: "  Jawaban " }, { text: "[1]  " }] });

    await expect(chat(messages, send)).resolves.toBe("Jawaban [1]");

    const command = send.mock.calls[0][0];
    expect(command).toBeInstanceOf(ConverseCommand);
    expect(command.input).toEqual({
      modelId: CHAT_MODEL_ID,
      system: [{ text: "aturan" }],
      messages: [{ role: "user", content: [{ text: "pertanyaan" }] }],
      inferenceConfig: { maxTokens: 600 },
    });
  });

  it("chats with Amazon Nova 2 Lite through the global inference profile", () => {
    expect(CHAT_MODEL_ID).toBe("global.amazon.nova-2-lite-v1:0");
  });

  it("rejects an empty answer", async () => {
    await expect(chat(messages, chatSender({ content: [{ text: "  " }] }))).rejects.toMatchObject({ kind: "invalid" });
    await expect(chat(messages, chatSender({ content: [] }))).rejects.toMatchObject({ kind: "invalid" });
  });

  it.each(["content_filtered", "guardrail_intervened"])("reports stop reason %s as filtered", async (stopReason) => {
    const error = await chat(messages, chatSender({ stopReason, content: [{ text: "sebagian" }] })).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(BedrockError);
    expect(error).toMatchObject({ kind: "filtered" });
  });
});

describe("toConverse", () => {
  const roles = (messages: { role?: string }[]) => messages.map((message) => message.role);
  const alternates = (messages: { role?: string }[]) =>
    messages.every((message, i) => i === 0 || message.role !== messages[i - 1].role);

  it("turns leading system messages into system blocks", () => {
    const result = toConverse([
      { role: "system", content: "satu" },
      { role: "system", content: "dua" },
      { role: "user", content: "halo" },
    ]);
    expect(result.system).toEqual([{ text: "satu" }, { text: "dua" }]);
    expect(result.messages).toEqual([{ role: "user", content: [{ text: "halo" }] }]);
  });

  it("keeps a plain alternating history as is", () => {
    const result = toConverse([
      { role: "system", content: "aturan" },
      { role: "user", content: "halo" },
      { role: "assistant", content: "hai" },
      { role: "user", content: "tanya" },
    ]);
    expect(roles(result.messages)).toEqual(["user", "assistant", "user"]);
  });

  it("puts a later system message at the front of the next user message, after the history", () => {
    const result = toConverse([
      { role: "system", content: "aturan" },
      { role: "user", content: "halo" },
      { role: "assistant", content: "hai" },
      { role: "system", content: "PENGINGAT" },
      { role: "user", content: "tanya" },
    ]);
    expect(result.system).toEqual([{ text: "aturan" }]);
    expect(result.messages).toEqual([
      { role: "user", content: [{ text: "halo" }] },
      { role: "assistant", content: [{ text: "hai" }] },
      { role: "user", content: [{ text: "PENGINGAT" }, { text: "tanya" }] },
    ]);
  });

  it("merges history ending on a user turn with the reminder and the question into one user message", () => {
    const result = toConverse([
      { role: "system", content: "aturan" },
      { role: "user", content: "halo" },
      { role: "assistant", content: "hai" },
      { role: "user", content: "riwayat terakhir" },
      { role: "system", content: "PENGINGAT" },
      { role: "user", content: "tanya" },
    ]);
    expect(result.messages).toEqual([
      { role: "user", content: [{ text: "halo" }] },
      { role: "assistant", content: [{ text: "hai" }] },
      { role: "user", content: [{ text: "riwayat terakhir" }, { text: "PENGINGAT" }, { text: "tanya" }] },
    ]);
    expect(alternates(result.messages)).toBe(true);
  });

  it("drops assistant turns before the first user turn", () => {
    const result = toConverse([
      { role: "system", content: "aturan" },
      { role: "assistant", content: "sapaan" },
      { role: "assistant", content: "lagi" },
      { role: "user", content: "halo" },
      { role: "assistant", content: "hai" },
      { role: "system", content: "PENGINGAT" },
      { role: "user", content: "tanya" },
    ]);
    expect(result.messages[0].role).toBe("user");
    expect(result.messages[0].content).toEqual([{ text: "halo" }]);
    expect(alternates(result.messages)).toBe(true);
  });

  it("merges consecutive assistant turns", () => {
    const result = toConverse([
      { role: "user", content: "halo" },
      { role: "assistant", content: "a" },
      { role: "assistant", content: "b" },
      { role: "user", content: "tanya" },
    ]);
    expect(result.messages[1]).toEqual({ role: "assistant", content: [{ text: "a" }, { text: "b" }] });
    expect(alternates(result.messages)).toBe(true);
  });

  it("reduces an all-assistant history plus the question to a single user message", () => {
    const result = toConverse([
      { role: "system", content: "aturan" },
      { role: "assistant", content: "a" },
      { role: "assistant", content: "b" },
      { role: "system", content: "PENGINGAT" },
      { role: "user", content: "tanya" },
    ]);
    expect(result.messages).toEqual([{ role: "user", content: [{ text: "PENGINGAT" }, { text: "tanya" }] }]);
  });

  it("throws on an empty conversation or one that does not end with a user message", () => {
    expect(() => toConverse([])).toThrow(Error);
    expect(() => toConverse([{ role: "system", content: "aturan" }])).toThrow(Error);
    expect(() =>
      toConverse([
        { role: "user", content: "halo" },
        { role: "assistant", content: "hai" },
      ]),
    ).toThrow(Error);
  });
});

describe("error mapping", () => {
  const send = (error: unknown) => embed(["rahasia"], "search_query", failing(error));
  const caught = (error: unknown) => send(error).catch((reason: unknown) => reason);

  it.each([
    ["ThrottlingException", new ThrottlingException({ message: "prompt echo rahasia", $metadata: { httpStatusCode: 429 } }), 429],
    ["AccessDeniedException", new AccessDeniedException({ message: "prompt echo rahasia", $metadata: { httpStatusCode: 403 } }), 403],
    ["ValidationException", new ValidationException({ message: "prompt echo rahasia", $metadata: { httpStatusCode: 400 } }), 400],
  ])("maps %s to an http error with its status and never the SDK message", async (_name, error, status) => {
    const result = await caught(error);
    expect(result).toBeInstanceOf(BedrockError);
    expect(result).toMatchObject({ kind: "http", status });
    expect((result as Error).message).toBe(`Amazon Bedrock http error (HTTP ${status})`);
    expect((result as Error).message).not.toContain("rahasia");
  });

  it.each([
    ["TimeoutError", Object.assign(new Error("rahasia"), { name: "TimeoutError" })],
    ["AbortError", Object.assign(new Error("rahasia"), { name: "AbortError" })],
    ["a DOMException timeout", new DOMException("The operation timed out.", "TimeoutError")],
    [
      "ModelTimeoutException",
      new ModelTimeoutException({ message: "rahasia", $metadata: { httpStatusCode: 408 } }),
    ],
  ])("maps %s to a timeout", async (_name, error) => {
    const result = await caught(error);
    expect(result).toMatchObject({ kind: "timeout" });
    expect((result as Error).message).not.toContain("rahasia");
  });

  it("maps a credentials failure to config", async () => {
    const error = Object.assign(new Error("Could not load credentials rahasia"), { name: "CredentialsProviderError" });
    const result = await caught(error);
    expect(result).toMatchObject({ kind: "config" });
    expect((result as Error).message).toBe("Amazon Bedrock config error");
  });

  it("maps a failed connection and unknown values to network", async () => {
    expect(await caught(new TypeError("fetch failed"))).toMatchObject({ kind: "network" });
    expect(await caught("boom")).toMatchObject({ kind: "network" });
    expect(await caught(null)).toMatchObject({ kind: "network" });
  });

  it("passes a BedrockError through unchanged", async () => {
    const original = new BedrockError("filtered", 400);
    expect(await caught(original)).toBe(original);
  });

  it("maps chat failures the same way", async () => {
    const error = new ThrottlingException({ message: "rahasia", $metadata: { httpStatusCode: 429 } });
    await expect(chat([{ role: "user", content: "halo" }], failing(error))).rejects.toMatchObject({
      kind: "http",
      status: 429,
    });
  });
});
