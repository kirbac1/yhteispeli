# Where the reporting pipeline hands data to Snowflake: analytics/load.py writes each run's
# files to the "raw" container, and Snowflake reads them through an external stage
# (COPY INTO). Off unless enable_snowflake_export is true.

resource "azurerm_storage_account" "analytics" {
  count = var.enable_snowflake_export ? 1 : 0

  name                            = "styhteispeli${local.suffix}"
  resource_group_name             = local.rg
  location                        = local.location
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  allow_nested_items_to_be_public = false
  # Snowflake reads with a container SAS, which needs the account's shared key.
  shared_access_key_enabled = true
  tags                      = local.tags
}

resource "azurerm_storage_container" "raw" {
  count = var.enable_snowflake_export ? 1 : 0

  name                  = "raw"
  storage_account_id    = azurerm_storage_account.analytics[0].id
  container_access_type = "private"
}

# The files are only a hand-over: once Snowflake has loaded them they are not needed, so
# a week later they are deleted and storage stays at a few megabytes.
resource "azurerm_storage_management_policy" "analytics" {
  count = var.enable_snowflake_export ? 1 : 0

  storage_account_id = azurerm_storage_account.analytics[0].id

  rule {
    name    = "delete-old-exports"
    enabled = true
    filters {
      blob_types   = ["blockBlob"]
      prefix_match = ["raw/"]
    }
    actions {
      base_blob {
        delete_after_days_since_creation_greater_than = 7
      }
    }
  }
}

output "analytics_storage_account" {
  value = var.enable_snowflake_export ? azurerm_storage_account.analytics[0].name : ""
}
