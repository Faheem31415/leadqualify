# LeadQualify — Full-Stack Lead List Qualification Platform

A production-oriented B2B outbound lead qualification platform built with **React + TypeScript + Vite**, **Express + TypeScript**, **PostgreSQL + Prisma ORM**, **Redis + BullMQ**, **AWS S3 object storage**, and a backend **LLM Adapter**.

## Architecture Diagram

```mermaid
flowchart LR
  User["Browser (React + Vite)"] -->|HTTPS / REST + JWT| API["Express API (:4000)"]
  User -->|Presigned PUT/GET| S3["AWS S3"]
  API -->|SQL / Prisma| PG["PostgreSQL container"]
  API -->|Enqueue Jobs & Rate Limit| Redis["Redis (Compose or managed) + BullMQ"]
  Worker["BullMQ Workers (:4001 /health)"] -->|Consume Queues| Redis
  Worker -->|Stream CSV & PDF| S3
  Worker -->|Batch Transactions & Cursors| PG
  Worker -->|Structured JSON + Backoff| LLM["OpenAI-Compatible LLM"]
```

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, React Router, Tailwind CSS, shadcn/ui-style primitives, TanStack Query, TanStack Table + TanStack Virtual, React Hook Form + Zod.
- **Backend:** Node.js, Express, TypeScript, Zod validation, Pino structured JSON logging, authentication-ready middleware.
- **Database:** PostgreSQL 16 container with Prisma ORM, persistent volume, and composite indexes for cursor pagination and batch queries.
- **Background Jobs:** Redis + BullMQ with dedicated stage queues (`IMPORT`, `GENERATE_PROMPTS`, `COMPANY_FIT`, `TITLE_FIT`, `POST_PROCESSING`, `EXPORT`), concurrency & rate limiting, exponential backoff, and dead-letter queue.
- **Object Storage:** AWS S3 / Cloudflare R2 / Supabase Storage via presigned URLs and server-side streaming.
- **Testing:** Vitest + Supertest.

---

## Local Setup

### 1. Configure the local environment

```bash
cp -n .env.example .env
```

The default settings use mock LLM responses, local PostgreSQL/Redis, and AWS S3 for uploads and exports. Before uploading, set valid S3 credentials, create the bucket, and configure bucket CORS to allow `PUT` from the exact `CLIENT_URL` origin with the `Content-Type` request header. For an S3-compatible provider, set `STORAGE_ENDPOINT` and the appropriate path-style setting.

### 2. Install dependencies and initialize the local database

```bash
npm ci
npm ci --prefix server
npm ci --prefix client
npm run setup:local
```

`setup:local` starts PostgreSQL and Redis in Docker, generates the Prisma client, and applies migrations. PostgreSQL is exposed on `localhost:5432` and Redis on `localhost:6380`. S3 is external to Compose and must be configured in `.env`. For same-host Docker deployments that reuse these containers, set `APP_DATABASE_URL` to the `postgres` network alias and `APP_REDIS_URL` to `redis://redis-local:6379`. The `app` Compose profile still overrides database and Redis URLs to use its private services.

### 3. Run the application

```bash
npm run dev
```

The API is available at `http://localhost:4000`, the worker health endpoint at `http://localhost:4001/health`, and the frontend at `http://localhost:5173`. Press Ctrl+C to stop all three processes. To add sample data, run `npm --prefix server run prisma:seed`.

### Build and test

```bash
npm run build
npm test
```

---

## Architecture & Scalability

The platform uses bounded batches and cursor-based reads to limit memory growth. A local 100,000-row PostgreSQL benchmark is recorded below; it does not measure end-to-end import or establish a production capacity:

1. **Zero In-Browser / In-Memory CSV Parsing:**
   - The browser uploads raw CSVs and ICP PDFs **directly to Object Storage** using presigned `PUT` URLs.
   - Uploads are limited to 500 MiB. The declared size is included in the presigned request, then the API verifies the stored S3 object size before queuing import; the client declaration is not trusted.
   - The `IMPORT` worker opens a Node `Readable` stream from S3-compatible storage, parses rows incrementally, caps a CSV record at 1 MiB, and inserts configured batches (500 rows by default).
   - Import-wide email sets are avoided. Each transaction locks its campaign, queries persisted normalized emails, deduplicates within the current batch, and atomically inserts every source row with its counters and checkpoint. Duplicate rows remain in the campaign with `DUPLICATE_EMAIL` status; retries do not double-count completed batches.
