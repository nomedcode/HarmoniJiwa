import {
  BedrockRuntimeClient,
  ConverseCommand,
  InvokeModelCommand,
  type Message,
  type SystemContentBlock,
} from "@aws-sdk/client-bedrock-runtime";

/**
 * Amazon Bedrock, called with the AWS SDK. Server code only (the
 * /api/assistant route and the ingest script). There are no API keys:
 * credentials come from the AWS default provider chain, the Amplify
 * environment execution role when hosted and the developer's AWS profile for
 * the ingest script.
 *
 * Errors carry a kind and an HTTP status, never the SDK's message, because a
 * provider message can echo the prompt.
 */

export const EMBEDDING_DIMENSIONS = 1024;
export const EMBED_MODEL_ID = "cohere.embed-multilingual-v3";
/** Nova 2 Lite is offered only through the global profile, so chat may run in any commercial AWS region. */
export const CHAT_MODEL_ID = "global.amazon.nova-2-lite-v1:0";
/** Cohere Embed v3 accepts at most 96 texts per call. */
export const MAX_EMBED_TEXTS = 96;
const MAX_EMBED_CHARS = 2048;
const REGION = "ap-southeast-2";
const EMBED_TIMEOUT_MS = 5_000;
// The route's maxDuration is 30 s; leave room for retrieval and the quota call.
const CHAT_TIMEOUT_MS = 20_000;
const MAX_ANSWER_TOKENS = 600;

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/** filtered: Bedrock's content filter or a guardrail stopped the answer. */
export type BedrockErrorKind = "config" | "timeout" | "network" | "http" | "invalid" | "filtered";

export class BedrockError extends Error {
  readonly kind: BedrockErrorKind;
  readonly status: number;

  constructor(kind: BedrockErrorKind, status = 0) {
    super(status ? `Amazon Bedrock ${kind} error (HTTP ${status})` : `Amazon Bedrock ${kind} error`);
    this.name = "BedrockError";
    this.kind = kind;
    this.status = status;
  }
}

/** Sends one command; tests pass a fake, production uses the shared client. */
export type EmbedSender = (command: InvokeModelCommand) => Promise<{ body?: Uint8Array }>;
export type ChatSender = (command: ConverseCommand) => Promise<{
  stopReason?: string;
  output?: { message?: { content?: { text?: string }[] } };
}>;

let sharedClient: BedrockRuntimeClient | undefined;

/** Lazy, so importing this module never needs credentials. */
function client(): BedrockRuntimeClient {
  sharedClient ??= new BedrockRuntimeClient({ region: REGION, maxAttempts: 2 });
  return sharedClient;
}

const defaultEmbedSender: EmbedSender = (command) =>
  client().send(command, { abortSignal: AbortSignal.timeout(EMBED_TIMEOUT_MS) });

const defaultChatSender: ChatSender = (command) =>
  client().send(command, { abortSignal: AbortSignal.timeout(CHAT_TIMEOUT_MS) });

/** Maps any failure to a BedrockError without keeping the SDK's message. */
function toBedrockError(error: unknown): BedrockError {
  if (error instanceof BedrockError) return error;
  const { name, $metadata } = (error ?? {}) as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  if (name === "TimeoutError" || name === "AbortError" || name === "ModelTimeoutException") {
    return new BedrockError("timeout");
  }
  if (name === "CredentialsProviderError") return new BedrockError("config");
  const status = $metadata?.httpStatusCode;
  if (typeof status === "number") return new BedrockError("http", status);
  return new BedrockError("network");
}

/**
 * Converse wants alternating turns that start and end with the user. The
 * route sends [system rules, browser history, system reminder, question], so:
 * system messages before any turn become system blocks (with no history, the
 * reminder joins them); a later system message moves to the front of the next
 * user message (it stays after the history, which the browser can forge);
 * assistant turns before the first user turn are dropped; and neighbours with
 * the same role are merged.
 */
export function toConverse(messages: ChatMessage[]): { system: SystemContentBlock[]; messages: Message[] } {
  const system: SystemContentBlock[] = [];
  const turns: { role: "user" | "assistant"; texts: string[] }[] = [];
  let pending: string[] = [];
  let leading = true;

  for (const { role, content } of messages) {
    if (role === "system") {
      if (leading) system.push({ text: content });
      else pending.push(content);
      continue;
    }
    leading = false;
    if (role === "assistant" && turns.length === 0) continue;
    const texts = role === "user" ? [...pending, content] : [content];
    if (role === "user") pending = [];
    const last = turns[turns.length - 1];
    if (last?.role === role) last.texts.push(...texts);
    else turns.push({ role, texts });
  }

  if (turns.length === 0 || turns[turns.length - 1].role !== "user") {
    throw new Error("A conversation must end with a user message.");
  }
  return { system, messages: turns.map(({ role, texts }) => ({ role, content: texts.map((text) => ({ text })) })) };
}

function isVector(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === EMBEDDING_DIMENSIONS &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
}

/** One vector per input, in input order. */
export async function embed(
  texts: string[],
  inputType: "search_query" | "search_document",
  send: EmbedSender = defaultEmbedSender,
): Promise<number[][]> {
  if (texts.length < 1 || texts.length > MAX_EMBED_TEXTS) {
    throw new RangeError(`Embed batch must hold 1-${MAX_EMBED_TEXTS} texts, got ${texts.length}.`);
  }
  const command = new InvokeModelCommand({
    modelId: EMBED_MODEL_ID,
    contentType: "application/json",
    accept: "application/json",
    body: JSON.stringify({ texts: texts.map((text) => text.slice(0, MAX_EMBED_CHARS)), input_type: inputType, truncate: "END" }),
  });

  let body: Uint8Array | undefined;
  try {
    body = (await send(command)).body;
  } catch (error) {
    throw toBedrockError(error);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new BedrockError("invalid");
  }
  // `{ embeddings: number[][] }`, or defensively `{ embeddings: { float: number[][] } }`.
  const field = (parsed as { embeddings?: unknown } | null)?.embeddings;
  const vectors = Array.isArray(field) ? field : (field as { float?: unknown } | null | undefined)?.float;
  if (!Array.isArray(vectors) || vectors.length !== texts.length || !vectors.every(isVector)) {
    throw new BedrockError("invalid");
  }
  return vectors;
}

/** The assistant's reply text. */
export async function chat(messages: ChatMessage[], send: ChatSender = defaultChatSender): Promise<string> {
  const command = new ConverseCommand({
    modelId: CHAT_MODEL_ID,
    ...toConverse(messages),
    inferenceConfig: { maxTokens: MAX_ANSWER_TOKENS },
  });

  let result: Awaited<ReturnType<ChatSender>>;
  try {
    result = await send(command);
  } catch (error) {
    throw toBedrockError(error);
  }

  if (result.stopReason === "content_filtered" || result.stopReason === "guardrail_intervened") {
    throw new BedrockError("filtered");
  }
  const blocks = result.output?.message?.content ?? [];
  const answer = blocks
    .map((block) => (typeof block.text === "string" ? block.text : ""))
    .join("")
    .trim();
  if (!answer) throw new BedrockError("invalid");
  return answer;
}
