# The platform the two apps run on: logs, the Container Apps environment, the apps'
# identity, the database and the secrets. The apps and jobs themselves are in apps.tf.
#
# Cost, in Sweden Central at list prices (see README.md for the total):
#   PostgreSQL B1ms + 32 GB      ~ 17 EUR / month   the only always-on charge of any size
#   Container registry Standard  ~  0 for 12 months on the free offer (in infra/bootstrap)
#   Container Apps, scale to 0   ~  0               within the monthly free grant at demo traffic
#   Log Analytics / App Insights ~  0               first 5 GB a month free; capped at 0.5 GB a day
#   Key Vault, identity, storage ~  0               cents

data "azurerm_client_config" "current" {}

data "azurerm_resource_group" "app" {
  name = var.resource_group_name
}

data "azurerm_container_registry" "main" {
  name                = var.acr_name
  resource_group_name = var.resource_group_name
}

# Key Vault and PostgreSQL names are global, so they get a short random suffix. A rebuild
# after `terraform destroy` gets a new one, so it never collides with the soft-deleted vault.
resource "random_string" "suffix" {
  length  = 5
  upper   = false
  special = false
}

locals {
  location                = data.azurerm_resource_group.app.location
  postgres_location       = coalesce(var.postgres_location, local.location)
  container_apps_location = coalesce(var.container_apps_location, local.location)
  rg                      = data.azurerm_resource_group.app.name
  suffix                  = random_string.suffix.result
  tags                    = { app = "yhteispeli", managed-by = "terraform" }
}

# PostgreSQL gets its own global name suffix tied to its region: if a region refuses
# creation for capacity and postgres_location moves, Azure can hold the failed server name
# in the old region, so changing region mints a fresh name without touching Key Vault or
# Service Bus.
resource "random_string" "postgres_suffix" {
  length  = 5
  upper   = false
  special = false
  keepers = {
    location = local.postgres_location
  }
}

# --- Logs and telemetry ------------------------------------------------------------------

# Pay-as-you-go with the first 5 GB a month free. The daily cap stops a log loop from
# turning into a bill; when it is hit, logs stop until the next UTC day.
resource "azurerm_log_analytics_workspace" "main" {
  name                = "log-yhteispeli"
  location            = local.location
  resource_group_name = local.rg
  sku                 = "PerGB2018"
  retention_in_days   = 30
  daily_quota_gb      = 0.5
  tags                = local.tags
}

# Where OpenTelemetry traces and metrics go once the apps export them: both apps already
# get APPLICATIONINSIGHTS_CONNECTION_STRING and OTEL_SERVICE_NAME. Stored in the same
# workspace, so it shares the free allowance and the cap.
resource "azurerm_application_insights" "main" {
  name                = "appi-yhteispeli"
  location            = local.location
  resource_group_name = local.rg
  workspace_id        = azurerm_log_analytics_workspace.main.id
  application_type    = "web"
  tags                = local.tags
}

# --- Container Apps environment ----------------------------------------------------------

# Workload-profiles environment with only the Consumption profile: billed per second of use,
# nothing for the environment itself.
resource "azurerm_container_app_environment" "main" {
  name                       = "cae-yhteispeli"
  location                   = local.container_apps_location
  resource_group_name        = local.rg
  logs_destination           = "log-analytics"
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id

  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
  }

  tags = local.tags
}

# --- The apps' identity ------------------------------------------------------------------

# One user-assigned identity for both apps and the jobs: it pulls images and reads secrets.
# User-assigned rather than system-assigned so its roles exist before the apps do, and the
# first revision can pull its image.
resource "azurerm_user_assigned_identity" "apps" {
  name                = "id-yhteispeli-apps"
  location            = local.location
  resource_group_name = local.rg
  tags                = local.tags
}

resource "azurerm_role_assignment" "apps_acr_pull" {
  scope                = data.azurerm_container_registry.main.id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_user_assigned_identity.apps.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "apps_secrets_user" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.apps.principal_id
  principal_type       = "ServicePrincipal"
}

# Writing the secrets needs Key Vault Secrets Officer, which infra/bootstrap grants on the
# resource group to the pipeline and to whoever ran the bootstrap.

# New role assignments take a while to reach Key Vault, Service Bus and the registry.
# Without the wait, the first apply fails writing secrets or the first revision fails starting.
resource "time_sleep" "rbac" {
  create_duration = "60s"
  depends_on = [
    azurerm_role_assignment.apps_acr_pull,
    azurerm_role_assignment.apps_secrets_user,
    azurerm_role_assignment.apps_servicebus_sender,
    azurerm_role_assignment.apps_servicebus_receiver,
  ]
}

# --- Service Bus (outbox events -> ordering consumer) ------------------------------------

# Standard tier supports topics and subscriptions. Local SAS auth is disabled: the worker
# authenticates with the user-assigned managed identity (Azure Service Bus Data Sender/Receiver).
resource "azurerm_servicebus_namespace" "main" {
  count = var.enable_service_bus ? 1 : 0

  name                = "sb-yhteispeli-${local.suffix}"
  location            = local.location
  resource_group_name = local.rg
  sku                 = "Standard"
  local_auth_enabled  = false
  minimum_tls_version = "1.2"
  tags                = local.tags
}

