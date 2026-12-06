# Harmoni Jiwa — App

Next.js (App Router) app for Harmoni Jiwa: patient booking, private journal, public articles, the staff dashboard and the Harmoni Assistant. It runs on AWS Amplify Gen3. Stack, architecture, prerequisites and deploys are in the [root README](../README.md).

## Commands

Run from this folder:

```bash
npm ci
aws amplifygen3 local run    # backend container, pending migrations, then npm run dev on http://localhost:3000
npm run lint
npm test                     # Vitest + React Testing Library (jsdom); npm run test:watch while developing
npm run build
npm run test:integration     # needs AMPLIFY_BACKEND_URL of a running backend
```

Deploying is covered in [Deploying](../README.md#deploying).

## Structure

```text
src/
  app/(public)/        Public pages: /sumber articles
  app/(app)/           Signed-in patient pages: /booking, /janji-saya, /jurnal
  app/karyawan/        Staff pages
  app/api/assistant/   Harmoni Assistant route (server-only)
  app/                 Root layout, landing page, robots.ts, sitemap.ts
  components/          UI by feature: auth, booking, appointments, journal, assistant, landing
  content/             Static copy and clinic constants
  hooks/               useClinicNow, useFocusTrap
  lib/                 Backend client (backend.ts), data access (api.ts), Amazon Bedrock (ai/),
                       crisis rules (assistant/), article ingest and search (resources/)
migrations/            SQL migrations, applied on deploy and by `local run`
scripts/               ingest-resources.ts loads articles
tests/integration/     Tests against a running backend
```

Styling uses design tokens in `src/app/globals.css` plus per-component CSS Modules.

## Environment Variables

| Variable | Side | Used for |
| --- | --- | --- |
| `AMPLIFY_BACKEND_URL`, `AMPLIFY_BACKEND_PUBLISHABLE_KEY` | server | Backend client; `local run` provides them locally |
| `NEXT_PUBLIC_SITE_URL` | browser | Canonical URL, OpenGraph, `robots.txt`, `sitemap.xml` |

The assistant has no AI variables: Bedrock is authorized by the environment's IAM execution role; see [Harmoni Assistant](../README.md#harmoni-assistant). Server variables must never carry a `NEXT_PUBLIC_` prefix. Never commit environment files.
