# Reporting with dbt

dbt turns the app's tables into report tables, in the same Postgres, in their own schemas:

| Layer | Schema | What it is |
| --- | --- | --- |
| Raw | `public` | The app's own tables. dbt only reads them. |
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

For a separate warehouse, the same models run on Microsoft Fabric (the `dbt-fabric` adapter) or on Snowflake on Azure; only `profiles.yml` changes.
