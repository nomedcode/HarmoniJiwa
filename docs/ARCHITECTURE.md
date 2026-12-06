# Architecture

How Harmoni Jiwa is put together: what runs where, who may read or change which data, and how a request moves through the system. For setup and commands, see the [README](../README.md).

## Contents

- [System overview](#system-overview)
- [Frontend](#frontend)
- [Backend and data](#backend-and-data)
- [Authorization](#authorization)
- [Booking flow](#booking-flow)
- [Harmoni Assistant](#harmoni-assistant)
- [Articles](#articles)
- [Configuration and secrets](#configuration-and-secrets)
- [Environments and deploys](#environments-and-deploys)
- [Observability](#observability)

## System overview

```text
Browser
  |  pages, static assets
  v
Amplify hosting: Next.js (app/)  ap-southeast-2
  |                     |
  |  Data API calls     |  POST /api/assistant (server route)
  |  as the signed-in   |    - Data API calls as the same user (their JWT)
  |  user, from the     |    - Amazon Bedrock: embeddings + chat
  |  browser            |
  v                     v
Amplify backend: auth (email + password) and Postgres
  with row-level security, pgvector and full-text search
```

There is no application server of our own. The browser talks to the Amplify Data API directly, and row-level security (RLS) in Postgres decides what each caller may read or change. The only server code is the assistant route, which calls Bedrock with the environment's IAM execution role.

| Part | Where | Source |
|---|---|---|
| Web app | Amplify hosting, server-rendered Next.js | `app/src/app/` |
| Auth | Amplify backend, email and password, minimum 8 characters | `app/amplify.jsonc` |
| Database | Amplify backend Postgres, schema in SQL migrations | `app/migrations/` |
| Assistant | Next.js route handler | `app/src/app/api/assistant/route.ts` |
| AI | Amazon Bedrock in `ap-southeast-2` via `@aws-sdk/client-bedrock-runtime`: Amazon Nova 2 Lite through the `global.` inference profile, Cohere multilingual embeddings | `app/src/lib/ai/bedrock.ts` |
| Article loader | Script run by an operator | `app/scripts/ingest-resources.ts` |

## Frontend

| Route | Who | What |
|---|---|---|
| `/` | Everyone | Landing page |
| `/sumber`, `/sumber/[slug]` | Everyone | Articles, prerendered at build |
| `/booking` | Signed-in patient | Book a consultation |
| `/janji-saya` | Signed-in patient | Own appointments |
| `/jurnal`, `/jurnal/[id]` | Signed-in patient | Private journal |
| `/karyawan/dashboard` | Staff | Manage appointments and the queue |
| `/api/assistant` | Signed-in user (crisis replies: everyone) | Assistant answers |

All browser data access goes through `app/src/lib/api.ts`, which wraps one shared client from `app/src/lib/backend.ts`. The client is created in the browser, because the session lives there.

The assistant widget is mounted by `LandingShell` and `PatientFrame` (`app/src/components/app/`). Staff pages use neither, so the widget never appears under `/karyawan/*`.

## Backend and data

Migrations in `app/migrations/` define everything. They run in filename order on every deploy and on `aws amplifygen3 local run`.

| Table | Holds | Read | Write |
|---|---|---|---|
| `staff_members` | Staff roles (`karyawan`, `admin`) | Own row only | Operator only |
| `employees` | Psychiatrists | Active rows; staff see all | Operator only |
| `patients` | Patient details per account | Owner and staff | `book_appointment` only |
| `appointments` | Bookings, 60 minutes each | Owner and staff | Insert: `book_appointment`; update and delete: staff |
| `patient_queues` | Queue status per appointment | Staff | `book_appointment`; staff |
| `journal_entries` | Private journal | Owner only, not staff | Owner only |
| `resources` | Published articles and their embeddings | Everyone, signed in or not | Ingest script only |
| `assistant_requests` | Quota log for the assistant | Nobody directly | `consume_assistant_quota` only |

Functions called through the Data API:

| Function | Caller | Purpose |
|---|---|---|
| `book_appointment` | Signed-in user | The only way to create a booking (see [Booking flow](#booking-flow)) |
| `staff_update_appointment` | Staff | Change an appointment's status and keep its queue row in step, in one transaction |
| `search_resources` | Everyone | Full-text article search |
| `match_resources` | Signed-in user | Vector article search (1024-dimension embeddings) |
| `consume_assistant_quota` | Signed-in user | Count one assistant question against the hourly limits |
| `is_staff` | Signed-in user | Used by RLS policies |

## Authorization

- **Every signed-in user is a patient.** A user is staff only when an operator adds a row to `public.staff_members` with `aws amplifygen3 db query`. No grant or policy lets the browser write that table.
- **RLS decides everything.** The publishable key in the browser grants only the `anon` role, or the signed-in user's `authenticated` role. Policies then use `auth.uid()` and `is_staff()` to filter rows.
- **Grants are column-level where it matters.** Staff can update only `status` and `notes` on appointments. Journal owners can write only `title` and `body`, and `owner_id` defaults to the caller.
- **Patients cannot write bookings directly.** They hold no INSERT grant on `patients`, `appointments` or `patient_queues`. `book_appointment` is `SECURITY DEFINER`, takes the caller from `auth.uid()`, never from an argument, and validates every field.
- **Patients cannot cancel.** The only UPDATE policy on appointments is for staff. This is intentional (`DESIGN.md`, rule 11).
- **`service_role` is never in the app.** Only the ingest script uses it, and it authenticates with the operator's AWS credentials, not a key.

## Booking flow

1. The patient picks a psychiatrist, a date and a time at `/booking`. The schedule is clinic wall-clock time (Asia/Jakarta), `YYYY-MM-DD HH:mm`.
2. `createAppointment` in `app/src/lib/api.ts` calls `book_appointment`.
3. The function checks:
   - the caller is signed in
   - the name, gender, phone and service fields are valid
   - the time is in the future
   - the psychiatrist is active
   - the caller has made fewer than 10 bookings in the last hour
4. In one transaction, it upserts the patient row, inserts the appointment as `requested`, and inserts a `waiting` queue row.
5. Double booking is refused by the `appointments_no_overlap` exclusion constraint. That constraint holds under concurrent requests and ignores `cancelled` and `rejected` rows. The function reports a clash as `SLOT_TAKEN`.
6. Staff then move the appointment through `confirmed`, `in_consultation`, `completed`, `cancelled` or `rejected` with `staff_update_appointment`.

Errors come back as stable codes (`SLOT_TAKEN`, `RATE_LIMITED`, ...) that the frontend maps to Indonesian text.

## Harmoni Assistant

`POST /api/assistant` runs these steps in order. Each step can end the request.

| Step | Check | Result if it stops |
|---|---|---|
| 1 | Body at most 16 KiB, message 1–500 characters | 400 `INVALID_REQUEST` |
| 2 | Crisis language in the message | 200 `crisis` with emergency contacts; no sign-in, quota or AI needed |
| 3 | History: at most 6 turns of 1–500 characters | 400 `INVALID_REQUEST` |
| 4 | Bearer token present | 401 `AUTH_REQUIRED` |
| 5 | `consume_assistant_quota`: 20 per user and 300 overall per hour | 429 `RATE_LIMITED` |
| 6 | Direct request for sedatives or sleeping pills without a prescription | 200 `warning`, before any search or AI call |
| 7 | Vector search (Bedrock Cohere embedding, then `match_resources`, top 3, similarity ≥ 0.3); text search if that fails or finds nothing | 503 if retrieval fails and nothing usable remains |
| 8 | Bedrock chat (Converse), grounded in the numbered articles, or a general answer with a fixed disclosure when none match | 502 `AI_UNAVAILABLE`; a Bedrock content-filter stop gives 200 `warning` |
| 9 | The model replied with the `[PERINGATAN]` flag | 200 `warning` |

Design points:

- **Backend calls run as the caller.** The route builds its Data API client with the user's own token, so RLS applies to it too.
- **Bedrock receives only:** the rules, the matched article text, up to 6 earlier turns and the question. Journals, appointments and patient records never leave the backend. Embeddings run in `ap-southeast-2`. Chat uses the `global.` inference profile (the only one offered for Nova 2 Lite), so Bedrock may process a chat request in any commercial AWS region.
- **The quota is spent before retrieval.** A failed Bedrock call still counts; otherwise a caller could retry for free.
- **Earlier turns come from the browser and can be forged.** They can only steer the sender's own answer, and a reminder placed after them restates the rules. Converse accepts only alternating user and assistant turns, so `bedrock.ts` drops leading assistant turns, merges repeated roles, and puts the reminder at the front of the final user turn.
- **Recent crisis turns are remembered.** If any of the last 3 user turns had crisis language, answers, warnings and the 502/503 errors after the quota check repeat the emergency contacts.
- **Only the Bedrock runtime SDK.** `app/src/lib/ai/bedrock.ts` uses `@aws-sdk/client-bedrock-runtime` and no other AI SDK (`DESIGN.md`, exception 1). Credentials come from the default provider chain, so no key exists. Error objects keep only a kind and an HTTP status, never Bedrock's message, because it can echo the prompt.

## Articles

Articles live in two places, kept in step by hand:

| Copy | Used by | Updated by |
|---|---|---|
| `app/data/resources.json` | The `/sumber` pages, prerendered at build | A deploy |
| `resources` table, with embeddings | Search and the assistant | `npx tsx scripts/ingest-resources.ts` |

To add or change an article, edit `resources.json`, run the ingest script against each environment's backend (`--dry-run` first), then deploy. The script upserts by slug, skips unchanged rows by content hash, and fills in missing embeddings. The hash includes the embedding model id, so changing the model re-embeds every row once.

## Configuration and secrets

| Variable | Where it is used | Public? |
|---|---|---|
| `AMPLIFY_BACKEND_URL` | Browser and server; inlined at build by `app/next.config.ts` | Yes, by design |
| `AMPLIFY_BACKEND_PUBLISHABLE_KEY` | Browser and server; inlined at build | Yes; grants only `anon` or the user's own role |

There are no AI variables. Bedrock access comes from each environment's IAM execution role (`aws amplifygen3 env edit --role-arn <arn> --role-permissions-mode full --env <env>`), limited to `bedrock:InvokeModel` on:

- `arn:aws:bedrock:ap-southeast-2::foundation-model/cohere.embed-multilingual-v3`
- the inference profile `arn:aws:bedrock:ap-southeast-2:<account>:inference-profile/global.amazon.nova-2-lite-v1:0`
- `arn:aws:bedrock:ap-southeast-2::foundation-model/amazon.nova-2-lite-v1:0` and the region-less `arn:aws:bedrock:::foundation-model/amazon.nova-2-lite-v1:0`, each conditioned on `bedrock:InferenceProfileArn` being that profile. A global profile needs both foundation-model ARNs.

The ingest script uses the operator's AWS credentials. Each environment has its own variable values, set with `aws amplifygen3 var set --env <env>`. `next.config.ts` also sets security headers on every response: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy` and `Permissions-Policy`.

## Environments and deploys

| Environment | URL | Deploy |
|---|---|---|
| `preview` | Generated Amplify URL | `aws amplifygen3 deploy` |
| `production` | https://harmonijiwa.faiq.codes | `npm run deploy:production` from `app/` |

- **A deploy applies pending migrations.** Migrations are checksummed byte for byte, so `.gitattributes` forces LF line endings on `*.sql`. A Windows checkout with CRLF would otherwise fail with "already applied with a different checksum".
- **Production deploys go through `app/scripts/deploy-production.ts`.** It refuses a dirty tree or a HEAD that isn't `origin/main`, runs the Amplify deploy, and records the result as a GitHub deployment in the repo's Production environment. It never prints the deploy output, because that output contains environment variables.
- **Rollback:** `aws amplifygen3 rollback --env production`. That does not update the GitHub record.

## Observability

The assistant route writes one JSON line per request, with no user text:

| Field | Values |
|---|---|
| `route` | `/api/assistant` |
| `status` | HTTP status |
| `latencyMs` | Time spent in the route |
| `mode` | `vector`, `fts`, `general`, `warning`, `crisis` |
| `hits` | Number of matched articles |
| `fallback` | Why vector search was skipped: `vector_empty`, `vector_invalid`, `vector_db`, `vector_error`, or a Bedrock code such as `bedrock_http_403` |
| `error` | Why the request failed: `env`, `quota`, `fts`, `retrieval_incomplete`, `backend_timeout`, `backend_error`, `chat_error`, or a Bedrock code |
| `warning` | What triggered a warning: `input`, `bedrock`, `model` |

In CloudWatch, Amplify wraps each line in its own JSON envelope; the route's JSON is in the envelope's `message` field. Production lines go to the log group `/aws/amplifygen3/harmonijiwa/production/runtime-logs.local` in `ap-southeast-2`.

[`monitoring/dashboard.json`](monitoring/dashboard.json) is a CloudWatch dashboard for production. It shows Amplify's `AWS/AmplifyGen3` metrics (web traffic, errors and latency; server rendering; firewall; backend requests, database connections and sign-ins) and three Logs Insights views of the assistant lines. Apply or update it with:

```bash
aws cloudwatch put-dashboard --region ap-southeast-2 \
  --dashboard-name HarmoniJiwa-Production \
  --dashboard-body file://docs/monitoring/dashboard.json
```