2. **Staged Funnel & Batched LLM Calls:**
   - Preprocessing drops blank, malformed, and duplicate emails deterministically before any LLM tokens are spent.
   - `COMPANY_FIT` and `TITLE_FIT` use `BATCH_SIZE_LLM` as both the worker batch size and the leads per strict-JSON LLM request, so one worker job maps to one rate-limited provider request.
   - `TITLE_FIT` runs **only** on leads that passed `COMPANY_FIT`.
   - `POST_PROCESSING` runs deterministic checks (personal email exclusion with same-domain exception, TLD-tolerant domain matching, person name honorific/emoji cleaning, company legal suffix & marketing headline stripping) without calling an LLM.
3. **Resilient Checkpointing, Pause/Resume & Recovery:**
   - Every batch records a `CampaignJob` checkpoint (`campaignId + stage + batchNumber` idempotency key + `cursor`) and increments `Campaign` funnel counters atomically.
   - **Pause** halts scheduling of subsequent batches; **Resume** reads the last completed `CampaignJob` checkpoint and enqueues the next incomplete batch.
   - **Retry** resumes from `lastFailedStage` without re-processing completed batches.
   - **Dead-letter queue** captures permanently failed jobs after exponential backoff retries.
   - Stage lead updates use one parameterized bulk `UPDATE` per batch; lead changes, counters, and checkpoint completion share a transaction (30-second timeout). Deterministic post-processing defaults to 250 rows per batch; import remains 500 rows.
4. **Cursor-Paginated & Virtualized UI:**
   - `GET /api/campaigns/:campaignId/leads` uses keyset/cursor pagination (`cursor`, `limit`, `search`, `status`, `sort`) backed by PostgreSQL composite indexes.
   - Exact totals are preserved for the first page and cached by the UI; subsequent cursor requests skip the redundant exact count. Existing API clients still receive exact counts by default.
   - Substring search uses PostgreSQL `pg_trgm` GIN indexes; worker and export reads select only fields they use, avoiding large raw JSON and unused text columns.
   - `QualifiedLeadsTable` renders rows using `@tanstack/react-virtual` and never loads full lead lists into React state.
5. **Streaming CSV Export:**
   - Exports are generated asynchronously in the `EXPORT` worker using cursor pagination + `csv-stringify` streaming, uploaded to Object Storage, and served via a time-limited signed download URL.

---

## Production deployment (self-hosted Compose)

The single Compose file uses profiles: `local` starts host-accessible development PostgreSQL and Redis containers, while `app` builds and starts PostgreSQL, Redis, migration, API, worker, and web containers. Both databases and Redis instances use separate persistent named volumes. The app-profile Redis is private to the Compose network and overrides `REDIS_URL`; object storage remains external. Use `.env.example` as the only template; set production values in the same `.env` file before deployment.

### Required services and secrets

1. **PostgreSQL:** set `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB` in `.env`. Compose starts PostgreSQL 16 and automatically deploys Prisma migrations before the API starts. The local profile uses a separate database and volume.
2. **Redis:** the `app` profile runs a private Redis 7 container with AOF persistence (`appendfsync everysec`) and `noeviction`; no external Redis is needed for this Compose deployment. For high availability or managed operations, use a nearby managed Redis instead and configure its URL for deployments outside this Compose profile.
3. **Object storage:** create a private S3 bucket and set `STORAGE_BUCKET`, `STORAGE_REGION`, `STORAGE_ACCESS_KEY_ID`, and `STORAGE_SECRET_ACCESS_KEY`. Set `STORAGE_ENDPOINT` only for an S3-compatible provider with a custom endpoint. Configure bucket CORS to allow `PUT` from the exact frontend origin and the required `Content-Type` header.
4. **LLM:** set `LLM_PROVIDER=multi` and configure at least one provider key/model/base URL, or use `LLM_PROVIDER=openai` with `LLM_API_KEY`, `LLM_MODEL`, and `LLM_BASE_URL`. Mock mode is for development/tests only; production startup rejects it. Provider quotas are account-specific; configure provider order to match your available accounts.
5. **Authentication & Multi-Tenant Isolation:** set `AUTH_REQUIRED=true` and `JWT_SECRET` (at least 32 random characters). Built-in `/api/auth/register`, `/api/auth/login`, and `/api/auth/me` endpoints issue and verify HS256 JWTs (`sub`, `orgId`, `email`, `role`, `exp`). All campaigns, leads, presigned uploads, and exports are scoped by `organizationId`. Never set `AUTH_REQUIRED=false` on a public deployment.

