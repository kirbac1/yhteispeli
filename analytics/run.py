"""Run dbt: python3 analytics/run.py build  (or: build --target snowflake)

Reads DATABASE_URL from the environment, or from .env.development at the repo root for
local runs, and hands its parts to dbt (profiles.yml). Any arguments go to dbt as they are.
"""
import os
import sys
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

HERE = Path(__file__).resolve().parent


def database_url():
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    env_file = HERE.parent / ".env.development"
    if env_file.exists():
        for line in env_file.read_text().splitlines():
            if line.startswith("DATABASE_URL="):
                return line.split("=", 1)[1].strip()
    sys.exit("DATABASE_URL is not set and .env.development has none. Set it to the Postgres URL the API uses.")


def main():
    args = sys.argv[1:] or ["build"]
    # The snowflake target reads SNOWFLAKE_* itself (profiles.yml) and needs no DATABASE_URL.
    if "snowflake" not in args:
        use_database_url()
    dbt = HERE / ".venv" / "bin" / "dbt"
    exe = str(dbt) if dbt.exists() else "dbt"
    try:
        os.execvp(exe, [exe, *args, "--project-dir", str(HERE), "--profiles-dir", str(HERE)])
    except FileNotFoundError:
        sys.exit("dbt is not installed. Run: uv venv analytics/.venv && uv pip install -p analytics/.venv -r analytics/requirements.txt")


def use_database_url():
    url = urlparse(database_url())
    if url.scheme not in ("postgres", "postgresql") or not url.hostname:
        sys.exit("DATABASE_URL must look like postgres://user:password@host:port/database")
    local = url.hostname in ("localhost", "127.0.0.1", "db")
    sslmode = parse_qs(url.query).get("sslmode", ["disable" if local else "require"])[0]
    os.environ.update(
        DBT_HOST=url.hostname,
        DBT_PORT=str(url.port or 5432),
        DBT_USER=unquote(url.username or ""),
        DBT_PASSWORD=unquote(url.password or ""),
        DBT_DBNAME=url.path.lstrip("/") or "postgres",
        DBT_SSLMODE=sslmode,
    )


if __name__ == "__main__":
    main()
