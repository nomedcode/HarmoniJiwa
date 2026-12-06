/**
 * Upserts data/resources.json into the `resources` table, then backfills the
 * Azure OpenAI embedding of every row that has none. search_resources() finds
 * rows by full-text and trigram match; match_resources() by embedding.
 *
 *   cd app
 *   AMPLIFY_BACKEND_URL=<backend url> npx tsx scripts/ingest-resources.ts --dry-run
 *   AMPLIFY_BACKEND_URL=<backend url> AZURE_OPENAI_ENDPOINT=... AZURE_OPENAI_API_KEY=... \
 *     AZURE_OPENAI_CHAT_DEPLOYMENT=... AZURE_OPENAI_EMBEDDING_DEPLOYMENT=... \
 *     npx tsx scripts/ingest-resources.ts
 *
 * Writes need service_role, so the client signs with the caller's AWS
 * credentials (default provider chain); the publishable key is never used here.
 * Idempotent: unchanged rows are skipped by content hash, a new or changed row
 * gets its embedding cleared and re-made, and a failed run is finished by the
 * next one. Rows missing from the data file are only reported.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { azureConfig, embed, type AzureConfig } from "../src/lib/ai/azure";
import {
  embeddingText,
  planIngest,
  toRow,
  toVectorLiteral,
  validateResource,
  type ExistingRow,
  type ResourceRecord,
} from "../src/lib/resources/ingest";

const DATA_FILE = resolve(process.cwd(), "data/resources.json");
/** Inputs per embeddings request. */
const EMBED_BATCH = 16;

type Service = ReturnType<typeof createClient>;
type Unembedded = Pick<ResourceRecord, "slug" | "title" | "category" | "summary" | "content">;

function fail(message: string): never {
  console.error(`ingest-resources: ${message}`);
  process.exit(1);
}

function loadRecords(): ResourceRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(DATA_FILE, "utf8"));
  } catch (error) {
    fail(`cannot read ${DATA_FILE} (run from app/): ${(error as Error).message}`);
  }
  if (!Array.isArray(parsed)) fail("data file must be a JSON array of resources");

  const problems: string[] = [];
  const seen = new Set<string>();
  parsed.forEach((value, index) => {
    const errors = validateResource(value);
    const slug = (value as { slug?: unknown } | null)?.slug;
    if (errors.length > 0) problems.push(`#${index} (${String(slug)}): ${errors.join(", ")}`);
    if (typeof slug === "string") {
      if (seen.has(slug)) problems.push(`#${index}: duplicate slug ${slug}`);
      seen.add(slug);
    }
  });
  if (problems.length > 0) fail(`invalid records:\n  ${problems.join("\n  ")}`);
  return parsed as ResourceRecord[];
}

async function unembeddedRows(service: Service): Promise<Unembedded[]> {
  const { data, error } = await service
    .from("resources")
    .select("slug, title, category, summary, content")
    .is("embedding", null)
    .order("slug");
  if (error) fail(`reading rows without an embedding: ${error.code} ${error.message}`);
  return (data ?? []) as Unembedded[];
}

async function backfillEmbeddings(service: Service, rows: Unembedded[], config: AzureConfig): Promise<void> {
  for (let start = 0; start < rows.length; start += EMBED_BATCH) {
    const batch = rows.slice(start, start + EMBED_BATCH);
    const vectors = await embed(batch.map(embeddingText), config);
    for (const [index, row] of batch.entries()) {
      const { error } = await service
        .from("resources")
        .update({ embedding: toVectorLiteral(vectors[index]) })
        .eq("slug", row.slug);
      if (error) fail(`storing the embedding of ${row.slug}: ${error.code} ${error.message}`);
    }
  }
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const backendUrl = process.env.AMPLIFY_BACKEND_URL;
  if (!backendUrl) fail("AMPLIFY_BACKEND_URL must be set");

  const records = loadRecords();
  const service = createClient(backendUrl, { awsCredentialsProvider: fromNodeProviderChain() });

  const { data: existing, error: readError } = await service.from("resources").select("slug, content_hash");
  if (readError) fail(`reading existing rows: ${readError.code} ${readError.message}`);

  const plan = planIngest(records, (existing ?? []) as ExistingRow[]);
  console.log(`records: ${records.length}, to upsert: ${plan.upsert.length}, unchanged: ${plan.unchanged.length}`);
  if (plan.orphans.length > 0) {
    console.warn(`in the table but not in the data file (not deleted): ${plan.orphans.join(", ")}`);
  }

  if (dryRun) {
    const toEmbed = new Set([...plan.upsert.map((record) => record.slug), ...(await unembeddedRows(service)).map((row) => row.slug)]);
    console.log(`dry run: nothing written; would embed ${toEmbed.size}`);
    return;
  }

  if (plan.upsert.length > 0) {
    const { error } = await service.from("resources").upsert(plan.upsert.map(toRow), { onConflict: "slug" });
    if (error) fail(`upserting: ${error.code} ${error.message}`);
    console.log(`upserted ${plan.upsert.length}`);
  }

  const missing = await unembeddedRows(service);
  if (missing.length === 0) {
    console.log("embeddings: every row has one");
    return;
  }
  let config: AzureConfig;
  try {
    config = azureConfig();
  } catch {
    fail(`set the AZURE_OPENAI_* variables to embed ${missing.length} row(s)`);
  }
  await backfillEmbeddings(service, missing, config);
  console.log(`embedded ${missing.length}`);
}

main().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
