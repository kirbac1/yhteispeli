# Committed on purpose: topology and demo settings are reviewed changes, not portal clicks.
# See variables.tf.

# The dev sign-in in production, with made-up data only, reset every night. Keep true for
# a live portfolio demo; switch to false and set entra_tenant_id + entra_client_id for Entra ID.
public_demo = true

# Provision Azure Service Bus (Standard) for the transactional outbox worker and ordering consumer.
enable_service_bus = true

# Deploy the Next.js web UI in Azure Container Apps for a live public demo URL (API stays
# internal). Set to false if hosting the web UI on an external VPS (infra/vps/).
deploy_web = true

# Sweden Central had no capacity for the free B1ms size when this was first deployed
# (RegionalAllocationFailed, twice). Denmark East is the nearest region this Azure for
# Students subscription allows; the apps stay in a nearby EU region.
postgres_location = "denmarkeast"

# Azure for Students caps Container Apps environments to Express mode across regions
# (MaxNumberOfEnvironmentsInSubExceeded for WorkloadProfiles). Express mode disallows
# Key Vault secret references and Container Apps Jobs; flip to false on a standard/enterprise subscription.
container_apps_location = "germanywestcentral"
express_environment     = true

# Keep one replica of the API and web app warm: a cold start took 32 s, too slow for people
# opening the demo or the iOS app (TestFlight) for the first time. Costs roughly 5-10 EUR a
# month per app; set 0 to scale to zero again.
min_replicas = 1
