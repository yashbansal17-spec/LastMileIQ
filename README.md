# LastMileIQ — Phase 1 Hybrid Foundation

Weather-aware last-mile delivery intelligence platform built with a **hybrid local-first architecture** and progressive AWS integration.

See [docs/API_CONTRACT.md](docs/API_CONTRACT.md), [docs/TEAM_PLAN.md](docs/TEAM_PLAN.md), and [docs/BUILD_PROMPTS.md](docs/BUILD_PROMPTS.md) for the full 7-phase roadmap and coordination plan.

## Architecture (Phase 1)

- **Local-first default (no AWS credentials required):**
  - **Backend (`http://localhost:8000`)**: Modular FastAPI + Python 3.12 + SQLite + SQLAlchemy (`models/`, `schemas/`, `repositories/`, `services/`, `routers/`) with local role-based PBKDF2/HMAC authentication (`backend/src/app.py`).
  - **Frontend (`http://localhost:5173`)**: React + Vite with `/api` proxy (`frontend/vite.config.js`), requiring zero AWS credentials, Cognito IDs, or API Gateway URLs.
  - **Repository & service interfaces (`backend/src/repositories/`, `backend/src/services/`)**: Swappable storage (`sqlite` / `dynamodb`), auth (`local` / `cognito`), and explicitly labelled local fallbacks for Phase 2–6 capabilities (`local_fallback`, `local_haversine`).
- **Progressive AWS target (`template.yaml`, `backend/src/handler.py`, `backend/src/repository.py`)**:
  - AWS SAM stack with API Gateway HTTP API v2, Lambda Python 3.12, Cognito, and DynamoDB (`Orders`, `Slots`, `OrderEvents`, `Forecasts`).

## Quick Start (Local-First — No AWS Required)

### 1. Backend (`http://localhost:8000`)

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt

# Initialize or migrate SQLite tables (users, orders, slots, order_events, forecasts, schema_migrations)
.\.venv\Scripts\python.exe scripts/migrate_db.py
.\.venv\Scripts\python.exe scripts/init_db.py

# Seed development-only demo accounts (owner-demo, agent-demo)
.\.venv\Scripts\python.exe scripts/seed_demo_users.py

