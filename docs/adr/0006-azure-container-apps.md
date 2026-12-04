# 0006. Azure Container Apps instead of AKS

- Status: accepted
- Date: 2026-12-04

## Context

The service runs three long-lived containers—the Next.js web app, the Fastify API, and the outbox/Service Bus worker—plus two short-lived tasks (database migrations and the nightly demo reset). A small team needs container portability, autoscaling, managed TLS, Kubernetes-style health probes, and Managed Identity access to Azure services, without spending engineering time on cluster operations.

## Decision

Deploy to **Azure Container Apps** (Consumption workload profile), managed with Terraform (`infra/`) and deployed from GitHub Actions via Entra ID OIDC:

- **No cluster to operate.** Azure manages the underlying Kubernetes control plane, Envoy ingress, TLS certificates, KEDA autoscaling, and host patching.
- **Same container patterns as Kubernetes.** Apps stay stateless, run as non-root (`USER node`), handle `SIGTERM` gracefully (draining HTTP requests and in-flight worker ticks), and separate `startup`, `liveness`, and `readiness` probes (`/health` checks PostgreSQL on readiness only, so a database blip stops traffic without triggering restart loops).
- **Managed Identity everywhere.** A single user-assigned identity (`id-yhteispeli-apps`) pulls images from ACR, reads secrets from Key Vault, and sends/receives on Azure Service Bus with SAS keys disabled (`local_auth_enabled = false`).
- **Topology flexibility.** `deploy_web` allows running the web UI either in Container Apps (internal API) or on an external VPS (`infra/vps/`, API over HTTPS). `postgres_location` and `container_apps_location` allow placing resources in nearby EU regions when a region lacks capacity or quota.
- **Subscription portability (`express_environment`).** Standard Workload Profiles environments use Key Vault secret references and Container Apps Jobs (`caj-yhteispeli-migrate`, `caj-yhteispeli-demo-reset`). On subscriptions capped to Express mode (such as Azure for Students), `express_environment = true` falls back cleanly to encrypted Container App secrets, HTTPS-only ingress, and direct migration runs.

Rejected:

- **Azure Kubernetes Service (AKS).** Paying for and operating cluster upgrades, node pools, ingress controllers, cert-manager, and KEDA adds significant operational overhead for three stateless services that do not need custom cluster extensions.
- **Azure App Service.** Works for HTTP apps, but fits less naturally for non-HTTP background workers and event-driven scaling.
- **Azure Functions.** Splits a cohesive modular monolith ([0001](0001-modular-monolith.md)) into separate function bindings and complicates local parity and shared Fastify middleware.

## Consequences

Good:

- Near-zero idle compute cost on the Consumption profile (`min_replicas = 0` for HTTP apps, `1` for the worker).
- Standard Dockerfiles (`apps/api/Dockerfile`, `apps/web/Dockerfile`) run identically locally, on a VPS, in Container Apps, or on AKS if we ever move.
- Zero static cloud credentials in GitHub Actions or application config.

Costs and limits:

- `min_replicas = 0` introduces a few seconds of cold start after idle periods (set `min_replicas = 1` when predictable first-byte latency matters).
- Express environments do not support Container Apps Jobs, Key Vault secret references, or internal app-to-app service discovery; production deployments should use a Standard Workload Profiles environment.
- Revisit **AKS** only if the platform grows to require custom Kubernetes CRDs/operators, specialized or GPU node pools, multi-team cluster tenancy, or fine-grained cluster-wide network policies.
