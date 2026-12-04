# Infrastructure

Yhteispeli runs on Azure Container Apps, built and deployed by GitHub Actions, described in
Terraform. This folder has everything except the Dockerfiles (`apps/api/Dockerfile`,
`apps/web/Dockerfile`) and the workflow (`.github/workflows/deploy.yml`).

```
                 HTTPS
  browser ───────────────▶ VPS (infra/vps/) or ca-yhteispeli-web (when deploy_web = true)
                                │ /api/* → API_URL (HTTPS when on VPS, internal HTTP in Azure)
                                ▼
                           ca-yhteispeli-api        Fastify (external HTTPS when deploy_web = false)
                                 │ TLS (verify-full)
                                 ▼
                            psql-yhteispeli-…        PostgreSQL 17 Flexible Server, B1ms
                                 ▲
                                 │ outbox_events (SKIP LOCKED) + order_dispatches
                            ca-yhteispeli-worker     same image as the API (src/worker.ts)
                                 │ Managed Identity (RBAC, no SAS keys)
                                 ▼
                            sb-yhteispeli-…          Azure Service Bus (campaign-events → ordering)

   caj-yhteispeli-migrate       migrations, started by each deploy      } same image as the API
   caj-yhteispeli-demo-reset    made-up demo data, nightly 01:00 UTC (03:00 Helsinki) }

   id-yhteispeli-apps   managed identity: pulls images from cr…, reads secrets from kv-yhteispeli-…, sends/receives on sb-yhteispeli-…
   kv-yhteispeli-…      database-url, dev-auth-secret
   log-yhteispeli, appi-yhteispeli   logs; OpenTelemetry traces from API & worker (both get the connection string)
```

All in `rg-yhteispeli`, Sweden Central.

| Path | What | Applied by |
| --- | --- | --- |
| `bootstrap/` | Terraform state storage, the app's resource group, the container registry, the pipeline's Entra ID identity and its roles | you, once, from a laptop (local state) |
| `*.tf` | everything else: logs, Container Apps environment and apps, jobs, PostgreSQL, Service Bus, Key Vault, managed identity | the Deploy workflow (remote state) |
| `terraform.tfvars` | `public_demo = true`, `enable_service_bus = true`, `deploy_web = false`, committed on purpose | |
| `vps/` | Docker Compose + Caddyfile for hosting the Next.js web UI on your own VPS (`infra/vps/README.md`) | you, on your VPS |
| `scripts/run-job.sh` | starts a Container Apps job and waits for it | the Deploy workflow |

## How a deploy works

`.github/workflows/deploy.yml`, after the CI workflow passes on `main` (or when you run it by
hand on `main`):

1. Signs in to Azure with OIDC. GitHub issues a token naming the repository and branch; Entra
   ID trusts it because the deploy identity (a user-assigned managed identity) has a
   federated credential for exactly that subject. No secrets are stored in GitHub.
2. Builds both images for linux/amd64 and pushes them as `yhteispeli-api:<commit SHA>` and
   `yhteispeli-web:<commit SHA>`. Layers are cached in the Actions cache.
3. `terraform plan` and `apply` with those tags. Container Apps rolls each app to a new revision.
4. Runs the migration job with the new image and waits for it.
5. With `reset_demo_data` ticked (manual runs only), runs the demo reset job.
6. Smoke test: the page loads and `/api/health` (which checks the database) answers `ok`.

Pull requests that change `infra/` get `terraform fmt`, `validate` and `plan` (against the
images deployed now), with the plan in the run summary. Nothing is applied.

Migrations run after the new API revision starts, so each migration must keep the previous
code working: add columns and tables first, remove them in a later deploy.

## One-time setup

You need: an Azure subscription where you are Owner (an Azure for Students subscription
works), the repository on GitHub, and locally the Azure CLI, Terraform 1.11 or newer and the
GitHub CLI signed in to an account that can administer the repository. No rights in the
Entra ID directory are needed: the deploy identity is a managed identity, not an app
registration, so this also works in university tenants where students cannot register apps.

### 1. Sign in

```bash
az login
```

```bash
az account set --subscription "<subscription name or id>"
```

```bash
export ARM_SUBSCRIPTION_ID=$(az account show --query id --output tsv)
```

Student and trial subscriptions often allow only a few regions. Check that Sweden Central is
one of them; if not, pass one that is as `-var location=…` in step 2:

