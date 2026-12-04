# The API, the web app and the jobs that share the API's image.
#
# Sizes: 0.25 vCPU / 0.5 GiB is the smallest Container Apps allows, and both apps scale to
# zero by default (var.min_replicas). At demo traffic this stays inside the monthly free
# grant (180,000 vCPU-seconds, 360,000 GiB-seconds, 2 million requests per subscription).

locals {
  api_name   = "ca-yhteispeli-api"
  web_name   = "ca-yhteispeli-web"
  api_image  = "${data.azurerm_container_registry.main.login_server}/yhteispeli-api:${var.api_image_tag}"
  web_image  = "${data.azurerm_container_registry.main.login_server}/yhteispeli-web:${var.web_image_tag}"
  demo_flag  = var.public_demo ? "1" : "0"
  identity   = azurerm_user_assigned_identity.apps.id
  acr_server = data.azurerm_container_registry.main.login_server
}

# --- API (internal when deploy_web = true, external HTTPS when web runs on VPS) ----------

resource "azurerm_container_app" "api" {
  name                         = local.api_name
  resource_group_name          = local.rg
  container_app_environment_id = azurerm_container_app_environment.main.id
  workload_profile_name        = "Consumption"
  revision_mode                = "Single"

  identity {
    type         = "UserAssigned"
    identity_ids = [local.identity]
  }

  registry {
    server   = local.acr_server
    identity = local.identity
  }

  # Key Vault references in Standard environments; encrypted inline Container App secrets
  # when Azure caps the subscription to Express mode (ExpressKeyVaultSecretsNotSupported).
  secret {
    name                = "database-url"
    key_vault_secret_id = var.express_environment ? null : azurerm_key_vault_secret.database_url.versionless_id
    identity            = var.express_environment ? null : local.identity
    value               = var.express_environment ? local.database_url : null
  }
  secret {
    name                = "dev-auth-secret"
    key_vault_secret_id = var.express_environment ? null : azurerm_key_vault_secret.dev_auth_secret.versionless_id
    identity            = var.express_environment ? null : local.identity
    value               = var.express_environment ? random_password.dev_auth_secret.result : null
  }
  secret {
    name  = "appinsights-connection-string"
    value = azurerm_application_insights.main.connection_string
  }

  ingress {
    external_enabled           = !var.deploy_web || var.express_environment
    target_port                = 4000
    transport                  = var.deploy_web && !var.express_environment ? "http" : "auto"
    allow_insecure_connections = var.deploy_web && !var.express_environment

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = var.min_replicas
    max_replicas = 2

    http_scale_rule {
      name                = "http"
      concurrent_requests = "50"
    }

    container {
      name   = "api"
      image  = local.api_image
      cpu    = 0.25
      memory = "0.5Gi"

      # NODE_ENV=production, HOST=0.0.0.0 and PORT=4000 come from the image.
      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }
      env {
        name  = "DEV_AUTH"
        value = local.demo_flag
      }
      env {
        name  = "PUBLIC_DEMO"
        value = local.demo_flag
      }
      env {
        name        = "DEV_AUTH_SECRET"
        secret_name = "dev-auth-secret"
      }
      env {
        name        = "APPLICATIONINSIGHTS_CONNECTION_STRING"
        secret_name = "appinsights-connection-string"
      }
      env {
        name  = "OTEL_SERVICE_NAME"
        value = "yhteispeli-api"
      }
      dynamic "env" {
        for_each = var.entra_tenant_id != "" && var.entra_client_id != "" ? [1] : []
        content {
          name  = "ENTRA_TENANT_ID"
          value = var.entra_tenant_id
        }
      }
      dynamic "env" {
        for_each = var.entra_tenant_id != "" && var.entra_client_id != "" ? [1] : []
        content {
          name  = "ENTRA_CLIENT_ID"
          value = var.entra_client_id
        }
      }

      # Started and alive: the port is open. Ready: /health, which also checks the database,
      # so a replica that cannot reach Postgres gets no traffic but is not restarted in a loop.
      startup_probe {
        transport               = "TCP"
        port                    = 4000
        interval_seconds        = 2
        failure_count_threshold = 30
      }
      liveness_probe {
        transport = "TCP"
        port      = 4000
      }
      readiness_probe {
        transport = "HTTP"
        port      = 4000
        path      = "/health"
      }
    }
  }

  tags       = local.tags
  depends_on = [time_sleep.rbac]
}