# Start FastAPI server on http://127.0.0.1:8000
.\.venv\Scripts\python.exe backend/run_local.py
```

By default in `local` mode:
- SQLite database is created at `backend/lastmileiq.db`.
- Local demo users are seeded on startup:
  - `owner-demo` (role: `owner`, default local password: `OwnerDemo!2026`)
  - `agent-demo` (role: `agent`, default local password: `AgentDemo!2026`)
- Override defaults via `backend/.env` (see `backend/.env.example`).

### 2. Frontend (`http://localhost:5173`)

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` and sign in as `owner-demo`. Vite proxies all `/api/*` requests to `http://localhost:8000`.
Select date `2026-12-20` and import `data/sample_orders.csv` to verify 15 sample orders, atomic slot booking, and risk status (`unknown` in Phase 1).

### 3. Run Tests

From repository root:

```powershell
# Existing AWS foundation unit tests (unittest + FakeRepo)
.\.venv\Scripts\python.exe -m unittest backend/tests/test_foundation.py -v

# Local FastAPI + SQLite + local auth + adapter tests (pytest)
.\.venv\Scripts\python.exe -m pytest backend/tests -v

# Frontend unit tests
cd frontend
npm test
```

### 4. Phase 2: Weather Intelligence & Risk Engine (Local vs AWS Lambda)

- **Local Mode (default, no AWS credentials required):**
  - `RISK_PROVIDER=local` uses [risk_engine.py](backend/src/risk_engine.py) via `LocalRiskService` without importing `boto3`.
  - `APScheduler` refreshes Open-Meteo hourly visibility forecasts every 60 minutes; if Open-Meteo fails, the last cached forecast in SQLite is preserved and labelled `stale_cache`.
  - Use `POST /api/simulate` (or the Weather & Fog Risk Simulator panel in the Owner Dashboard) to simulate fog visibility and verify instant risk recalculation.
- **Actual AWS Lambda Mode (opt-in after `sam deploy`):**
  1. Deploy the SAM stack (`sam validate --lint`, `sam build`, `sam deploy`).
  2. Read the `RiskEngineFunctionName` output from CloudFormation.
  3. Set backend environment variables in `backend/.env` (never commit AWS credentials):
     ```dotenv
     RISK_PROVIDER=aws
     RISK_LAMBDA_FUNCTION_NAME=<RiskEngineFunctionName>
     RISK_LAMBDA_TIMEOUT_SECONDS=5.0
     RISK_LAMBDA_ALLOW_FALLBACK=true
     AWS_REGION=ap-south-1
     ```
  4. Configure local AWS CLI/SSO credentials (`aws sso login --profile lastmileiq` + `$env:AWS_PROFILE="lastmileiq"`) and restart `backend/run_local.py`. Responses will report `executedOn: "aws_lambda"` (`isAws: true`), or `executedOn: "local_fallback"` (`fallbackUsed: true`) if Lambda invocation fails.

### 5. Phase 5: Reliable Notifications & AWS SQS / Lambda / SNS / DLQ

#### Local Mode (default, no AWS credentials required)
- `NOTIFICATION_PROVIDER=local` uses a durable SQLite outbox (`notifications`) and background worker (`notification_outbox_worker`) with 3-attempt retries and a local DLQ (`notification_dlq`), explicitly marked `isSimulated: true` and `awsMetrics: null`.
- `Idempotency-Key` headers on `POST /api/orders` and `POST /api/orders/import` prevent duplicate order creation and slot double-booking (`X-Idempotent-Replay: true` on matching retry; `409` on payload mismatch).

#### Actual AWS SQS + Lambda + SNS + DLQ Deployment & Verification
1. Deploy with a test email address (`TestEmailAddress`) and optionally `AllowDemoForcedFailure=true` in non-production demo stacks:
   ```powershell
   $env:SAM_CLI_TELEMETRY="0"
   sam validate --lint
   sam build
   sam deploy --parameter-overrides TestEmailAddress=you@example.com AllowDemoForcedFailure=true
   ```
2. **Confirm the SNS email subscription**: check your inbox (`you@example.com`) for the AWS Notifications confirmation email and click **Confirm subscription** before testing delivery.
3. Read CloudFormation outputs (`NotificationQueueUrl`, `NotificationDLQUrl`, `NotificationDLQAlarmName`, `NotificationTopicArn`) and configure `backend/.env` (never commit AWS credentials):
   ```dotenv
   NOTIFICATION_PROVIDER=aws
   NOTIFICATION_QUEUE_URL=<NotificationQueueUrl>
   NOTIFICATION_DLQ_URL=<NotificationDLQUrl>
   NOTIFICATION_DLQ_ALARM_NAME=<NotificationDLQAlarmName>
   ENABLE_AWS_CLOUDWATCH=true
   ALLOW_DEMO_FORCED_FAILURE=true
   AWS_REGION=ap-south-1
   ```
4. **Least-privilege IAM**: `NotificationWorkerFunction` only grants `sns:Publish` on `NotificationTopic` and `dynamodb:PutItem` on `NotificationDedupe` (plus SAM's SQS trigger permissions). Your local backend runtime identity only needs `sqs:SendMessage` on `NotificationQueue`, `sqs:GetQueueAttributes` on `NotificationQueue`/`NotificationDLQ`, and `cloudwatch:DescribeAlarms` on `NotificationDLQAlarm`.
5. **Verify SNS delivery & DLQ redrive**:
   - Call `POST /api/notifications/test` with `{"eventType":"high_risk_detected","orderId":"demo-1","forceFail":false}` -> verify email arrives via SNS and CloudWatch logs show `notification_sns_published` (without PII).
   - Call `POST /api/notifications/test` with `{"eventType":"high_risk_detected","orderId":"demo-dlq","forceFail":true}` -> SQS retries `NotificationWorkerFunction` 3 times (`maxReceiveCount=3`) and redrives the message to `NotificationDLQ`, triggering `NotificationDLQAlarm` (`GET /api/notifications` shows live `awsMetrics.dlqVisible >= 1`).

#### Moto Optional Adapter Tests
```powershell
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest backend/tests -v
```

---

## AWS SAM Deployment Reference (Optional / Progressive AWS Mode)

## 1. Install and verify prerequisites (Windows PowerShell)

Install Git, Node.js 22 LTS, Python 3.12, AWS CLI v2, AWS SAM CLI, and optionally Docker Desktop for container-based local testing. Use official installers. Open a NEW PowerShell terminal; run:

```powershell
git --version
node --version
npm --version
py -3.12 --version
aws --version
sam --version
```

Do not install Python AWS CLI v1 from pip in place of AWS CLI v2. Configure an IAM/SSO identity authorized to deploy this stack; do not use root access keys or share credentials.
If your account offers IAM Identity Center:

```powershell
aws configure sso --profile lastmileiq
aws sso login --profile lastmileiq
$env:AWS_PROFILE="lastmileiq"
aws sts get-caller-identity
```

If your AWS administrator provides an IAM access-key identity instead, use `aws configure --profile lastmileiq` privately and set the same environment variable. Do not paste secrets in a chat or repository.

Choose one region and keep it consistent; this guide uses Mumbai (ap-south-1). Check the authorized services/quotas and billing budget before deployment.

## 2. Create shared GitHub repository

Only Person 1 creates a new **empty** private GitHub repository (without README, license, .gitignore) and extracts this starter as the working tree:

```powershell
cd LastMileIQ
git init
git branch -M main
git add .
git commit -m "chore: bootstrap LastMileIQ foundation"
git remote add origin https://github.com/YOUR_USERNAME/LastMileIQ.git
git push -u origin main
```

Invite Person 2 under repository Settings > Collaborators. Person 2 accepts the invite then clones:

```powershell
git clone https://github.com/YOUR_USERNAME/LastMileIQ.git
cd LastMileIQ
```

Both: work in task branches, never share keys or push straight into main. Both install the tooling above; only one teammate deploys the shared development stack after merging.

## 3. Run backend tests (from repository root)

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m unittest discover -s backend/tests -v
```

No pip packages are needed for these tests. They test pure domain/HTTP code using a fake repository; they do not substitute for AWS integration tests.

## 4. Deploy backend once (Person 1, repository root)

```powershell
$env:AWS_PROFILE="lastmileiq"
aws sts get-caller-identity
sam validate --lint
sam build
sam deploy --guided
```

Guided settings:
- Stack: lastmileiq-dev
- Region: ap-south-1
- DefaultSlotCapacity: 8
- AllowedOrigin: http://localhost:5173
- Confirm changes: Y (review changes)
- Allow IAM role creation: Y (required; review the template)
- Save arguments: Y

Review CloudFormation resources and any permission errors. The template provisions billable cloud services; configure budgets and delete test resources when finished.

```powershell
aws cloudformation describe-stacks --stack-name lastmileiq-dev --region ap-south-1 --query "Stacks[0].Outputs" --output table
```

## 5. Create test users (Person 1 only)

Set the output UserPoolId in your terminal:

```powershell
$pool = aws cloudformation describe-stacks --stack-name lastmileiq-dev --region ap-south-1 --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue | [0]" --output text
aws cognito-idp admin-create-user --user-pool-id $pool --username owner-demo --message-action SUPPRESS --region ap-south-1
aws cognito-idp admin-add-user-to-group --user-pool-id $pool --username owner-demo --group-name owner --region ap-south-1
aws cognito-idp admin-create-user --user-pool-id $pool --username agent-demo --message-action SUPPRESS --region ap-south-1
aws cognito-idp admin-add-user-to-group --user-pool-id $pool --username agent-demo --group-name agent --region ap-south-1
```

In Cognito console, set separate **permanent** passwords for these accounts using a secure private method (for example, `admin-set-user-password --permanent` from a private terminal with a variable populated securely).
The following PowerShell script prompts for each password without echoing it; the value is passed to AWS CLI in process arguments briefly, so run only on your trusted machine, not a shared computer.

```powershell
foreach ($username in @("owner-demo", "agent-demo")) {
  $secure = Read-Host "Unique permanent password for $username (12+ chars incl upper/lower/digit/symbol)" -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    aws cognito-idp admin-set-user-password --user-pool-id $pool --username $username --password $plain --permanent --region ap-south-1
    if ($LASTEXITCODE -ne 0) { throw "Password update failed" }
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    Remove-Variable plain -ErrorAction SilentlyContinue
  }
}
```

Share a separate limited test account with the teammate via a secure channel or create their own owner/agent test users. Never share AWS IAM credentials.

## 6. Run frontend (both teammates)

```powershell
cd frontend
Copy-Item .env.example .env.local
notepad .env.local
```

Replace all three values with CloudFormation outputs (no quotation marks needed):

```dotenv
VITE_API_URL=<ApiUrl>
VITE_USER_POOL_ID=<UserPoolId>
VITE_USER_POOL_CLIENT_ID=<UserPoolClientId>
```

These are client configuration, not AWS secret keys. Still keep .env.local out of Git.
Then:

```powershell
npm ci
npm run dev
```

Open http://localhost:5173. Sign in as owner-demo. Select 2026-12-20 and import data/sample_orders.csv with sample data enabled. Refresh if the eventually consistent index is briefly behind. Expect 15 orders, no delivered orders, and unknown risk. Log out and sign in as agent-demo; agent sees a separate placeholder workspace for Phase 4. To add a single order, enter a slot with free capacity and valid coordinates.

Run the production build:

```powershell
npm run build
```

The starter includes package-lock.json; use npm ci for reproducible installs. Commit intentional dependency changes together with the updated lockfile.

## 7. Prepare frontend hosting (after local test)

Connect the shared GitHub repository + main branch in AWS Amplify Hosting. Use the frontend app root and the repo's amplify.yml. Add VITE_API_URL, VITE_USER_POOL_ID, VITE_USER_POOL_CLIENT_ID as build environment variables.
Deploy. Once the generated HTTPS origin is known, update AllowedOrigin on the SAM stack via sam deploy --guided (or a reviewed parameter override) to exactly that origin, without a trailing slash. For local development after hosting, choose a separate dev stack or extend CORS to explicitly allow both known origins. Do not use wildcard CORS for a privileged app.
After allowing the hosting origin, use the same test flow from the HTTPS website. Add a SPA rewrite for customer routes when Phase 3 introduces them.

## 8. Integration checklist

- Owner can sign in, create an order, import sample CSV, list selected date and view counts.
- Agent can sign in but cannot call owner endpoints.
- Wrong latitude/date returns HTTP 400.
- An unknown order returns HTTP 404.
- Ninth order in a slot of capacity eight returns 409 (test a dedicated date).
- Inspect Orders, Slots and OrderEvents in DynamoDB; a successful create increments booked and creates a single event in the same transaction.
- Check CloudWatch Lambda logs; do not log contact/address/token values.
- Import is bounded to 50 rows; validation errors reject the whole CSV before writes. A full slot or AWS error can cause partial success. Do not reimport the whole CSV; idempotency is a Phase 5 feature.
- GET uses an eventually consistent GSI. A freshly created order may take a moment to appear.

## 9. Subsequent deploy / cleanup

From repository root, after PR merge:
```powershell
git pull origin main
sam validate --lint
sam build
sam deploy
```
After the hackathon, with teammate consent and following any data-retention requirements:
```powershell
sam delete --stack-name lastmileiq-dev --region ap-south-1
```
Separately delete any Amplify hosting app and Phase 5/6 resources that were created outside this stack; check AWS billing.

## Known limits

Phase 1 only. Forecasts empty, risk always unknown, no status update, rescheduling, PWA, notifications, routes or live weather yet. All 15 sample rows are fictional, and no actual customers should be contacted. The test suite uses a fake repository, so run the cloud integration checklist before the demo.