```bash
az policy assignment list --query "[?displayName=='Allowed resource deployment regions'].parameters.listOfAllowedLocations.value" --output tsv
```

### 2. Bootstrap

Replace `OWNER/REPO` with the repository exactly as GitHub spells it (the match is
case-sensitive).

```bash
cd infra/bootstrap
```

```bash
terraform init
```

```bash
export GITHUB_TOKEN=$(gh auth token)
```

```bash
terraform apply -var github_repository=OWNER/REPO
```

The GitHub provider uses `GITHUB_TOKEN` to set the repository variables. This creates, in
about two minutes:

- `rg-yhteispeli-tfstate` with a storage account for Terraform state: Entra ID access only (no
  account keys), versioning and 14 days of soft delete
- `rg-yhteispeli`, the only place the pipeline can change anything
- `cryhteispeli…`, the container registry (Standard, the tier the free offer covers; admin user off)
- the deploy identity `id-yhteispeli-github-deploy`, a user-assigned managed identity in
  `rg-yhteispeli-tfstate` (out of the pipeline's reach), with two federated credentials:
  `repo:OWNER/REPO:ref:refs/heads/main` (deploys) and `repo:OWNER/REPO:pull_request` (plans)
- its roles: Contributor on `rg-yhteispeli`; AcrPush on the registry; Key Vault Secrets
  Officer on `rg-yhteispeli` (you get this one too); Storage Blob Data Contributor on the
  state container; and Role Based Access Control Administrator on
  `rg-yhteispeli`, limited by a condition to assigning AcrPull, Key Vault Secrets User,
  Key Vault Secrets Officer, Azure Service Bus Data Sender and Azure Service Bus Data Receiver,
  so it cannot make anyone Owner
- for you, Storage Blob Data Contributor on the state container, to run `terraform plan` locally
- the seven repository variables the deploy workflow reads: `AZURE_CLIENT_ID`,
  `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `AZURE_RESOURCE_GROUP`, `ACR_NAME`,
  `TFSTATE_RESOURCE_GROUP`, `TFSTATE_STORAGE_ACCOUNT`. They are variables, not secrets: none
  of them grants access on its own.

Keep `infra/bootstrap/terraform.tfstate` (it is git-ignored): you need it to tear down.

### 3. First deploy

Push `main`. CI runs, then Deploy. The first deploy takes 15–20 minutes, most of it creating
the PostgreSQL server; later ones take 5–8.

The database is empty after the first deploy, so the demo has nobody to sign in as. Run
Deploy once by hand with the demo data:

```bash
gh workflow run Deploy --ref main -f reset_demo_data=true
```

The API address is in the run summary, and in `terraform output api_url` (or `web_url` if
`deploy_web = true`). With `deploy_web = false`, follow `infra/vps/README.md` to point your
VPS web container's `API_URL` at that HTTPS endpoint. After that the demo data is reset every
night at 01:00 UTC (03:00 in Helsinki in winter), which undoes whatever visitors changed
(the dev sign-in lets anyone act as any admin) and keeps the demo campaigns' dates current.

## Running Terraform from a laptop

Deploys go through the workflow. From a laptop, plan (or destroy):

```bash
cd infra
```

```bash
terraform -chdir=bootstrap output -raw backend_config > backend.hcl
```

```bash
export TF_VAR_acr_name=$(terraform -chdir=bootstrap output -json github_variables | jq -r .ACR_NAME)
```

```bash
terraform init -backend-config=backend.hcl
```

```bash
terraform plan -var api_image_tag=$(terraform output -raw api_image_tag) -var web_image_tag=$(terraform output -raw web_image_tag)
```

Bootstrap gave you and the pipeline the same rights on the app's resource group, so plans
from a laptop and from the workflow agree. Routine deploys still go through the workflow, so
every change is a commit.

## Monthly cost

List prices for Sweden Central, December 2026, rounded. Check the
[pricing calculator](https://azure.microsoft.com/pricing/calculator/) for your currency and
agreement.

| Item | Choice | ≈ EUR / month |
| --- | --- | --- |
| PostgreSQL Flexible Server | Burstable B1ms (1 vCPU, 2 GiB), 32 GB P4, 7-day backups, no HA | 17–20 |
| Azure Service Bus | Standard tier (topic + ordering subscription, RBAC only; optional via `enable_service_bus`) | 9–10 |
| Container registry | Basic | 5 |
| Container Apps, 3 apps + 2 jobs | Consumption, 0.25 vCPU / 0.5 GiB (API & web scale to zero; worker stays at 1) | 5–6 |
| Log Analytics + Application Insights | pay per GB, 30 days, capped at 0.5 GB/day | 0 (first 5 GB/month free); at most ~25 if the cap is hit every day |
| Key Vault, managed identity, state storage | | < 1 |
| **Total** | | **≈ 37–42** (or ≈ 23–26 with `enable_service_bus = false`) |

Levers:

- **Cold starts.** With `min_replicas = 0` the first visitor after a quiet spell waits a few
  seconds while the web app and the API start. Before sharing the link (an interview week),
  set `min_replicas = 1` in `terraform.tfvars`: about 5 EUR a month per app while idle.
- **Pause the database.** `az postgres flexible-server stop --resource-group rg-yhteispeli --name <server>`
  stops compute billing (storage is still billed) for up to 7 days, after which Azure starts it
  again. The app answers 503 from `/health` while it is stopped.
- **Free account.** A new Azure free account includes 750 hours a month of B1ms and 32 GB of
  storage for 12 months, which covers the database.

## Tear down

Everything the workflow created, then the bootstrap. First stop deploys, or the next push to
`main` will fail at sign-in (or recreate everything if you only do the first part):

```bash
gh workflow disable Deploy
```

Then, from `infra/` with `backend.hcl` and `TF_VAR_acr_name` set as in "Running Terraform
from a laptop":

```bash
terraform destroy -var api_image_tag=unused -var web_image_tag=unused
```

```bash
GITHUB_TOKEN=$(gh auth token) terraform -chdir=bootstrap destroy -var github_repository=OWNER/REPO
```

The Key Vault stays soft-deleted for 7 days at no cost. To remove it at once:

```bash
az keyvault purge --name <kv-yhteispeli-… from the destroy output>
```

If the bootstrap state is lost, delete by hand: `az group delete --name rg-yhteispeli`,
and `az group delete --name rg-yhteispeli-tfstate` (which holds the deploy identity too).
Remove the repository variables with `gh variable delete <NAME>`.

## Troubleshooting

- **`AADSTS700213: No matching federated identity record found`.** The token's subject does
  not match a federated credential. The error prints the subject: check the owner and
  repository spelling (case-sensitive) and that the run is on `main` (deploy) or a pull
  request from a branch of this repository (plan).
- **First apply: 403 writing a Key Vault secret, or a revision cannot pull its image.** New role
  assignments took longer than the 60-second wait to propagate. Re-run the workflow.
- **Smoke test: `/api/health` answers 502.** The web app cannot reach the API. Look at the
  API's console log in Log Analytics (`ContainerAppConsoleLogs_CL | where ContainerAppName_s == "ca-yhteispeli-api"`).
  The API exits at start-up when `public_demo` is false: Entra ID sign-in does not exist yet,
  so the dev sign-in is its only sign-in.
- **`/api/health` answers 503.** The API runs but cannot reach PostgreSQL: the server may be
  stopped, or the connection failed TLS verification (the log says which).

## Hardening, not done yet

Deliberately left out to keep the first version small and cheap; each is a contained change.

- **Private database.** A virtual network with a delegated subnet for PostgreSQL (private
  access and a private DNS zone, about 0.50 EUR a month) and one for the Container Apps
  environment, then drop the "Azure services" firewall rule.
- **Passwordless database access.** Entra ID authentication on PostgreSQL with the apps'
  managed identity, and a database role for the app with fewer rights than the admin login
  it uses today (migrations and the app share one login). Needs a token provider in the API.
- **Secrets out of Terraform state.** Today the generated passwords are in the state file
  (protected by Entra ID-only access to the storage account). Write-only arguments
  (`administrator_password_wo`, `value_wo`) with an ephemeral password keep them out.
- **A read-only identity for pull-request plans.** Plans use the deploy identity, so anyone
  who can open a pull request from a branch of this repository can run code with its rights.
  Fine for a one-person repository; with collaborators, give plans their own identity.
- **Approval before production.** A GitHub environment with required reviewers on the deploy
  job (its federated credential subject then becomes `environment:production`).
- **Encrypted traffic between the apps** (`mutual_tls_enabled` on the environment) and a cost
  budget alert on the resource group.