# --- Web (external ingress; omitted when deploy_web = false and web runs on VPS) ---------

resource "azurerm_container_app" "web" {
  count = var.deploy_web ? 1 : 0

  name                         = local.web_name
  resource_group_name          = local.rg
  container_app_environment_id = azurerm_container_app_environment.main.id
  workload_profile_name        = "Consumption"
  revision_mode                = "Single"

  identity {
    type         = "UserAssigned"
    identity_ids = [local.identity]
  }

  registry {
    server   = local.acr_server
    identity = local.identity
  }

  secret {
    name  = "appinsights-connection-string"
    value = azurerm_application_insights.main.connection_string
  }

  ingress {
    external_enabled           = true
    target_port                = 3000
    transport                  = "auto"
    allow_insecure_connections = false

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }

  template {
    min_replicas = var.min_replicas
    max_replicas = 2

    http_scale_rule {
      name                = "http"
      concurrent_requests = "50"
    }

    container {
      name   = "web"
      image  = local.web_image
      cpu    = 0.25
      memory = "0.5Gi"

      # Read per request by the /api route handler. In Standard mode the short app name
      # resolves over internal HTTP; in Express mode (HTTPS-only ingress) use the internal FQDN.
      env {
        name  = "API_URL"
        value = var.express_environment ? "https://${azurerm_container_app.api.ingress[0].fqdn}" : "http://${azurerm_container_app.api.name}"
      }
      env {
        name        = "APPLICATIONINSIGHTS_CONNECTION_STRING"
        secret_name = "appinsights-connection-string"
      }
      env {
        name  = "OTEL_SERVICE_NAME"
        value = "yhteispeli-web"
      }

      startup_probe {
        transport               = "TCP"
        port                    = 3000
        interval_seconds        = 2
        failure_count_threshold = 30
      }
      liveness_probe {
        transport = "TCP"
        port      = 3000
      }
      readiness_probe {
        transport = "TCP"
        port      = 3000
      }
    }
  }

  tags       = local.tags
  depends_on = [time_sleep.rbac]
}

# --- Worker (outbox relay + ordering consumer) -------------------------------------------

# Shares the API image and database (docs/adr/0001-modular-monolith.md). No HTTP ingress:
# polls outbox_events with FOR UPDATE SKIP LOCKED, publishes to Azure Service Bus using the
# user-assigned managed identity, and runs the idempotent ordering consumer.
resource "azurerm_container_app" "worker" {
  name                         = "ca-yhteispeli-worker"
  resource_group_name          = local.rg
  container_app_environment_id = azurerm_container_app_environment.main.id
  workload_profile_name        = "Consumption"
  revision_mode                = "Single"

  identity {
    type         = "UserAssigned"
    identity_ids = [local.identity]
  }

  registry {
    server   = local.acr_server
    identity = local.identity
  }

  secret {
    name                = "database-url"
    key_vault_secret_id = var.express_environment ? null : azurerm_key_vault_secret.database_url.versionless_id
    identity            = var.express_environment ? null : local.identity
    value               = var.express_environment ? local.database_url : null
  }
  secret {
    name  = "appinsights-connection-string"
    value = azurerm_application_insights.main.connection_string
  }

  template {
    min_replicas = 1
    max_replicas = 2

    container {
      name    = "worker"
      image   = local.api_image
      cpu     = 0.25
      memory  = "0.5Gi"
      command = ["node", "--import", "tsx", "src/worker.ts"]

      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }
      env {
        name  = "AZURE_CLIENT_ID"
        value = azurerm_user_assigned_identity.apps.client_id
      }
      dynamic "env" {
        for_each = var.enable_service_bus ? [1] : []
        content {
          name  = "SERVICE_BUS_NAMESPACE"
          value = "${azurerm_servicebus_namespace.main[0].name}.servicebus.windows.net"
        }
      }
      env {
        name  = "SERVICE_BUS_TOPIC"
        value = "campaign-events"
      }
      env {
        name  = "SERVICE_BUS_SUBSCRIPTION"
        value = "ordering"
      }
      env {
        name        = "APPLICATIONINSIGHTS_CONNECTION_STRING"
        secret_name = "appinsights-connection-string"
      }
      env {
        name  = "OTEL_SERVICE_NAME"
        value = "yhteispeli-worker"
      }
    }
  }

  tags       = local.tags
  depends_on = [time_sleep.rbac]
}