resource "azurerm_servicebus_topic" "campaign_events" {
  count = var.enable_service_bus ? 1 : 0

  name         = "campaign-events"
  namespace_id = azurerm_servicebus_namespace.main[0].id
}

resource "azurerm_servicebus_subscription" "ordering" {
  count = var.enable_service_bus ? 1 : 0

  name                                 = "ordering"
  topic_id                             = azurerm_servicebus_topic.campaign_events[0].id
  max_delivery_count                   = 5
  dead_lettering_on_message_expiration = true
}

resource "azurerm_role_assignment" "apps_servicebus_sender" {
  count = var.enable_service_bus ? 1 : 0

  scope                = azurerm_servicebus_namespace.main[0].id
  role_definition_name = "Azure Service Bus Data Sender"
  principal_id         = azurerm_user_assigned_identity.apps.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "apps_servicebus_receiver" {
  count = var.enable_service_bus ? 1 : 0

  scope                = azurerm_servicebus_namespace.main[0].id
  role_definition_name = "Azure Service Bus Data Receiver"
  principal_id         = azurerm_user_assigned_identity.apps.principal_id
  principal_type       = "ServicePrincipal"
}

# --- Key Vault ---------------------------------------------------------------------------

# Standard tier: secrets operations cost a few cents per 10,000. Access by Azure RBAC only.
# Purge protection is off so `terraform destroy` really ends the bill.
resource "azurerm_key_vault" "main" {
  name                       = "kv-yhteispeli-${local.suffix}"
  location                   = local.location
  resource_group_name        = local.rg
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  purge_protection_enabled   = false
  soft_delete_retention_days = 7
  tags                       = local.tags
}

# Signs the dev sign-in stub's tokens. Only used while public_demo is on.
resource "random_password" "dev_auth_secret" {
  length  = 48
  special = false
}

resource "azurerm_key_vault_secret" "dev_auth_secret" {
  name         = "dev-auth-secret"
  key_vault_id = azurerm_key_vault.main.id
  value        = random_password.dev_auth_secret.result
  depends_on   = [time_sleep.rbac]
}

resource "azurerm_key_vault_secret" "database_url" {
  name         = "database-url"
  key_vault_id = azurerm_key_vault.main.id
  value        = local.database_url
  content_type = "postgres connection string"
  depends_on   = [time_sleep.rbac]
}

# --- PostgreSQL --------------------------------------------------------------------------

# Letters and digits only, so it needs no escaping in the connection URL. Three character
# classes satisfy Azure's complexity rule.
resource "random_password" "db" {
  length      = 40
  special     = false
  min_upper   = 2
  min_lower   = 2
  min_numeric = 2
}

# Burstable B1ms (1 vCPU, 2 GiB) is the cheapest tier, plenty for a demo. 32 GB P4 is the
# smallest storage; no auto-grow, no high availability, no geo-redundant backup: each would
# multiply the cost. 7 days of point-in-time restore are included.
#
# Public access with the "Azure services" firewall rule below, TLS required: the simplest
# setup that keeps the bill at one small server. The step up is a VNet with private access
# (see README.md, "Hardening").
resource "azurerm_postgresql_flexible_server" "main" {
  name                          = "psql-yhteispeli-${random_string.postgres_suffix.result}"
  location                      = local.postgres_location
  resource_group_name           = local.rg
  version                       = "17"
  sku_name                      = "B_Standard_B1ms"
  storage_mb                    = 32768
  storage_tier                  = "P4"
  auto_grow_enabled             = false
  backup_retention_days         = 7
  geo_redundant_backup_enabled  = false
  public_network_access_enabled = true
  administrator_login           = "yhteispeli"
  administrator_password        = random_password.db.result

  authentication {
    password_auth_enabled         = true
    active_directory_auth_enabled = false
  }

  tags = local.tags

  lifecycle {
    # Azure picks an availability zone at creation; moving it later is a failover, not a fix.
    ignore_changes = [zone]
  }
}

# On by default on Flexible Server; set explicitly so a portal change shows up in plan.
resource "azurerm_postgresql_flexible_server_configuration" "require_tls" {
  name      = "require_secure_transport"
  server_id = azurerm_postgresql_flexible_server.main.id
  value     = "on"
}

# 0.0.0.0 to 0.0.0.0 is Azure's "allow access from Azure services": the Container Apps
# environment has no fixed outbound address without a VNet. Still needs the password and TLS.
resource "azurerm_postgresql_flexible_server_firewall_rule" "azure_services" {
  name             = "AllowAzureServices"
  server_id        = azurerm_postgresql_flexible_server.main.id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "0.0.0.0"
}

resource "azurerm_postgresql_flexible_server_database" "app" {
  name      = "yhteispeli"
  server_id = azurerm_postgresql_flexible_server.main.id
  charset   = "UTF8"
  collation = "en_US.utf8"
}

locals {
  # verify-full: TLS, and the server's certificate must chain to a public root and match the
  # host name. node-postgres treats "require" the same way today but warns that it will not.
  database_url = format(
    "postgres://%s:%s@%s:5432/%s?sslmode=verify-full",
    azurerm_postgresql_flexible_server.main.administrator_login,
    random_password.db.result,
    azurerm_postgresql_flexible_server.main.fqdn,
    azurerm_postgresql_flexible_server_database.app.name,
  )
}