### Environment Variables Reference

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | Local Postgres | PostgreSQL connection string |
| `REDIS_URL` | Yes outside Compose | `redis://localhost:6380` | Local Redis URL; app-profile containers override it with their private Redis service |
| `STORAGE_BUCKET` | Yes | `lead-qualification` | Private S3 bucket name |
| `STORAGE_REGION` | Yes | `us-east-1` | Bucket region |
| `STORAGE_ENDPOINT` | S3-compatible providers | `""` | Custom endpoint (leave empty for AWS S3) |
| `STORAGE_FORCE_PATH_STYLE` | S3-compatible providers | `false` | Enable path-style requests when required by the provider |
| `STORAGE_ACCESS_KEY_ID` | Yes | — | AWS access key with bucket permissions |
| `STORAGE_SECRET_ACCESS_KEY` | Yes | — | AWS secret access key |
| `LLM_PROVIDER` | Yes | `mock` | `multi` for sequential failover, `openai` for one endpoint, `mock` for local tests |
| `LLM_API_KEY` | Prod | `""` | OpenAI-compatible API key (backend-only) |
| `LLM_MODEL` | No | `gpt-4o-mini` | Model ID for prompt generation & qualification |
| `LLM_BASE_URL` | No | `https://api.openai.com/v1` | OpenAI-compatible base URL |
| `LLM_PROVIDER_ORDER` | Multi | `cloudflare,gemini,groq,nvidia` | Sequential order; providers with missing keys are skipped |
| `LLM_PROVIDER_COOLDOWN_MS` | No | `60000` | Fallback cooldown when a provider omits retry timing |
| `LLM_GROQ_*` | Multi | Groq defaults | Groq API key, base URL, and model; legacy Groq `LLM_API_KEY` is reused when `LLM_BASE_URL` points to Groq |
| `LLM_GEMINI_*` | Multi | Gemini Flash-Lite | Google AI Studio API key, OpenAI-compatible base URL, and model |
| `LLM_NVIDIA_*` | Multi | Llama 3.1 70B Instruct | NVIDIA API key, base URL, and model |
| `LLM_CLOUDFLARE_*` | Multi | Qwen 3.8 27B | Cloudflare token, model, and account-specific base URL ending in `/ai/v1` |
| `AUTH_REQUIRED` | Prod | `false` | Must be `true` in production |
| `JWT_SECRET` | Prod | `""` | HS256 signing secret (`>= 32` chars) |
| `API_PORT` | No | `4000` | Express API port |
| `WORKER_HEALTH_PORT` | No | `4001` | Worker `/health` and `/ready` port |
| `CLIENT_URL` | Yes | `http://localhost:5173` | Allowed CORS origin |
| `BATCH_SIZE_IMPORT` | No | `500` | CSV rows per atomic import transaction |
| `BATCH_SIZE_LLM` | No | `15` | Leads per LLM request; increase only within the model's input/output token limits |
| `BATCH_SIZE_POST_PROCESS` | No | `250` | Leads per deterministic cleanup batch |
| `WORKER_CONCURRENCY_LLM` | No | `5` | Concurrent LLM worker jobs |
| `LLM_RATE_LIMIT_MAX` | No | `30` | Max LLM requests per `LLM_RATE_LIMIT_DURATION_MS` |
| `LLM_RATE_LIMIT_DURATION_MS` | No | `60000` | BullMQ LLM limiter window (ms) |

