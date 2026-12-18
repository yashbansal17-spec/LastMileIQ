# LastMileIQ — Weather-Aware Last-Mile Delivery Intelligence Platform

LastMileIQ reduces failed last-mile deliveries by predicting weather-related visibility risks (winter fog), recommending alternative delivery slots, enabling token-based customer rescheduling, supporting offline-capable delivery agent synchronization, and optimizing weather-aware delivery routes.

Built for the **Winter & Festive Season AWS Hackathon (December 17–20, 2026)** using a **hybrid local-first architecture**: runs completely locally on FastAPI + SQLite + React/Vite with **zero AWS credentials required**, while supporting opt-in AWS adapters (AWS Lambda, Amazon SQS, Amazon SNS, SQS DLQ, Amazon CloudWatch, DynamoDB, Cognito, and Amazon Location Service).

---

## Architecture

### Local-First Mode (Default — Zero AWS Credentials Required)
```mermaid
flowchart LR
    UI["React + Vite (http://localhost:5173)\nOwner Dashboard · Agent PWA · Customer Portal"] -->|/api/* proxy| API["FastAPI (http://localhost:8000)"]
    API --> DB[(SQLite: lastmileiq.db)]
    API --> OM["Open-Meteo API\n(APScheduler hourly)"]
    API --> LR["Local Risk Engine\n(rule-based)"]
    API --> LQ["Local SQLite Outbox & DLQ\n(explicitly simulated)"]
    API --> LH["Local Haversine + 2-opt\nRoute Optimizer"]
    UI -->|Offline| IDB[(IndexedDB + Service Worker)]
```

### Opt-In AWS Integration Mode
```mermaid
flowchart LR
    UI["React + Vite / Amplify"] -->|/api/*| API["FastAPI Backend / API Gateway"]
    API -->|RISK_PROVIDER=aws| L1["AWS Lambda\n(Risk Scorer)"]
    API -->|NOTIFICATION_PROVIDER=aws| SQS["Amazon SQS"]
    SQS -->|Event Source| L2["AWS Lambda\n(Notification Worker)"]
    L2 --> SNS["Amazon SNS\n(Test Email)"]
    SQS -->|After 3 receives| DLQ["SQS Dead-Letter Queue"]
    DLQ --> CW["Amazon CloudWatch\nAlarms & Logs"]
    API -->|ROUTE_PROVIDER=aws| ALS["Amazon Location Service\n(CalculateRouteMatrix)"]
```

---

## Verified Test & Build Status (Observed)

| Component | Command | Result | Notes |
|---|---|---|---|
| **Frontend Unit & Integration Tests** | `cd frontend; npm test` | **38/38 passed** (7 files) | Uses Vitest, React Testing Library, `fake-indexeddb`, and mocked `fetch` responses |
| **Frontend Production Build** | `cd frontend; npm run build` | **Succeeded** (`dist/` built in 1.85s) | Emits `manifest.webmanifest`, `sw.js`, `icon.svg`, and Leaflet bundle |
| **Backend Test Suite** | `.\.venv\Scripts\python.exe -m pytest backend\tests -v` (with `AWS_DEFAULT_REGION=ap-south-1`) | **47/47 passed** | Covers local SQLite API, Open-Meteo/risk, reschedule, agent sync, Moto SQS/SNS/DLQ, and route optimization |
| **Live AWS Deployment** | `aws sts get-caller-identity` | **Not configured on this machine** | `NoCredentials` — live AWS Lambda, SQS, SNS, DLQ, CloudWatch, and Location Service have **not** been deployed or verified against a live AWS account from this workspace |

---

## Local Installation & Run Instructions (No AWS Required)

### Prerequisites
- **Python 3.12**
- **Node.js 22 LTS** & **npm**

### 1. Backend Setup (`http://localhost:8000`)
```powershell
cd d:\lastmileiq
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt
.\.venv\Scripts\python.exe scripts\init_db.py
.\.venv\Scripts\python.exe scripts\seed_demo_users.py
.\.venv\Scripts\python.exe backend\run_local.py
```
Demo credentials seeded locally:
- **Owner:** `owner-demo` / `OwnerDemo!2026`
- **Agent:** `agent-demo` / `AgentDemo!2026`

### 2. Frontend Setup (`http://localhost:5173`)
```powershell
cd d:\lastmileiq\frontend
npm install
npm run dev
```
Open **http://localhost:5173** in Chrome. Vite proxies all relative `/api/*` requests to `http://localhost:8000`.

### 3. Run Automated Tests
```powershell
# Backend tests (47 tests)
cd d:\lastmileiq
$env:AWS_DEFAULT_REGION="ap-south-1"
.\.venv\Scripts\python.exe -m pytest backend\tests -v

# Frontend tests & production build (38 tests)
cd d:\lastmileiq\frontend
npm test
npm run build
```

---

