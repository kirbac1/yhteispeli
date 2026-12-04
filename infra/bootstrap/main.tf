# One-time setup, applied by a person (az login, subscription Owner) with local state.
# It creates what the deploy pipeline needs before it can run, and nothing the pipeline
# changes afterwards:
#
#   - a storage account for the main configuration's Terraform state (Entra ID auth only)
#   - the app's resource group, which bounds everything the pipeline may touch
#   - the container registry: images have to exist before the container apps that run them,
#     so the registry lives here rather than next to the apps (no `-target` applies needed)
#   - the pipeline's identity: a user-assigned managed identity that GitHub Actions signs in
#     as through Entra ID workload identity federation (OIDC), so there is no client secret
#     anywhere, and the smallest set of role assignments that lets it deploy
#   - the GitHub repository variables the deploy workflow reads
#
# See infra/README.md for the order of steps.

terraform {
  required_version = ">= 1.11"
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.15"
    }
    github = {
      source  = "integrations/github"
      version = "~> 6.13"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
  }
}

provider "azurerm" {
  features {}
  # The state account allows Entra ID auth only, so the provider must not use account keys.
  storage_use_azuread = true
  # Register what the app uses once, here, so the pipeline's identity (rights in one
  # resource group only) never has to.
  resource_provider_registrations = "core"
  resource_providers_to_register = [
    "Microsoft.App",
    "Microsoft.ContainerRegistry",
    "Microsoft.DBforPostgreSQL",
    "Microsoft.KeyVault",
    "Microsoft.ManagedIdentity",
    "Microsoft.OperationalInsights",
    "Microsoft.ServiceBus",
    "Microsoft.Storage",
  ]
}

# Uses the GITHUB_TOKEN environment variable (for example GITHUB_TOKEN=$(gh auth token)).
provider "github" {
  owner = split("/", var.github_repository)[0]
}

# The provider's automatic registration (above) left these unregistered on an Azure for
# Students subscription, so they are registered explicitly (and must not also be in the
# list above). Application Insights needs Microsoft.Insights, and its default
# smart-detection alert rules need Microsoft.AlertsManagement.
resource "azurerm_resource_provider_registration" "extra" {
  for_each = toset(["Microsoft.Insights", "Microsoft.AlertsManagement"])
  name     = each.value
}

variable "github_repository" {
  type        = string
  description = "The GitHub repository that deploys, as owner/name, exactly as GitHub spells it (the OIDC subject match is case-sensitive)."
  validation {
    condition     = can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$", var.github_repository))
    error_message = "Use owner/name, for example octocat/yhteispeli."
  }
}

variable "location" {
  type        = string
  description = "Azure region for everything. Sweden Central: an EU region with every service used here, at West Europe prices or lower."
  default     = "swedencentral"
}

data "azurerm_client_config" "current" {}
data "azurerm_subscription" "current" {}

# Storage account and registry names are global, so they get a short random suffix.
resource "random_string" "suffix" {
  length  = 5
  upper   = false
  special = false
}

locals {
  tags = { app = "yhteispeli", managed-by = "terraform", stack = "bootstrap" }
}

# --- Terraform state ---------------------------------------------------------------------

resource "azurerm_resource_group" "state" {
  name     = "rg-yhteispeli-tfstate"
  location = var.location
  tags     = local.tags
}

# Standard LRS: a few kilobytes of state cost cents a month. Versioning and soft delete
# let a damaged state file be recovered.
resource "azurerm_storage_account" "state" {
  name                            = "styhteispelitf${random_string.suffix.result}"
  resource_group_name             = azurerm_resource_group.state.name
  location                        = azurerm_resource_group.state.location
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  allow_nested_items_to_be_public = false
  shared_access_key_enabled       = false
  default_to_oauth_authentication = true

  blob_properties {
    versioning_enabled = true
    delete_retention_policy {
      days = 14
    }
    container_delete_retention_policy {
      days = 14
    }
  }

  tags = local.tags
}

