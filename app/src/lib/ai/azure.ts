/**
 * Azure OpenAI v1 REST API, called with fetch: docs/DESIGN.md exception 1 allows no
 * AI SDK. Server code only (the /api/assistant route and the ingest script):
 * the key is a server environment variable, never inlined into the browser
 * bundle (it is not NEXT_PUBLIC_ and not in next.config.ts `env`).
 *
 * Errors carry a kind and an HTTP status, never Azure's response body, because
 * the body can echo the prompt.
 */

export const EMBEDDING_DIMENSIONS = 1024;
const EMBED_TIMEOUT_MS = 5_000;
const CHAT_TIMEOUT_MS = 20_000;
const MAX_ANSWER_TOKENS = 600;

export type AzureConfig = {
  endpoint: string;
  apiKey: string;
  chatDeployment: string;
  embedDeployment: string;
};

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

/** filtered: Azure's content filter blocked the prompt (HTTP 400 content_filter) or the answer. */
export type AzureErrorKind = "config" | "timeout" | "network" | "http" | "invalid" | "filtered";

export class AzureError extends Error {
  readonly kind: AzureErrorKind;
  readonly status: number;

  constructor(kind: AzureErrorKind, status = 0) {
    super(status ? `Azure OpenAI ${kind} error (HTTP ${status})` : `Azure OpenAI ${kind} error`);
    this.name = "AzureError";
    this.kind = kind;
    this.status = status;
  }
}

/** Reads the four server variables; set them with `aws amplifygen3 var set ... --secret`. */
export function azureConfig(env: Record<string, string | undefined> = process.env): AzureConfig {
  const endpoint = env.AZURE_OPENAI_ENDPOINT?.trim().replace(/\/+$/, "") ?? "";
  const apiKey = env.AZURE_OPENAI_API_KEY ?? "";
  const chatDeployment = env.AZURE_OPENAI_CHAT_DEPLOYMENT ?? "";
  const embedDeployment = env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT ?? "";
  if (!endpoint.startsWith("https://") || !apiKey || !chatDeployment || !embedDeployment) {
    throw new AzureError("config");
  }
  return { endpoint, apiKey, chatDeployment, embedDeployment };
}

async function post(config: AzureConfig, path: string, body: unknown, timeoutMs: number): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${config.endpoint}/openai/v1/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "api-key": config.apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (error) {
    throw new AzureError(error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network");
  }
  if (!response.ok) {
    // Only the error code is read; the message can echo the prompt.
    const body = (await response.json().catch(() => null)) as { error?: { code?: unknown } } | null;
    const filtered = response.status === 400 && body?.error?.code === "content_filter";
    throw new AzureError(filtered ? "filtered" : "http", response.status);
  }
  try {
    return await response.json();
  } catch {
    throw new AzureError("invalid");
  }
}

/** One vector per input, in input order. */
export async function embed(texts: string[], config: AzureConfig = azureConfig()): Promise<number[][]> {
  const result = (await post(
    config,
    "embeddings",
    { model: config.embedDeployment, input: texts, dimensions: EMBEDDING_DIMENSIONS },
    EMBED_TIMEOUT_MS,
  )) as { data?: { index?: unknown; embedding?: unknown }[] };

  const rows = Array.isArray(result?.data) ? result.data : [];
  const vectors: number[][] = [];
  for (const row of rows) {
    const values = row.embedding;
    if (
      typeof row.index !== "number" ||
      !Array.isArray(values) ||
      values.length !== EMBEDDING_DIMENSIONS ||
      !values.every((value) => typeof value === "number" && Number.isFinite(value))
    ) {
      throw new AzureError("invalid");
    }
    vectors[row.index] = values as number[];
  }
  if (vectors.length !== texts.length || vectors.some((values) => !values)) throw new AzureError("invalid");
  return vectors;
}

/** The assistant's reply text. */
export async function chat(messages: ChatMessage[], config: AzureConfig = azureConfig()): Promise<string> {
  const result = (await post(
    config,
    "chat/completions",
    { model: config.chatDeployment, messages, max_completion_tokens: MAX_ANSWER_TOKENS },
    CHAT_TIMEOUT_MS,
  )) as { choices?: { finish_reason?: unknown; message?: { content?: unknown } }[] };

  if (result?.choices?.[0]?.finish_reason === "content_filter") throw new AzureError("filtered");
  const content = result?.choices?.[0]?.message?.content;
  const answer = typeof content === "string" ? content.trim() : "";
  if (!answer) throw new AzureError("invalid");
  return answer;
}
