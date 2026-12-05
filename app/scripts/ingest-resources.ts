/**
 * Upserts data/resources.json into the `resources` table, where
 * search_resources() finds it by full-text and trigram match.
 *
 *   cd app
 *   AMPLIFY_BACKEND_URL=<backend url> npx tsx scripts/ingest-resources.ts --dry-run
 *   AMPLIFY_BACKEND_URL=<backend url> npx tsx scripts/ingest-resources.ts
 *
 * Writes need service_role, so the client signs with the caller's AWS
 * credentials (default provider chain); the publishable key is never used here.
 * Unchanged rows are skipped by content hash; rows missing from the data file
 * are only reported.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import {
  contentHash,
  planIngest,
  validateResource,
  type ExistingRow,
  type ResourceRecord,
} from "../src/lib/resources/ingest";

const DATA_FILE = resolve(process.cwd(), "data/resources.json");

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
  if (dryRun || plan.upsert.length === 0) {
    console.log(dryRun ? "dry run: nothing written" : "nothing to do");
    return;
  }

  const rows = plan.upsert.map((record) => ({ ...record, content_hash: contentHash(record) }));
  const { error } = await service.from("resources").upsert(rows, { onConflict: "slug" });
  if (error) fail(`upserting: ${error.code} ${error.message}`);
  console.log(`upserted ${rows.length}`);
}

main().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