resource "azurerm_storage_container" "state" {
  name                  = "tfstate"
  storage_account_id    = azurerm_storage_account.state.id
  container_access_type = "private"
}

# Whoever runs this can read and write the state too (terraform plan from a laptop).
resource "azurerm_role_assignment" "state_operator" {
  scope                = azurerm_storage_container.state.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = data.azurerm_client_config.current.object_id
}

# --- The app's resource group and registry -----------------------------------------------

resource "azurerm_resource_group" "app" {
  name     = "rg-yhteispeli"
  location = var.location
  tags     = local.tags
}

# Standard: the tier the free offer covers (one Standard registry with 100 GB for 12 months
# on new and Azure for Students accounts). After that, Basic (about 5 EUR a month) is
# enough for two images. Admin user off: the pipeline pushes with its Entra identity and
# the apps pull with a managed identity.
resource "azurerm_container_registry" "main" {
  name                = "cryhteispeli${random_string.suffix.result}"
  resource_group_name = azurerm_resource_group.app.name
  location            = azurerm_resource_group.app.location
  sku                 = "Standard"
  admin_enabled       = false
  tags                = local.tags
}

# --- The pipeline's identity -------------------------------------------------------------

# A user-assigned managed identity rather than an app registration: it needs only Azure
# RBAC (an Owner of the subscription can create it), while registering applications can be
# switched off for users in the directory, as it is in many university tenants. GitHub signs
# in as it the same way, by exchanging its OIDC token through a federated credential.
# It lives in the state resource group, so the pipeline (rights in the app's group only)
# cannot change its own identity.
resource "azurerm_user_assigned_identity" "deploy" {
  name                = "id-yhteispeli-github-deploy"
  resource_group_name = azurerm_resource_group.state.name
  location            = azurerm_resource_group.state.location
  tags                = local.tags
}

# GitHub's OIDC tokens name what is running in their subject. Only these two may sign in:
# workflows running for main (the deploy, including workflow_run and workflow_dispatch on
# main) and pull requests (terraform plan for infra changes). Pull requests from forks get
# no OIDC token at all.
#
# A repository names itself in the subject either by name ("repo:owner/name:…") or, with
# immutable subjects on (the default for new repositories), by name and numeric ID
# ("repo:owner@123/name@456:…"), which a deleted and recreated repository cannot match.
# Both forms are trusted, so switching that setting cannot lock the deploy out.
data "github_repository" "deploy" {
  full_name = var.github_repository
}

data "github_user" "owner" {
  username = split("/", var.github_repository)[0]
}

locals {
  github_immutable_repository = format(
    "%s@%s/%s@%s",
    data.github_user.owner.login,
    data.github_user.owner.id,
    data.github_repository.deploy.name,
    data.github_repository.deploy.repo_id,
  )
  github_subjects = {
    main                   = "repo:${var.github_repository}:ref:refs/heads/main"
    pull-request           = "repo:${var.github_repository}:pull_request"
    main-immutable         = "repo:${local.github_immutable_repository}:ref:refs/heads/main"
    pull-request-immutable = "repo:${local.github_immutable_repository}:pull_request"
  }
  deploy_principal_id = azurerm_user_assigned_identity.deploy.principal_id
}

resource "azurerm_federated_identity_credential" "github" {
  for_each                  = local.github_subjects
  name                      = "github-${each.key}"
  user_assigned_identity_id = azurerm_user_assigned_identity.deploy.id
  issuer                    = "https://token.actions.githubusercontent.com"
  audience                  = ["api://AzureADTokenExchange"]
  subject                   = each.value
}

# Manage resources in the app's resource group, and nothing outside it.
resource "azurerm_role_assignment" "deploy_contributor" {
  scope                = azurerm_resource_group.app.id
  role_definition_name = "Contributor"
  principal_id         = local.deploy_principal_id
  principal_type       = "ServicePrincipal"
}

