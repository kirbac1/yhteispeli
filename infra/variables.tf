variable "resource_group_name" {
  type        = string
  description = "The app's resource group, created by infra/bootstrap. Everything here goes in it, in its region."
  default     = "rg-yhteispeli"
}

variable "acr_name" {
  type        = string
  description = "The container registry infra/bootstrap created (its ACR_NAME output)."
}

variable "api_image_tag" {
  type        = string
  description = "Tag of yhteispeli-api in the registry: the commit SHA the deploy workflow built."
}

variable "web_image_tag" {
  type        = string
  description = "Tag of yhteispeli-web in the registry: the commit SHA the deploy workflow built."
}

variable "public_demo" {
  type        = bool
  description = <<-EOT
    Run as a public demo with made-up data: the API's dev sign-in (pick any seeded person)
    is switched on in production, and a nightly job resets the data. Until Entra ID sign-in
    exists the API has no other sign-in, so it refuses to start when this is false.
  EOT
  default     = false
}

variable "demo_reset_cron" {
  type        = string
  description = "When the public demo's data is reset, as cron. Container Apps evaluates job schedules in UTC: 01:00 UTC is 03:00 in Helsinki in winter (04:00 in summer)."
  default     = "0 1 * * *"
}

variable "min_replicas" {
  type        = number
  description = <<-EOT
    Replicas each app keeps running when idle. 0 scales to zero: almost free, but the first
    request after a quiet spell waits a few seconds for a cold start. 1 keeps one replica
    warm (roughly 5-10 EUR a month per app at 0.25 vCPU / 0.5 GiB).
  EOT
  default     = 0
  validation {
    condition     = contains([0, 1], var.min_replicas)
    error_message = "Use 0 (scale to zero) or 1 (always warm)."
  }
}

variable "enable_service_bus" {
  type        = bool
  description = <<-EOT
    Provision Azure Service Bus (Standard, topic + ordering subscription) for the outbox
    worker. Standard tier is about 9-10 EUR a month. Set false to run the worker against its
    in-process local broker in a low-cost demo.
  EOT
  default     = true
}

variable "deploy_web" {
  type        = bool
  description = <<-EOT
    Deploy the Next.js web app inside Azure Container Apps. When true, the API stays on
    internal ingress only. When false (for hosting the web UI on your own VPS; see
    infra/vps/README.md), the web Container App is omitted and the API gets external HTTPS
    ingress (TLS enforced) so the VPS proxy and iOS app can reach it.
  EOT
  default     = true
}

variable "entra_tenant_id" {
  type        = string
  description = "Microsoft Entra ID tenant ID for production JWT verification. Leave empty while public_demo is true."
  default     = ""
}

variable "entra_client_id" {
  type        = string
  description = "Microsoft Entra ID application (client) ID for API audience verification. Leave empty while public_demo is true."
  default     = ""
}

variable "postgres_location" {
  type        = string
  description = <<-EOT
    Region for the PostgreSQL server when it cannot be in the resource group's region. Azure
    sometimes has no capacity for the free B1ms size in a region ("RegionalAllocationFailed");
    a nearby region adds a few milliseconds per query. Null keeps it with everything else.
  EOT
  default     = null
}

variable "container_apps_location" {
  type        = string
  description = <<-EOT
    Region for the Container Apps environment and jobs when the resource group's region
    lacks quota for Standard Workload Profiles environments. Null keeps it in the resource
    group's region.
  EOT
  default     = null
}

variable "express_environment" {
  type        = bool
  description = <<-EOT
    Set true when Azure creates the Container Apps environment in Express mode (for example
    on Azure for Students subscriptions, where Standard Workload Profiles quota is zero).
    Express mode does not support Container Apps Jobs or Key Vault secret references, so
    secrets are passed as encrypted Container App secrets and migrations/seeding run directly.
  EOT
  default     = false
}

variable "analytics_image_tag" {
  type        = string
  description = "Tag of yhteispeli-analytics (dbt) in the registry. Empty leaves the nightly reporting job out."
  default     = ""
}

variable "analytics_cron" {
  type        = string
  description = "When dbt rebuilds the reporting tables, as cron in UTC: after the demo reset at 01:00."
  default     = "30 1 * * *"
}

variable "enable_snowflake_export" {
  type        = bool
  description = "Create the storage account where analytics/load.py puts the app's tables for Snowflake to load."
  default     = false
}

variable "alert_email" {
  type        = string
  description = <<-EOT
    Where the alerts in alerts.tf send their email. Empty (the default) creates no alerts at
    all: each log alert rule costs about 1.5 EUR a month and the availability test a little
    per run, so they are opt-in. See docs/adr/0008-scale-and-observability.md.
  EOT
  default     = ""
  validation {
    condition     = var.alert_email == "" || can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alert_email))
    error_message = "alert_email must be an email address, or empty for no alerts."
  }
}
