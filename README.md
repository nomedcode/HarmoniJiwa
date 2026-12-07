# Harmoni Jiwa

[Live app](https://harmonijiwa.faiq.codes) · [Submission evidence](docs/SUBMISSION-EVIDENCE.md)

![Harmoni Jiwa beranda](docs/screenshots/home.png)
![Artikel di /sumber](docs/screenshots/sumber.png)

Booking platform for psychiatric consultations, with a private journal, public mental-health articles, and the Harmoni Assistant. A Next.js app on AWS Amplify Gen3, which provides hosting, sign-in, and a Postgres backend.

## Contents

- [Overview](#overview)
- [Tech stack](#tech-stack)
- [Repository structure](#repository-structure)
- [Architecture](#architecture)
- [Harmoni Assistant](#harmoni-assistant)
- [Prerequisites](#prerequisites)
- [Running locally](#running-locally)
- [Testing](#testing)
- [Deploying](#deploying)
- [Troubleshooting](#troubleshooting)
- [Security](#security)

## Overview

Patients book consultations at `/booking`, see their appointments at `/janji-saya`, and keep a private journal at `/jurnal`. Staff manage appointments at `/karyawan/dashboard`. Visitors read articles at `/sumber` and search them with the assistant; signed-in users can also chat with it.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js (App Router), React, TypeScript, CSS Modules |
| Backend | Amplify Gen3 backend: Postgres with row-level security, email and password sign-in |
| AI | Amazon Bedrock (Amazon Nova 2 Lite through the `global.` inference profile; Cohere multilingual embeddings), pgvector and full-text search |
| Testing | Vitest and React Testing Library; integration tests against a running backend |
| Hosting | AWS Amplify Gen3 in `ap-southeast-2`, with `preview` and `production` environments |

## Repository structure

```text
app/              Next.js app and Amplify config (amplify.jsonc)
app/migrations/   SQL migrations, applied on deploy and by `local run`
app/data/         Article source (resources.json)
app/scripts/      ingest-resources.ts loads articles and their embeddings
docs/DESIGN.md    Design notes
```

## Architecture

![Harmoni Jiwa preview architecture on AWS Amplify and Amazon Bedrock](docs/screenshots/architecture-bedrock.png)

Every signed-in user is a patient. A user becomes staff only when an operator adds a row to `public.staff_members` with `aws amplifygen3 db query`. The browser can never grant that role.

## Harmoni Assistant

`POST /api/assistant` (`app/src/app/api/assistant/route.ts`) answers in Indonesian using Amazon Bedrock and the clinic's published articles. Chat requires sign-in; a missing session returns 401 `AUTH_REQUIRED`.

| Mode | When | Response |
|---|---|---|
| `vector` / `fts` | Vector search, or text search as fallback, finds articles | Answer with source links |
| `general` | Both searches succeed and return no articles | General answer with a fixed disclosure, no sources |
| `warning` | Request matches a covered risky topic | Fixed warning, no sources |
| `crisis` | Crisis language detected | Crisis contacts |

If retrieval fails or returns malformed results and no usable articles remain, the route returns 503 instead of a general answer. Provider errors keep their HTTP status and show fixed Indonesian copy. Recent crisis follow-ups still include the contacts.

The route needs `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY`. There are no AI keys: Bedrock calls are signed with the environment's IAM execution role (`aws amplifygen3 env edit --role-arn`), which needs `bedrock:InvokeModel` on the Cohere embedding model and on the Nova 2 Lite global inference profile together with its regional and global foundation-model ARNs (see [Architecture](docs/ARCHITECTURE.md#configuration-and-secrets)).

Each request logs one JSON line with `route`, `status`, `latencyMs`, `mode`, `hits`, `fallback` (`vector_empty`, `vector_invalid`, `vector_error`, or a Bedrock error code), `error`, and `warning`.

## Prerequisites

| Tool | Used for |
|---|---|
| Node.js (LTS) | The app |
| AWS CLI v2 with `amplifygen3` | Local backend, deploys, variables, migrations |
| Docker | The local backend container |
| AWS credentials (`aws login`) | Cloud commands and article ingest |

## Running locally

```bash
cd app
npm ci
aws amplifygen3 local run    # backend container, pending migrations, then npm run dev on http://localhost:3000
```

`local run` hands the dev server `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY`. The assistant also needs AWS credentials with Bedrock access (see [Harmoni Assistant](#harmoni-assistant)). Stop everything with `aws amplifygen3 local stop`; `aws amplifygen3 local reset` drops all local data and replays the migrations.

Load articles with `npx tsx scripts/ingest-resources.ts` (add `--dry-run` first). It needs `AMPLIFY_BACKEND_URL` and AWS credentials, which sign both the backend writes and the Bedrock embedding calls. It is idempotent; changing the embedding model re-embeds every row once.

## Testing

```bash
cd app
npm run lint
npm test                   # Vitest + React Testing Library (jsdom)
npm run build
npm run test:integration   # needs AMPLIFY_BACKEND_URL of a running backend
```

## Deploying

Run from `app/`:

```bash
aws amplifygen3 deploy                       # preview (the default)
npm run deploy:production                    # production, recorded as a GitHub deployment
aws amplifygen3 migration list --env production
aws amplifygen3 rollback --env production    # back to the previous deployment
```

`npm run deploy:production` runs `aws amplifygen3 deploy --env production` and updates the repo's GitHub Production environment. It needs a clean tree at `origin/main` and `gh auth login`; add `-- --dry-run` to run only the checks. A raw `aws amplifygen3 deploy --env production` or a rollback does not update GitHub.

A deploy applies pending migrations. Each environment has its own variables; set them with `aws amplifygen3 var set --env <env>`.

## Troubleshooting

- **`Your session has expired`** from an `aws` command: run `aws login`.
- **`local run` fails asking for amplify.jsonc**: run it from `app/`.

## Security

Never commit environment files, passwords, API keys, or private keys. There are no AI keys; Bedrock is authorized by IAM role. Server-only variables must never carry a `NEXT_PUBLIC_` prefix. Only an operator grants staff roles.
