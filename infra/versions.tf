terraform {
  required_version = ">= 1.11"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.15"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
    time = {
      source  = "hashicorp/time"
      version = "~> 0.14"
    }
  }

  # State lives in the storage account that infra/bootstrap creates, read and written with
  # Entra ID (account keys are disabled). The account's names come from -backend-config:
  # the deploy workflow passes them from repository variables; locally use backend.hcl
  # (see README.md).
  backend "azurerm" {
    container_name   = "tfstate"
    key              = "yhteispeli.tfstate"
    use_azuread_auth = true
  }
}

provider "azurerm" {
  features {
    key_vault {
      # A destroyed vault stays soft-deleted for 7 days, at no cost. Purging it needs rights
      # outside the resource group, and the vault name has a random suffix, so a rebuild
      # never collides with the deleted one.
      purge_soft_delete_on_destroy = false
    }
  }
  # infra/bootstrap registered the resource providers; the pipeline's identity has rights in
  # one resource group only and could not.
  resource_provider_registrations = "none"
}
