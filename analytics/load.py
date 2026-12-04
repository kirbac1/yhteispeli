"""Extract and load: copy the app's tables from PostgreSQL into Snowflake's RAW schema.

    analytics/.venv/bin/python analytics/load.py              # export, upload, load
    analytics/.venv/bin/python analytics/load.py --export-only # just write the files, to check them

Then dbt transforms them there: python3 analytics/run.py build --target snowflake

1. Export: each table to a gzipped CSV file, with Postgres COPY (fast, no row-by-row Python).
2. Upload: to Azure Blob Storage when RAW_BLOB_SAS_URL is set (Snowflake reads the container
   as an external stage), otherwise to Snowflake's own internal stage with PUT.
3. Load: COPY INTO a fresh copy of each RAW table, then swap it in, so a report never
   sees a half-loaded table and a failed load leaves yesterday's data in place.

A full copy every run: simple, and at this size (under a million rows) it takes seconds.
Settings come from the environment, never from the repo: see analytics/README.md.
"""
import argparse
import gzip
import os
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from run import database_url

# What is copied, with Snowflake types. Only what the reports need: no users, emails or
# audit log, so no personal data leaves the app's database.
TABLES = {
    "organizations": {"id": "string", "kind": "string", "name": "string", "region": "string"},
    "products": {
        "id": "string", "supplier_id": "string", "gtin": "string", "name": "string",
        "category": "string", "list_price_cents": "integer",
    },
    "campaigns": {
        "id": "string", "supplier_id": "string", "title": "string", "starts_on": "date",
        "ends_on": "date", "reply_by": "date", "status": "string",
        "created_at": "timestamp_tz", "updated_at": "timestamp_tz",
    },
    "campaign_products": {
        "campaign_id": "string", "product_id": "string",
        "promo_price_cents": "integer", "support_cents_per_unit": "integer",
    },
    "participations": {
        "campaign_id": "string", "store_id": "string", "status": "string",
        "display": "string", "version": "integer", "responded_at": "timestamp_tz",
    },
    "participation_lines": {
        "campaign_id": "string", "store_id": "string", "product_id": "string",
        "planned_units": "integer",
    },
}


def export(folder):
    """Write each table to <folder>/<table>.csv.gz and return {table: row count}."""
    import psycopg2

    counts = {}
    with psycopg2.connect(database_url()) as conn, conn.cursor() as cur:
        for table, columns in TABLES.items():
            # Timestamps as ISO 8601 in UTC, which Snowflake reads without a format hint.
            cols = ", ".join(
                f"""to_char({c} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as {c}"""
                if t == "timestamp_tz" else c
                for c, t in columns.items()
            )
            path = Path(folder) / f"{table}.csv.gz"
            with gzip.open(path, "wb") as out:
                cur.copy_expert(f"copy (select {cols} from public.{table}) to stdout with (format csv)", out)
            cur.execute(f"select count(*) from public.{table}")
            counts[table] = cur.fetchone()[0]
            print(f"exported {table}: {counts[table]:,} rows, {path.stat().st_size / 1e6:.1f} MB")
    return counts


def snowflake_connection():
    import snowflake.connector

    missing = [v for v in ("SNOWFLAKE_ACCOUNT", "SNOWFLAKE_USER", "SNOWFLAKE_PRIVATE_KEY_PATH") if not os.environ.get(v)]
    if missing:
        sys.exit(f"Set {', '.join(missing)} (see analytics/README.md, 'Snowflake').")
    # Key-pair sign-in: Snowflake refuses passwords for service users without MFA.
    return snowflake.connector.connect(
        account=os.environ["SNOWFLAKE_ACCOUNT"],
        user=os.environ["SNOWFLAKE_USER"],
        private_key_file=os.path.expanduser(os.environ["SNOWFLAKE_PRIVATE_KEY_PATH"]),
        role=os.environ.get("SNOWFLAKE_ROLE", "YHTEISPELI_LOADER"),
        warehouse=os.environ.get("SNOWFLAKE_WAREHOUSE", "YHTEISPELI_WH"),
        database=os.environ.get("SNOWFLAKE_DATABASE", "YHTEISPELI"),
        schema="RAW",
    )


def upload(folder, run_id, sf):
    """Put the files where Snowflake can read them; return the stage path for this run."""
    sas_url = os.environ.get("RAW_BLOB_SAS_URL")
    if sas_url:
        # Azure Blob Storage: one container SAS URL both uploads the files and lets Snowflake read them.
        from azure.storage.blob import ContainerClient

        container = ContainerClient.from_container_url(sas_url)
        for path in sorted(Path(folder).glob("*.csv.gz")):
            with open(path, "rb") as data:
                container.upload_blob(f"{run_id}/{path.name}", data, overwrite=True)
        url = urlparse(sas_url)
        sf.cursor().execute(
            f"create or replace stage raw_stage url = 'azure://{url.netloc}{url.path}' "
            "credentials = (azure_sas_token = %s)",
            (url.query,),
        )
        print(f"uploaded to Azure Blob Storage: {url.netloc}{url.path}/{run_id}/")
    else:
        sf.cursor().execute("create stage if not exists raw_stage")
        for path in sorted(Path(folder).glob("*.csv.gz")):
            # Already gzipped by export, so PUT sends them as they are.
            sf.cursor().execute(f"put 'file://{path}' @raw_stage/{run_id}/ auto_compress = false overwrite = true")
        print(f"uploaded to the Snowflake internal stage: @raw_stage/{run_id}/")
    return f"@raw_stage/{run_id}/"


def load(stage_path, counts, sf):
    cur = sf.cursor()
    cur.execute(
        "create or replace file format raw_csv type = csv compression = gzip "
        "field_optionally_enclosed_by = '\"' empty_field_as_null = true"
    )
    for table, columns in TABLES.items():
        ddl = ", ".join(f"{c} {t}" for c, t in columns.items())
        cur.execute(f"create table if not exists {table} ({ddl})")
        cur.execute(f"create or replace table {table}_load ({ddl})")
        cur.execute(
            f"copy into {table}_load from {stage_path}{table}.csv.gz "
            "file_format = (format_name = raw_csv) on_error = abort_statement"
        )
        loaded = sum(row[3] for row in cur.fetchall())  # rows_loaded per file
        if loaded != counts[table]:
            sys.exit(f"{table}: exported {counts[table]:,} rows but Snowflake loaded {loaded:,}. RAW.{table} is unchanged.")
        cur.execute(f"alter table {table}_load swap with {table}")
        cur.execute(f"drop table {table}_load")
        print(f"loaded RAW.{table}: {loaded:,} rows")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--export-only", action="store_true", help="write the files and stop")
    args = parser.parse_args()

    run_id = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    with tempfile.TemporaryDirectory() as folder:
        counts = export(folder)
        if args.export_only:
            return
        sf = snowflake_connection()
        try:
            load(upload(folder, run_id, sf), counts, sf)
        finally:
            sf.close()


if __name__ == "__main__":
    main()