For throughput planning, the theoretical company-fit ceiling is `BATCH_SIZE_LLM × LLM_RATE_LIMIT_MAX` leads per limiter window; actual speed is lower due to provider latency, token quotas, retries, and database work. At the defaults, processing 50,000 leads through company-fit alone requires at least about 111 minutes (15 leads/request at 30 jobs/minute). Title-fit processes only company-fit passes and adds more time. A sub-30-minute run therefore requires provider-approved RPM and TPM plus batches within model context/output limits. Multi-provider mode switches providers on rate, temporary, or request-size failures; oversized lead batches are split automatically. If every configured provider is rate-limited, the current job stays active and waits for provider capacity instead of failing the campaign. Invalid credentials, unsupported request formats, and unusable model responses are not quota failures and still surface as errors. No end-to-end 50,000-lead completion time has been measured.

### Managed Cloud Deployment (Vercel + Render/Railway/Fly.io + managed PostgreSQL + Upstash + S3)

1. **PostgreSQL:** For Render/Railway/Fly.io deployments outside this Compose stack, use their managed PostgreSQL or another managed provider, set `DATABASE_URL`, and run `cd server && npx prisma migrate deploy --schema=../prisma/schema.prisma`.
2. **Redis (Upstash):** Create a Redis database and copy `REDIS_URL` (`rediss://...`).
3. **Object Storage (AWS S3):** Create a private bucket, configure CORS (`PUT` from `CLIENT_URL`, `Content-Type` header), and create an IAM user with `s3:GetObject`, `s3:PutObject`, `s3:AbortMultipartUpload`.
4. **Backend API (Render / Railway / Fly.io):** Deploy `server/Dockerfile` (or `npm run build && npm start`), set all production env vars, and configure health check `/ready`.
5. **Background Worker (Render / Railway / Fly.io):** Deploy a separate long-running service using `server/Dockerfile` with start command `node dist/workers/index.js`, sharing the exact same `DATABASE_URL`, `REDIS_URL`, `STORAGE_*`, and `LLM_*` env vars. Health check: `http://localhost:4001/ready`.
6. **Frontend (Vercel):** Set root directory to `client`, build command `npm run build`, output directory `dist`, and environment variable `VITE_API_URL=https://YOUR_API_DOMAIN`.

For the self-hosted Compose deployment, use the same `.env` file. On the deployment host, set storage, LLM, and auth values. By default, the `app` profile starts its own PostgreSQL and Redis. To reuse already-running `local` profile containers on the same Compose network, set `APP_DATABASE_URL` and `APP_REDIS_URL` in `.env`; then build and migrate, and start only the API, worker, and web services:

```bash
docker compose --profile app build migrate api worker web
docker compose --profile app run --rm --no-deps migrate
docker compose --profile app up -d --no-deps api worker
# Wait for the API health check to report healthy, then start the web container.
docker compose --profile app up -d --no-deps web
```

`APP_DATABASE_URL` must use the `postgres:5432` Docker network alias and the existing database's credentials; `APP_REDIS_URL` must use `redis-local:6379`. Do not use `docker compose down` to stop this shared project because it can stop the existing database and Redis containers too.

Then start the stack:

```bash
# Default all-in-one deployment: build and start PostgreSQL, Redis, migration, API, worker, and web.
docker compose --profile app up -d --build

# Back up the PostgreSQL database to a file on the host
docker compose --profile app exec -T postgres-prod \
sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > leadqual-backup.sql
```

Expose only the web container through HTTPS using a reverse proxy or hosting platform. Keep the API internal to the Compose network (the web Nginx container proxies `/api`). Do not publish PostgreSQL, Redis, or API ports directly to the public internet. The named database volume survives container replacement but is not a backup; schedule and store PostgreSQL backups separately. `docker compose down` preserves the volume; do not use `docker compose down -v` unless you intend to delete database data. This switch does not copy existing records from Neon; migrate them separately before pointing production users at the container. Configure object storage lifecycle/retention policies for temporary exports.

### Pre-launch checklist

- Ensure PostgreSQL credentials (`POSTGRES_*`), private S3 bucket (`STORAGE_*`), and at least one live LLM provider key are configured before starting self-hosted Compose services; Compose supplies Redis. Configure `REDIS_URL` for services deployed outside Compose.
- Verify `AUTH_REQUIRED=true` and `JWT_SECRET` (>= 32 random chars) are set on the API service.

