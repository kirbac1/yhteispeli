output "web_url" {
  description = "The public address of the web app in Azure. Empty when deploy_web is false (web runs on VPS)."
  value       = var.deploy_web ? "https://${azurerm_container_app.web[0].ingress[0].fqdn}" : ""
}

output "api_url" {
  description = "Public HTTPS address of the API when external ingress is enabled (deploy_web = false or express_environment = true)."
  value       = !var.deploy_web || var.express_environment ? "https://${azurerm_container_app.api.ingress[0].fqdn}" : ""
}

output "resource_group_name" {
  value = local.rg
}

output "migrate_job_name" {
  description = "Empty when express_environment is true (Express environments do not support Jobs)."
  value       = var.express_environment ? "" : azurerm_container_app_job.migrate[0].name
}

output "demo_reset_job_name" {
  description = "Empty when public_demo is off or express_environment is true."
  value       = var.public_demo && !var.express_environment ? azurerm_container_app_job.demo_reset[0].name : ""
}

# What is deployed now. The pull-request plan reuses these, so it shows infrastructure
# changes only, not a new image.
output "api_image_tag" {
  value = var.api_image_tag
}

output "web_image_tag" {
  value = var.web_image_tag
}

output "postgres_server" {
  value = azurerm_postgresql_flexible_server.main.fqdn
}

output "key_vault_name" {
  value = azurerm_key_vault.main.name
}

output "servicebus_namespace" {
  description = "Empty when enable_service_bus is false."
  value       = var.enable_service_bus ? "${azurerm_servicebus_namespace.main[0].name}.servicebus.windows.net" : ""
}
