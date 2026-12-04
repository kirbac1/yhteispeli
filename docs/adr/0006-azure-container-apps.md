# 0006. Azure Container Apps instead of AKS

- Status: accepted
- Date: 2026-12-04

## Context

The service runs three long-lived containers—the Next.js web app, the Fastify API, and the outbox/Service Bus worker—plus short-lived tasks (database migrations, the nightly demo reset and the nightly dbt run). A small team needs container portability, autoscaling, managed TLS, Kubernetes-style health probes, and Managed Identity access to Azure services, without spending engineering time on cluster operations.

## Decision

Deploy to **Azure Container Apps** (a Consumption workload profile environment, or an Express one where the subscription allows nothing else), managed with Terraform (`infra/`) and deployed from GitHub Actions via Entra ID OIDC:

- **No cluster to operate.** Azure manages the underlying Kubernetes control plane, Envoy ingress, TLS certificates, KEDA autoscaling, and host patching.
- **Same container patterns as Kubernetes.** Apps stay stateless, run as non-root (`USER node`), handle `SIGTERM` gracefully (draining HTTP requests and in-flight worker ticks), and separate `startup`, `liveness`, and `readiness` probes (`/health` checks PostgreSQL on readiness only, so a database blip stops traffic without triggering restart loops).
- **Managed Identity everywhere.** A single user-assigned identity (`id-yhteispeli-apps`) pulls images from ACR, reads secrets from Key Vault, and sends/receives on Azure Service Bus with SAS keys disabled (`local_auth_enabled = false`).
- **Topology flexibility.** `deploy_web` allows running the web UI either in Container Apps (internal API) or on an external VPS (`infra/vps/`, API over HTTPS). `postgres_location` and `container_apps_location` allow placing resources in nearby EU regions when a region lacks capacity or quota.
- **Subscription portability (`express_environment`).** Standard Workload Profiles environments use Key Vault secret references and Container Apps Jobs (`caj-yhteispeli-migrate`, `caj-yhteispeli-demo-reset`). On subscriptions capped to Express mode (such as Azure for Students), `express_environment = true` falls back to encrypted Container App secrets and HTTPS-only ingress. Express has no jobs, so the deploy workflow does their work itself: it opens the PostgreSQL firewall to the runner's own address, migrates with the image it just built, seeds the demo data only into an empty database, and closes the firewall again.

Rejected:

- **Azure Kubernetes Service (AKS).** Paying for and operating cluster upgrades, node pools, ingress controllers, cert-manager, and KEDA adds significant operational overhead for three stateless services that do not need custom cluster extensions.
- **Azure App Service.** Works for HTTP apps, but fits less naturally for non-HTTP background workers and event-driven scaling.
- **Azure Functions.** Splits a cohesive modular monolith ([0001](0001-modular-monolith.md)) into separate function bindings and complicates local parity and shared Fastify middleware.

## Consequences

Good:

- Low idle cost: one small replica each for the web app, the API and the worker. `min_replicas = 0` scales the web app and API to zero for almost nothing.
- Standard Dockerfiles (`apps/api/Dockerfile`, `apps/web/Dockerfile`) run identically locally, on a VPS, in Container Apps, or on AKS if we ever move.
- Zero static cloud credentials in GitHub Actions or application config.

Costs and limits:

- Scaling to zero made the first request after a quiet spell wait about 30 seconds, too slow for someone opening the demo, so the demo keeps one warm replica (`min_replicas = 1`).
- GitHub can name the repository by numeric ID in its OIDC subject (immutable subjects, the default for new repositories). The deploy identity trusts both the name and the ID form, so changing that setting cannot lock the deploy out.
- Express environments do not support Container Apps Jobs, Key Vault secret references, or internal app-to-app service discovery; production deployments should use a Standard Workload Profiles environment.
- Revisit **AKS** only if the platform grows to require custom Kubernetes CRDs/operators, specialized or GPU node pools, multi-team cluster tenancy, or fine-grained cluster-wide network policies.
