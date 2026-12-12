# Secure Exam Pro — Coding Assessment Module Production & Deployment Guide

## 1. Environment Variable Reference

### Backend (`SacureExamPro-BE/.env`)
| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `MONGO_URI` | **Yes** | — | MongoDB connection URI for all core & coding collections. |
| `PORT` | **Yes** | `5001` | Express HTTP port (note: macOS ControlCenter occupies `5000`). |
| `JWT_SECRET` | **Recommended** | SHA-256 fallback from `MONGO_URI` | Secret used to sign HS256 JWT tokens for `/api/coding/*`. Set an explicit strong random secret in production. |
| `CODING_JUDGE_PROVIDER` | No | Auto (`judge0` if `JUDGE0_BASE_URL` set, else `local_sandbox`) | Force `"judge0"` or `"local_sandbox"`. |
| `JUDGE0_BASE_URL` | Optional | Empty | Base URL for Judge0 CE (`https://judge0-ce.p.rapidapi.com` or self-hosted `http://judge0:2358`). Never expose in frontend. |
| `JUDGE0_API_KEY` | Optional | Empty | Sent as `X-RapidAPI-Key` and `X-Auth-Token`. |
| `JUDGE0_API_HOST` | Optional | Empty | Sent as `X-RapidAPI-Host` for RapidAPI Judge0. |
| `JUDGE0_AUTH_HEADER` / `JUDGE0_AUTH_VALUE` | Optional | Empty | Custom auth header/value pair for self-hosted reverse-proxied Judge0. |
| `CODING_MAX_CONCURRENCY` | No | `4` | Max simultaneous code execution workers queued inside Node.js (`min 2`). |
| `CODING_MAX_QUEUE_SIZE` | No | `100` | Max queued compilation/execution requests before returning `503 Service Busy`. |

### Frontend (`SecureExamPro-FE/.env`)
| Variable | Required | Description |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | **Yes** | Backend API origin (e.g., `http://localhost:5001` in dev or `https://api.yourdomain.com` in production). |

---

## 2. Database Migrations

Run idempotent index & collection migrations before starting or scaling the backend:
```bash
cd SacureExamPro-BE
node src/migrations/migrate.js up
```
Applied migrations tracked in `_migrations`:
1. `001_coding_module_indexes`: Initializes collections and syncs core unique/lookup indexes across all 8 coding entities.
2. `002_coding_reporting_indexes`: Syncs compound indexes on `CandidateCodingAttempt`, `CodingSubmission`, and `ExamViolation` for Phase 7/9 dashboard analytics.

---

## 3. Judge0 Deployment & Configuration Instructions

Untrusted candidate code is **never** executed inside the Express event loop process. Two execution backends are supported:

### Option A: Self-Hosted Judge0 CE (Recommended for Production Isolation)
1. Provision a dedicated Linux host/VM with Docker Engine and Docker Compose (cgroup v1 / Judge0 Isolate support).
2. Download the official Judge0 CE release bundle (`judge0-v1.13.x`), configure strong `REDIS_PASSWORD`, `POSTGRES_PASSWORD`, and `AUTHN_TOKEN` in `judge0.conf`, and enable swap/memory limits.
3. Start Judge0 services (`docker compose up -d db redis` -> wait -> `docker compose up -d`).
4. Restrict Judge0 port `2358` to your backend private VPC/subnet only.
5. Configure `SacureExamPro-BE/.env`:
   ```env
   CODING_JUDGE_PROVIDER=judge0
   JUDGE0_BASE_URL=http://<judge0-private-ip>:2358
   JUDGE0_AUTH_HEADER=X-Auth-Token
   JUDGE0_AUTH_VALUE=<AUTHN_TOKEN>
   CODING_MAX_CONCURRENCY=12
   ```

### Option B: Judge0 Hosted API (RapidAPI)
```env
CODING_JUDGE_PROVIDER=judge0
JUDGE0_BASE_URL=https://judge0-ce.p.rapidapi.com
JUDGE0_API_KEY=<RAPIDAPI_KEY>
JUDGE0_API_HOST=judge0-ce.p.rapidapi.com
```

### Option C: Local Isolated JDK 21 Sandbox (`local_sandbox`)
- Used automatically if `JUDGE0_BASE_URL` is omitted (requires JDK `javac`/`java` on `PATH`, currently JDK `21.0.12` on host).
- Spawns isolated temporary directories (`os.tmpdir()/sep_java_*`) per submission with detached process groups, 512 KB stdout/stderr cap, `-Xmx` heap bounds, stripped environment (`SANDBOX_ENV` only includes `PATH` and `LANG` — secrets like `MONGO_URI` and `JWT_SECRET` are NOT passed), strict wall-clock timeouts, and automatic directory cleanup.

---

## 4. Application Build & Deployment Steps

1. **Backend:**
   ```bash
   cd SacureExamPro-BE
   npm install --omit=dev
   node src/migrations/migrate.js up
   node index.js
   ```
2. **Frontend:**
   ```bash
   cd SecureExamPro-FE
   npm ci
   npx tsc --noEmit
   npm run build
   ```
   Serve `SecureExamPro-FE/dist` behind Nginx / CDN / Vercel with SPA fallback to `/index.html`.

---

## 5. Known Limitations & Remaining Production Risks

1. **Host-Level Kernel Sandboxing when `local_sandbox` is Used Without Docker/Judge0:**
   - The Node `local_sandbox` isolates env vars, temp directories, heap (`-Xmx`), output size, and wall-clock timeouts (`SIGKILL` to process group), **but shares the OS kernel/filesystem permissions of the Node host user**. For adversarial untrusted public exams, deploy **self-hosted Judge0 with Isolate Linux cgroups/namespaces** (`CODING_JUDGE_PROVIDER=judge0`).
2. **Browser Proctoring Boundaries:**
   - Standard web browsers cannot intercept OS-level task switchers (`Alt+Tab`, `Cmd+Tab`, Mission Control, Spotlight) or guarantee detection of detached DevTools windows. Safe Exam Browser (SEB) / managed kiosk mode is supported for high-stakes proctoring.
3. **In-Memory Rate Bucket & Execution Queue:**
   - `runRateBuckets` and `withConcurrencySlot` operate per Node process. If horizontally scaling multiple Express instances behind a load balancer, replace the in-memory queue/rate limit with Redis-backed BullMQ / rate-limiter.
4. **Offline Crash Boundary:**
   - When internet disconnects mid-exam, source code edits are cached in `localStorage` and auto-synced upon reconnection, but edits made strictly while offline cannot be recovered if the candidate wipes browser storage or suffers hardware failure before reconnection.
