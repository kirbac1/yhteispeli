-- One-time Snowflake setup for Yhteispeli. Run it in Snowsight as ACCOUNTADMIN, after
-- replacing <public key> with the key from analytics/README.md ("Snowflake").
--
-- Two roles, so each step can do only its own job:
--   YHTEISPELI_LOADER       writes the RAW schema (load.py)
--   YHTEISPELI_TRANSFORMER  reads RAW and builds the analytics schemas (dbt)
-- One service user runs both, signing in with a key pair instead of a password.

use role accountadmin;

-- The smallest warehouse, suspended after 60 seconds idle: you pay only while it runs.
create warehouse if not exists yhteispeli_wh
  warehouse_size = xsmall auto_suspend = 60 auto_resume = true initially_suspended = true;

-- A hard stop on spend: at 5 credits a month the warehouse is suspended.
create resource monitor if not exists yhteispeli_monthly with credit_quota = 5
  frequency = monthly start_timestamp = immediately
  triggers on 80 percent do notify on 100 percent do suspend;
alter warehouse yhteispeli_wh set resource_monitor = yhteispeli_monthly;

create database if not exists yhteispeli;
create schema if not exists yhteispeli.raw;

create role if not exists yhteispeli_loader;
create role if not exists yhteispeli_transformer;
grant role yhteispeli_loader to role sysadmin;
grant role yhteispeli_transformer to role sysadmin;

grant usage on warehouse yhteispeli_wh to role yhteispeli_loader;
grant usage on warehouse yhteispeli_wh to role yhteispeli_transformer;
grant usage on database yhteispeli to role yhteispeli_loader;
grant usage on database yhteispeli to role yhteispeli_transformer;

-- The loader owns RAW: it creates the tables, the stage and the file format there.
grant ownership on schema yhteispeli.raw to role yhteispeli_loader;

-- The transformer reads RAW and creates its own schemas (analytics_staging, analytics_marts).
grant usage on schema yhteispeli.raw to role yhteispeli_transformer;
grant select on future tables in schema yhteispeli.raw to role yhteispeli_transformer;
grant select on all tables in schema yhteispeli.raw to role yhteispeli_transformer;
grant create schema on database yhteispeli to role yhteispeli_transformer;

create user if not exists yhteispeli_pipeline
  type = service
  default_role = yhteispeli_transformer
  default_warehouse = yhteispeli_wh
  rsa_public_key = '<public key>';
grant role yhteispeli_loader to user yhteispeli_pipeline;
grant role yhteispeli_transformer to user yhteispeli_pipeline;