## API Documentation (Relative `/api/*`)

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Health check & active adapter status (`local` vs `aws`) |
| `POST` | `/api/auth/login` | Public | Local role-based login (`owner` / `agent`) |
| `GET` | `/api/auth/me` | Bearer | Current authenticated user profile |
| `POST` | `/api/auth/logout` | Bearer | Invalidate current token |
| `GET` | `/api/orders?date=YYYY-MM-DD` | Owner | List orders & daily counts |
| `POST` | `/api/orders` | Owner | Create order (`Idempotency-Key` supported) |
| `POST` | `/api/orders/import` | Owner | Import up to 50 CSV orders (`Idempotency-Key` supported) |
| `GET` | `/api/orders/{id}` | Owner | Fetch single order detail |
| `GET` | `/api/weather?date=YYYY-MM-DD` | Owner | List cached/simulated forecasts & risk provider |
| `POST` | `/api/weather/refresh` | Owner | Fetch Open-Meteo hourly visibility & recalculate risks |
| `POST` | `/api/simulate` | Owner | Apply/clear simulated fog override (`visibilityM`, `clear`) |
| `POST` | `/api/orders/{id}/reschedule-link` | Owner | Generate expiring single-use customer reschedule link |
| `GET` | `/api/reschedule/{id}?token=...` | Public (Token) | Customer portal view & ranked slot recommendations |
| `POST` | `/api/reschedule/{id}` | Public (Token) | Customer `confirm`, `reschedule`, or `correct_address` |
| `GET` | `/api/agents` | Owner | List active delivery agents |
| `POST` | `/api/orders/{id}/assign` | Owner | Assign order to an agent |
| `GET` | `/api/agent/orders?date=YYYY-MM-DD` | Agent | List deliveries assigned to authenticated agent |
| `POST` | `/api/sync` | Agent | Ordered offline sync with `(orderId, eventId)` deduplication |
| `GET` | `/api/notifications` | Owner | Notification queue, provider, and DLQ/CloudWatch metrics |
| `POST` | `/api/notifications/test` | Owner | Enqueue test notification (`forceFail` requires `ALLOW_DEMO_FORCED_FAILURE=true`) |
| `POST` | `/api/notifications/process` | Owner | Process pending local notifications / recover outbox |
| `POST` | `/api/notifications/dlq/{dlq_id}/replay` | Owner | Replay local DLQ notification |
| `POST` | `/api/routes/plan` | Owner | Plan slot-preserving, weather-aware route for date + agent |

---

## AWS Deployment Instructions (Opt-In)

1. **Configure AWS CLI v2** (never commit credentials):
   ```powershell
   aws configure sso --profile lastmileiq
   aws sso login --profile lastmileiq
   $env:AWS_PROFILE="lastmileiq"
   $env:AWS_DEFAULT_REGION="ap-south-1"
   aws sts get-caller-identity
   ```
2. **Deploy SAM Stack (`template.yaml`)**:
   ```powershell
   sam validate --lint
   sam build
   sam deploy --guided
   ```
3. **Enable AWS Adapters in `backend/.env`** (keep `ALLOW_DEMO_FORCED_FAILURE=false` in production):
   - `RISK_PROVIDER=aws` + `RISK_LAMBDA_FUNCTION_NAME=<stack-risk-lambda>`
   - `NOTIFICATION_PROVIDER=aws` + `NOTIFICATION_QUEUE_URL=<sqs-url>` + `NOTIFICATION_DLQ_URL=<dlq-url>` + `NOTIFICATION_DLQ_ALARM_NAME=<alarm-name>` + `ENABLE_AWS_CLOUDWATCH=true`
   - `ROUTE_PROVIDER=aws` + `ROUTE_CALCULATOR_NAME=<location-calculator>`
4. **Confirm SNS Email Subscription** from the AWS Console/email before testing live SNS delivery.

---

## Three-Minute Hackathon Demonstration Script

1. **0:00–0:35 — Owner Login & CSV Import:** Sign in as `owner-demo`, switch to `2026-12-20`, and upload `data/sample_orders.csv` (15 fictional Agra orders). Show the 5 delivery KPIs and 4 risk KPIs.
2. **0:35–1:15 — Weather & Fog Simulation:** Click **Refresh Open-Meteo** (or **Apply Fog Simulation** at `150 m`). Point out the active **Risk Calculation Provider** badge (`Local risk engine` locally, or `AWS Lambda` when deployed), `Simulated weather` badge, and high-risk score explanations.
3. **1:15–1:55 — Customer Rescheduling Portal:** Click **Reschedule Link** on a high-risk order, open the public `/reschedule/{id}?token=...` link (no login required), and select a clearer recommended slot. Show the **Rescheduled deliveries** KPI increment.
4. **1:55–2:30 — Route Planning:** Open **Route Planning**, select `agent-demo` and `2026-12-20`, and show the Leaflet map, slot-preserving sequence, fog delay warnings, and **Haversine straight-line** vs **Amazon Location Service** badge.
5. **2:30–3:00 — Agent Offline PWA & Notification Reliability:** Sign in as `agent-demo`, toggle **Chrome DevTools → Network → Offline**, mark a delivery `Dispatched`, reconnect to watch `POST /api/sync` apply without duplicates, and finish on **Notifications & Reliability** showing provider status and DLQ controls.

---

## AI Tools Used
- **Google Antigravity** (coding assistant used for frontend architecture, React/Vite implementation, PWA/IndexedDB offline sync, Vitest integration tests, and documentation).

---

## Known Limitations & Honest Status
- **Live AWS Verification:** AWS CLI credentials are not configured on this local machine, so live AWS Lambda, SQS, SNS email delivery, DLQ redrive, CloudWatch alarms, and Amazon Location Service have **not** been deployed or tested against a real AWS account from this workspace (verified only via `moto` mocks in `backend/tests/`).
- **Risk Scoring & Delays:** Weather risk scoring is deterministic and rule-based (not ML), and fog travel delays are heuristic estimates rather than live traffic data.
- **Route Distance Fallback:** Local mode uses straight-line Haversine distance (explicitly labelled as not road network travel).
