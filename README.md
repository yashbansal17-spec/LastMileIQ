# LastMileIQ — Phase 1 starter

Weather-aware last-mile delivery platform for the Winter and Festive Season hackathon.
This repository implements the foundation, not the entire hackathon submission.
See docs/BUILD_PROMPTS.md, docs/TEAM_PLAN.md and docs/API_CONTRACT.md for subsequent steps.

## Architecture

```mermaid
flowchart LR
    O[Owner / React dashboard] --> C[Cognito]
    A[Agent / React login] --> C
    O --> G[API Gateway HTTP API]
    C --> G
    G --> L[Orders Lambda / Python 3.12]
    L --> D[(Orders)]
    L --> S[(Slots)]
    L --> E[(OrderEvents)]
    F[(Forecasts - reserved for Phase 2)]
```

Future services: EventBridge schedules -> forecasts Lambda -> Open-Meteo;
SQS -> notification Lambda -> SNS with a DLQ and CloudWatch alarm;
Amazon Location Service travel-distance matrix; customer token and offline sync APIs.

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
