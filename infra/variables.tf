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
