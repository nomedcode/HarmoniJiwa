import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";

// Server-only: used by the /api/assistant route handler and scripts/ingest-resources.ts.
// Never import this from a client component; it would pull the AWS SDK into the
// browser bundle and has no credentials there anyway.

export const EMBED_MODEL_ID = "cohere.embed-multilingual-v3";
export const EMBED_DIMENSIONS = 1024;
/** Cohere Embed v3 accepts at most 96 texts per call. */
export const EMBED_BATCH_LIMIT = 96;
/** Tokyo: the app, its database and the model's on-demand access are all here. */
export const BEDROCK_REGION = "ap-northeast-1";

export type EmbedInputType = "search_document" | "search_query";

type Sender = { send: (command: InvokeModelCommand) => Promise<{ body?: Uint8Array }> };

/**
 * Request body per the Bedrock Cohere Embed v3 reference. `embedding_types` is
 * left out on purpose so the response is the plain float shape.
 */
export function buildEmbedBody(texts: string[], inputType: EmbedInputType): string {
  if (texts.length < 1 || texts.length > EMBED_BATCH_LIMIT) {
    throw new RangeError(`Embed batch must hold 1-${EMBED_BATCH_LIMIT} texts, got ${texts.length}.`);
  }
  return JSON.stringify({ texts, input_type: inputType, truncate: "END" });
}

function isVector(value: unknown): value is number[] {
  return Array.isArray(value)
    && value.length === EMBED_DIMENSIONS
    && value.every((n) => typeof n === "number" && Number.isFinite(n));
}

/** Accepts `{ embeddings: number[][] }` and, defensively, `{ embeddings: { float: number[][] } }`. */
export function parseEmbeddings(raw: unknown, expected: number): number[][] {
  const field = (raw as { embeddings?: unknown } | null)?.embeddings;
  const list = Array.isArray(field) ? field : (field as { float?: unknown } | undefined)?.float;
  if (!Array.isArray(list) || list.length !== expected || !list.every(isVector)) {
    throw new Error("Respons embedding tidak valid.");
  }
  return list;
}

let sharedClient: BedrockRuntimeClient | undefined;

function defaultClient(): Sender {
  // Credentials come from the default provider chain: the compute role when
  // hosted, the developer's AWS profile when running the ingest script locally.
  sharedClient ??= new BedrockRuntimeClient({ region: BEDROCK_REGION });
  return sharedClient as unknown as Sender;
}

export async function embed(texts: string[], inputType: EmbedInputType, client: Sender = defaultClient()): Promise<number[][]> {
  const response = await client.send(new InvokeModelCommand({
    modelId: EMBED_MODEL_ID,
    contentType: "application/json",
    accept: "application/json",
    body: buildEmbedBody(texts, inputType),
  }));
  const text = new TextDecoder().decode(response.body);
  return parseEmbeddings(JSON.parse(text), texts.length);
}
