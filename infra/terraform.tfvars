# Committed on purpose: topology and demo settings are reviewed changes, not portal clicks.
# See variables.tf.

# The dev sign-in in production, with made-up data only, reset every night. Keep true for
# a live portfolio demo; switch to false and set entra_tenant_id + entra_client_id for Entra ID.
public_demo = true

# Provision Azure Service Bus (Standard) for the transactional outbox worker and ordering consumer.
enable_service_bus = true

# Host the Next.js web UI on an external VPS (infra/vps/) and expose the Azure API over HTTPS.
# Set to true to deploy the web app in Azure Container Apps with the API kept internal.
deploy_web = false