# --- Jobs --------------------------------------------------------------------------------

# Applies migrations/*.sql. Manual trigger: the deploy workflow starts it after each apply
# and waits for it. Migrations are idempotent (each file once, in a transaction), so a
# rerun is harmless. Billed only while it runs, for seconds.
resource "azurerm_container_app_job" "migrate" {
  count = var.express_environment ? 0 : 1

  name                         = "caj-yhteispeli-migrate"
  location                     = local.container_apps_location
  resource_group_name          = local.rg
  container_app_environment_id = azurerm_container_app_environment.main.id
  workload_profile_name        = "Consumption"
  replica_timeout_in_seconds   = 600
  replica_retry_limit          = 1

  manual_trigger_config {
    parallelism              = 1
    replica_completion_count = 1
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [local.identity]
  }

  registry {
    server   = local.acr_server
    identity = local.identity
  }

  secret {
    name                = "database-url"
    key_vault_secret_id = azurerm_key_vault_secret.database_url.versionless_id
    identity            = local.identity
  }

  template {
    container {
      name    = "migrate"
      image   = local.api_image
      cpu     = 0.25
      memory  = "0.5Gi"
      command = ["node", "--import", "tsx", "src/migrate.ts"]

      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }
    }
  }

  tags       = local.tags
  depends_on = [time_sleep.rbac]
}

# Public demo only: replaces all data with the made-up demo data every night, so whatever
# visitors did is gone by morning and the demo campaigns' dates stay current. The deploy
# workflow can also start it on demand (reset_demo_data), which the first deploy needs.
resource "azurerm_container_app_job" "demo_reset" {
  count = var.public_demo && !var.express_environment ? 1 : 0

  name                         = "caj-yhteispeli-demo-reset"
  location                     = local.container_apps_location
  resource_group_name          = local.rg
  container_app_environment_id = azurerm_container_app_environment.main.id
  workload_profile_name        = "Consumption"
  replica_timeout_in_seconds   = 600
  replica_retry_limit          = 1

  schedule_trigger_config {
    cron_expression          = var.demo_reset_cron
    parallelism              = 1
    replica_completion_count = 1
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [local.identity]
  }

  registry {
    server   = local.acr_server
    identity = local.identity
  }

  secret {
    name                = "database-url"
    key_vault_secret_id = azurerm_key_vault_secret.database_url.versionless_id
    identity            = local.identity
  }

  template {
    container {
      name    = "seed"
      image   = local.api_image
      cpu     = 0.25
      memory  = "0.5Gi"
      command = ["node", "--import", "tsx", "src/seed.ts"]

      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }
    }
  }

  tags       = local.tags
  depends_on = [time_sleep.rbac]
}

# Nightly reporting: dbt rebuilds the analytics_* schemas from the app's tables and tests
# them ("dbt build"). A failed data test fails the job, which shows in Log Analytics.
# Off until an analytics image is pushed and its tag set; needs a non-Express environment.
resource "azurerm_container_app_job" "analytics" {
  count = var.analytics_image_tag != "" && !var.express_environment ? 1 : 0

  name                         = "caj-yhteispeli-analytics"
  location                     = local.container_apps_location
  resource_group_name          = local.rg
  container_app_environment_id = azurerm_container_app_environment.main.id
  workload_profile_name        = "Consumption"
  replica_timeout_in_seconds   = 1800
  replica_retry_limit          = 1

  schedule_trigger_config {
    cron_expression          = var.analytics_cron
    parallelism              = 1
    replica_completion_count = 1
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [local.identity]
  }

  registry {
    server   = local.acr_server
    identity = local.identity
  }

  secret {
    name                = "database-url"
    key_vault_secret_id = azurerm_key_vault_secret.database_url.versionless_id
    identity            = local.identity
  }

  template {
    container {
      name   = "dbt"
      image  = "${local.acr_server}/yhteispeli-analytics:${var.analytics_image_tag}"
      cpu    = 0.5
      memory = "1Gi"

      env {
        name        = "DATABASE_URL"
        secret_name = "database-url"
      }
    }
  }

  tags       = local.tags
  depends_on = [time_sleep.rbac]
}
