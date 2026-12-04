# Alerts for the SLOs in docs/adr/0008-scale-and-observability.md. Off unless
# var.alert_email is set. Each one says what broke in its description, so the email alone
# tells the person on call where to look.
#
# The API's requests reach Application Insights through OpenTelemetry (src/telemetry.ts) and
# land in the workspace's AppRequests table, with AppRoleName = the OTEL service name.

locals {
  alerts     = var.alert_email != ""
  api_role   = "yhteispeli-api"
  public_url = var.deploy_web ? "https://${azurerm_container_app.web[0].ingress[0].fqdn}/api/system" : "https://${azurerm_container_app.api.ingress[0].fqdn}/system"
}

resource "azurerm_monitor_action_group" "oncall" {
  count               = local.alerts ? 1 : 0
  name                = "ag-yhteispeli-oncall"
  resource_group_name = local.rg
  short_name          = "yhteispeli"

  email_receiver {
    name                    = "on-call"
    email_address           = var.alert_email
    use_common_alert_schema = true
  }

  tags = local.tags
}

# SLO: 99.9 % of API requests succeed. Pages when more than 1 % fail over 5 minutes (with at
# least 20 requests, so a single failure at night does not wake anyone).
resource "azurerm_monitor_scheduled_query_rules_alert_v2" "api_errors" {
  count                = local.alerts ? 1 : 0
  name                 = "alert-yhteispeli-api-5xx"
  resource_group_name  = local.rg
  location             = local.location
  scopes               = [azurerm_log_analytics_workspace.main.id]
  description          = "More than 1 % of API requests failed with 5xx in 5 minutes. Open Application Insights > Failures, or search the trace id from a failed response's x-trace-id header."
  severity             = 1
  evaluation_frequency = "PT5M"
  window_duration      = "PT5M"

  criteria {
    query                   = <<-KQL
      AppRequests
      | where AppRoleName == "${local.api_role}"
      | summarize total = count(), failed = countif(toint(ResultCode) >= 500 and toint(ResultCode) != 503)
      | where total >= 20
      | extend failedPercent = 100.0 * failed / total
    KQL
    time_aggregation_method = "Maximum"
    metric_measure_column   = "failedPercent"
    operator                = "GreaterThan"
    threshold               = 1
  }

  action {
    action_groups = [azurerm_monitor_action_group.oncall[0].id]
  }
  tags = local.tags
}

# SLO: p95 under 300 ms for writes and lists. Warns when p95 stays above it for 15 minutes.
resource "azurerm_monitor_scheduled_query_rules_alert_v2" "api_latency" {
  count                = local.alerts ? 1 : 0
  name                 = "alert-yhteispeli-api-p95"
  resource_group_name  = local.rg
  location             = local.location
  scopes               = [azurerm_log_analytics_workspace.main.id]
  description          = "API p95 latency above 300 ms for 15 minutes. Check Application Insights > Performance for the slowest operation and its Postgres dependency spans."
  severity             = 2
  evaluation_frequency = "PT5M"
  window_duration      = "PT15M"

  criteria {
    query                   = <<-KQL
      AppRequests
      | where AppRoleName == "${local.api_role}" and Name !has "/health"
      | summarize requests = count(), p95 = percentile(DurationMs, 95)
      | where requests >= 50
    KQL
    time_aggregation_method = "Maximum"
    metric_measure_column   = "p95"
    operator                = "GreaterThan"
    threshold               = 300
  }

  action {
    action_groups = [azurerm_monitor_action_group.oncall[0].id]
  }
  tags = local.tags
}

