# Reporting with dbt

dbt turns the app's tables into report tables, in the same Postgres, in their own schemas:

| Layer | Schema | What it is |
| --- | --- | --- |
| Raw | `public` (Snowflake: `RAW`) | The app's own tables. dbt only reads them. |
| Staging | `analytics_staging` | Views: clear names, euros instead of cents, one per source table. |
| Marts | `analytics_marts` | Tables: `fct_planned_lines` (one row per store and product), `rpt_units_by_region`, `rpt_supplier_campaigns`. |

`dbt build` creates every model and then runs every test. The standard tests check unique keys, missing values, allowed values and links between tables. The tests in `tests/` check rules of this business:
- one row per store and product;
- only stores that said yes plan units;
- no negative money;
- rates between 0 and 1;
- the region report totals the same as the fact table.

## Run it locally

```
uv venv -p python3.13 analytics/.venv && uv pip install -p analytics/.venv -r analytics/requirements.txt
python3 analytics/run.py build          # any dbt command: run, test, docs generate
```

`run.py` reads `DATABASE_URL`, from the environment or `.env.development`, so dbt uses the same database as the API.

## On Azure

`azurerm_container_app_job.analytics` (`infra/apps.tf`) runs this image (`analytics/Dockerfile`) every night at 01:30 UTC, after the demo reset. It reads the database URL from Key Vault. A failed test fails the job, and the failure shows in Log Analytics.

The job stays off until `analytics_image_tag` is set. It also needs a Container Apps environment that is not in Express mode, because Azure for Students allows only Express mode and Express mode has no jobs.

## Snowflake: the full ELT pipeline

```
App (PostgreSQL)  --load.py-->  Azure Blob Storage  --COPY INTO-->  Snowflake RAW  --dbt-->  analytics_staging, analytics_marts
```

PostgreSQL stays the app's database: Snowflake is for reporting, not for the app's many small writes.
- **Extract:** `load.py` exports the six tables the reports need, as gzipped CSV files. It copies no users, emails or audit log.
- **Load:** Snowflake reads the files from Azure Blob Storage, through a stage. It loads each table into a copy, checks the row count, then swaps the copy in. A report never sees a half-loaded table, and a failed load leaves the previous data in place.
- **Transform:** the same dbt models and tests as on PostgreSQL. They're written in SQL that both databases accept.

### One-time setup

1. Create a Snowflake trial at signup.snowflake.com: choose Microsoft Azure and a European region.
2. Make a key pair for the pipeline's service user, outside the repo:
   ```
   mkdir -p ~/.snowflake && cd ~/.snowflake
   openssl genrsa 2048 | openssl pkcs8 -topk8 -nocrypt -out yhteispeli_key.p8
   openssl rsa -in yhteispeli_key.p8 -pubout | grep -v '^-----' | tr -d '\n'   # the public key, for step 3
   ```
3. In Snowsight, run `snowflake/setup.sql` with the public key pasted in. It creates:
   - an X-Small warehouse that suspends after 60 seconds and stops at 5 credits a month;
   - the database;
   - a loader role and a transformer role;
   - the service user.
4. Set these (for example in your shell profile; never commit them):
   ```
   export SNOWFLAKE_ACCOUNT=<orgname-accountname>   # Snowsight: account menu, "Connect a tool"
   export SNOWFLAKE_USER=YHTEISPELI_PIPELINE
   export SNOWFLAKE_PRIVATE_KEY_PATH=~/.snowflake/yhteispeli_key.p8
   ```

### Run it

```
analytics/.venv/bin/python analytics/load.py         # extract and load into RAW
python3 analytics/run.py build --target snowflake    # transform and test in Snowflake
```

Without `RAW_BLOB_SAS_URL`, `load.py` uploads the files to Snowflake's own internal stage. That's enough to try the pipeline.

To hand the files over through Azure Blob Storage instead:
1. Set `enable_snowflake_export = true` in Terraform and apply. This creates the storage account and the `raw` container, and deletes files after 7 days.
2. Make a container SAS, read and write, valid for the trial, and set it:
   ```
   export RAW_BLOB_SAS_URL="https://<account>.blob.core.windows.net/raw?$(az storage container generate-sas \
     --account-name <account> --name raw --permissions racwl --expiry <yyyy-mm-dd> --auth-mode key -o tsv)"
   ```

The same models would also run on Microsoft Fabric (the `dbt-fabric` adapter). Only `profiles.yml` changes.
