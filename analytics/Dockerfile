# syntax=docker/dockerfile:1
# dbt and the reporting models, for the nightly Container Apps job. Build from the repo root:
#   docker build -f analytics/Dockerfile -t yhteispeli-analytics .
# The job passes DATABASE_URL (the same Key Vault secret as the API); run.py turns it into
# dbt's connection settings and runs "dbt build": every model, then every test.
FROM python:3.13-slim
WORKDIR /analytics
COPY analytics/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY analytics ./
# dbt writes target/ and logs/ next to the project, so the unprivileged user owns it.
RUN useradd --uid 1000 dbt && chown -R dbt /analytics
USER dbt
CMD ["python", "run.py", "build"]