# Lock waits past db.ts's 3 s lock_timeout come back as 503 "busy". A few at a deadline are
# expected (the client retries); a steady stream means a long transaction is holding locks.
resource "azurerm_monitor_scheduled_query_rules_alert_v2" "api_busy" {
  count                = local.alerts ? 1 : 0
  name                 = "alert-yhteispeli-api-busy"
  resource_group_name  = local.rg
  location             = local.location
  scopes               = [azurerm_log_analytics_workspace.main.id]
  description          = "More than 20 requests answered 503 busy (lock or statement timeout) in 5 minutes. Look for a long-running transaction in pg_stat_activity."
  severity             = 2
  evaluation_frequency = "PT5M"
  window_duration      = "PT5M"

  criteria {
    query                   = <<-KQL
      AppRequests
      | where AppRoleName == "${local.api_role}" and ResultCode == "503" and Name !has "/health" and Name !has "/system"
      | summarize busy = count()
    KQL
    time_aggregation_method = "Maximum"
    metric_measure_column   = "busy"
    operator                = "GreaterThan"
    threshold               = 20
  }

  action {
    action_groups = [azurerm_monitor_action_group.oncall[0].id]
  }
  tags = local.tags
}

# One check covers the database, the outbox and the dead letters: GET /system says "ok" only
# when the database answers, no confirm has waited more than 60 s on the outbox, and nothing
# sits in the dead letters. Probed from three regions every 5 minutes.
resource "azurerm_application_insights_standard_web_test" "system" {
  count                   = local.alerts ? 1 : 0
  name                    = "webtest-yhteispeli-system"
  resource_group_name     = local.rg
  location                = local.location
  application_insights_id = azurerm_application_insights.main.id
  geo_locations           = ["emea-se-sto-edge", "emea-nl-ams-azr", "emea-gb-db3-azr"]
  frequency               = 300
  timeout                 = 30
  enabled                 = true
  retry_enabled           = true

  request {
    url = local.public_url
  }

  validation_rules {
    expected_status_code = 200
    content {
      content_match = "\"status\":\"ok\""
    }
  }

  tags = local.tags
}

resource "azurerm_monitor_metric_alert" "system" {
  count               = local.alerts ? 1 : 0
  name                = "alert-yhteispeli-system"
  resource_group_name = local.rg
  scopes              = [azurerm_application_insights_standard_web_test.system[0].id, azurerm_application_insights.main.id]
  description         = "GET /system is not ok from 2 of 3 regions: the database is down, the outbox is more than 60 s behind, or messages wait in the dead letters. Its reasons field says which."
  severity            = 1
  frequency           = "PT1M"
  window_size         = "PT5M"

  application_insights_web_test_location_availability_criteria {
    web_test_id           = azurerm_application_insights_standard_web_test.system[0].id
    component_id          = azurerm_application_insights.main.id
    failed_location_count = 2
  }

  action {
    action_group_id = azurerm_monitor_action_group.oncall[0].id
  }
  tags = local.tags
}

# A replica that keeps restarting is failing its liveness probe or crashing on start.
resource "azurerm_monitor_metric_alert" "api_restarts" {
  count               = local.alerts ? 1 : 0
  name                = "alert-yhteispeli-api-restarts"
  resource_group_name = local.rg
  scopes              = [azurerm_container_app.api.id]
  description         = "The API restarted more than 3 times in 15 minutes. Check the Container App's system logs and the latest revision."
  severity            = 1
  frequency           = "PT5M"
  window_size         = "PT15M"

  criteria {
    metric_namespace = "Microsoft.App/containerApps"
    metric_name      = "RestartCount"
    aggregation      = "Total"
    operator         = "GreaterThan"
    threshold        = 3
  }

  action {
    action_group_id = azurerm_monitor_action_group.oncall[0].id
  }
  tags = local.tags
}

# Catches a crash-looping outbox/Service Bus worker before the 60 s outbox lag check trips.
resource "azurerm_monitor_metric_alert" "worker_restarts" {
  count               = local.alerts ? 1 : 0
  name                = "alert-yhteispeli-worker-restarts"
  resource_group_name = local.rg
  scopes              = [azurerm_container_app.worker.id]
  description         = "The outbox/Service Bus worker restarted more than 3 times in 15 minutes. Check ca-yhteispeli-worker logs and Service Bus RBAC/connectivity."
  severity            = 1
  frequency           = "PT5M"
  window_size         = "PT15M"

  criteria {
    metric_namespace = "Microsoft.App/containerApps"
    metric_name      = "RestartCount"
    aggregation      = "Total"
    operator         = "GreaterThan"
    threshold        = 3
  }

  action {
    action_group_id = azurerm_monitor_action_group.oncall[0].id
  }
  tags = local.tags
}
