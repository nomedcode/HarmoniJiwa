import { createClient } from "@aws-amplifygen3/backend-client-js";

export type BackendClient = ReturnType<typeof createClient>;

let client: BackendClient | undefined;

/**
 * Browser client for the Amplify backend (auth + Data API).
 *
 * The URL and publishable key are inlined at build by next.config.ts; both are
 * public by design: the key only grants `anon` (or the signed-in user's role),
 * and row level security decides what either can read or change.
 * Call it from effects and event handlers only, never while rendering on the
 * server: the session lives in the browser.
 */
export function backend(): BackendClient {
  client ??= createClient(
    process.env.AMPLIFY_BACKEND_URL!,
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY!,
  );
  return client;
}