# Push images. Contributor already can in the registry's default permission mode; this
# says so explicitly and keeps working if the registry moves to repository permissions.
resource "azurerm_role_assignment" "deploy_acr_push" {
  scope                = azurerm_container_registry.main.id
  role_definition_name = "AcrPush"
  principal_id         = local.deploy_principal_id
  principal_type       = "ServicePrincipal"
}

# Terraform assigns roles to the apps' managed identity (pull images, read secrets, send and
# receive Service Bus messages). Role Based Access Control Administrator can do that, and
# the condition limits it to exactly these roles, so the pipeline cannot make anyone Owner.
data "azurerm_role_definition" "assignable" {
  for_each = toset([
    "AcrPull",
    "Key Vault Secrets User",
    "Key Vault Secrets Officer",
    "Azure Service Bus Data Sender",
    "Azure Service Bus Data Receiver",
  ])
  name  = each.value
  scope = data.azurerm_subscription.current.id
}

locals {
  assignable_role_guids = join(", ", [for r in data.azurerm_role_definition.assignable : basename(r.id)])
}

resource "azurerm_role_assignment" "deploy_rbac_admin" {
  scope                = azurerm_resource_group.app.id
  role_definition_name = "Role Based Access Control Administrator"
  principal_id         = local.deploy_principal_id
  principal_type       = "ServicePrincipal"
  condition_version    = "2.0"
  condition            = <<-EOT
    (
     (
      !(ActionMatches{'Microsoft.Authorization/roleAssignments/write'})
     )
     OR
     (
      @Request[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {${local.assignable_role_guids}}
     )
    )
    AND
    (
     (
      !(ActionMatches{'Microsoft.Authorization/roleAssignments/delete'})
     )
     OR
     (
      @Resource[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {${local.assignable_role_guids}}
     )
    )
  EOT
}

# Read and write Key Vault secrets in the app's resource group: the pipeline (Terraform
# writes the database URL and sign-in secret) and whoever ran this bootstrap (plans and
# applies from a laptop). Granted here, once, so the right is in place before any vault
# exists and does not move between people and the pipeline depending on who runs Terraform.
resource "azurerm_role_assignment" "secrets_officer" {
  for_each = {
    pipeline = { id = local.deploy_principal_id, type = "ServicePrincipal" }
    operator = { id = data.azurerm_client_config.current.object_id, type = null }
  }
  scope                = azurerm_resource_group.app.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = each.value.id
  principal_type       = each.value.type
}

resource "azurerm_role_assignment" "deploy_state" {
  scope                = azurerm_storage_container.state.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = local.deploy_principal_id
  principal_type       = "ServicePrincipal"
}

# --- Outputs -----------------------------------------------------------------------------

locals {
  github_variables = {
    AZURE_CLIENT_ID         = azurerm_user_assigned_identity.deploy.client_id
    AZURE_TENANT_ID         = data.azurerm_client_config.current.tenant_id
    AZURE_SUBSCRIPTION_ID   = data.azurerm_client_config.current.subscription_id
    AZURE_RESOURCE_GROUP    = azurerm_resource_group.app.name
    ACR_NAME                = azurerm_container_registry.main.name
    TFSTATE_RESOURCE_GROUP  = azurerm_resource_group.state.name
    TFSTATE_STORAGE_ACCOUNT = azurerm_storage_account.state.name
  }
}

# The deploy workflow's settings, as repository variables. Not secrets: none of them grants
# access on its own (the federated credential is what lets this repository sign in).
resource "github_actions_variable" "deploy" {
  for_each      = local.github_variables
  repository    = split("/", var.github_repository)[1]
  variable_name = each.key
  value         = each.value
}

output "github_variables" {
  description = "Set as repository variables on the GitHub repository."
  value       = local.github_variables
}

output "backend_config" {
  description = "For running the main configuration from a laptop: save as infra/backend.hcl, then terraform init -backend-config=backend.hcl."
  value       = <<-EOT
    resource_group_name  = "${azurerm_resource_group.state.name}"
    storage_account_name = "${azurerm_storage_account.state.name}"
  EOT
}