## Reliability and large-file notes

- Import batches use a unique `(campaignId, sourceRowNumber)` database key. Each batch's lead insert, counter increments, and checkpoint completion are committed in one Prisma transaction. A retry can safely skip a completed batch.
- CSV exports are streamed from cursor-paginated database reads through a multipart S3 upload; the complete export is no longer concatenated into one in-memory buffer.
- ICP extraction fails clearly when a PDF cannot be parsed or has too little selectable text. Scanned/image-only PDFs need OCR before upload; the app does not silently substitute a generic ICP.
- Company-fit and title-fit LLM responses are checked to ensure every submitted lead ID appears exactly once and no unexpected IDs are returned.
- Multi-provider mode routes requests in configured order, skips providers without keys, cools down rate-limited endpoints, switches on provider errors, and splits batches after request-size errors. If all live providers are temporarily quota-limited, the worker waits instead of marking the campaign failed. Provider cooldowns are process-local; use one worker process per deployment unless shared provider quota management is added. Providers must return synchronous OpenAI-compatible responses; HTTP 202 asynchronous jobs are not polled, and that provider is disabled for the lifetime of the worker service instance.
- API rate limiting uses Redis so limits are shared across multiple API instances. If Redis is unavailable, the API returns 503 rather than silently disabling the limit.
- The database migration adds composite indexes for stage scans, cursor sorting, and qualified exports, plus trigram indexes for the existing case-insensitive substring search fields. These indexes improve reads but increase database disk use and import write cost; PostgreSQL must allow `CREATE EXTENSION pg_trgm`.
- Prisma applies these indexes transactionally. On an existing production database, schedule this migration during a maintenance window because PostgreSQL index creation can block writes while the indexes are built.
- Compose does not impose unmeasured CPU or memory quotas. Before sizing production, benchmark the target hardware and monitor API/worker RSS, PostgreSQL I/O, index growth, Redis queue depth, Redis memory, and AOF disk use. Redis uses `noeviction` to protect BullMQ state; size available memory and disk accordingly. Each server process may use up to 20 PostgreSQL connections from the Compose URL; budget roughly `20 × (API replicas + worker replicas)` plus migration/admin connections and keep that below PostgreSQL's configured connection capacity.

### Opt-in 100,000-lead load test

The test inserts a temporary campaign in PostgreSQL, traverses filtered/sorted lead pages, runs a substring search, traverses export pages, and deletes only its temporary campaign. It reports elapsed time and sampled peak RSS. It does not exercise Redis, object storage, LLM calls, or the end-to-end worker pipeline. Run only against a disposable or explicitly approved PostgreSQL database:

```bash
cd server
RUN_LARGE_DATASET_LOAD_TEST=1 npm run load:test -- --rows=100000
```

One local run against the PostgreSQL 16 Compose database created and traversed 100,000 rows: **49.3 seconds elapsed**, **233 MiB sampled peak Node RSS**, and **9 ms for the substring-search page**. This host-specific result includes fixture insertion, list pagination, and export-page reads; it excludes Redis, object storage, LLM calls, concurrent users, and the complete worker pipeline. It is not a capacity limit or a production-hardware guarantee. Repeat against the intended deployment hardware and record the JSON output with its machine/database configuration.

## End-to-end release verification

Before submission, run the following checks with real service credentials and a small test campaign:

1. `cd server && npm ci && npm run prisma:generate && npm run build && npm test`
2. `cd client && npm ci && npm run build`
3. Upload a CSV containing blank, malformed, duplicate, and valid emails plus a text-readable ICP PDF.
4. Verify prompt generation and manual prompt editing, company-fit filtering, title-fit filtering, post-processing, and final qualified count.
5. Pause a campaign during import, resume it, and confirm each source row and counter is represented only once.
6. Force a worker retry and verify completed import batches are skipped.
7. Export a large qualified list and verify the downloaded CSV row count and contents.
8. Verify invalid/expired JWTs are rejected and valid identity-provider JWTs work through the browser client.
9. Restart API and worker containers and verify queued jobs recover.

Do not consider the app release-ready until all checks pass in the actual deployment environment.
