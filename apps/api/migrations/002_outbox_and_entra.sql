-- Entra ID subject mapping: nullable for local dev / seeded users, unique when present.
alter table users
  add column entra_oid text unique;

-- Transactional outbox: written in the same transaction as the state change (such as
-- confirming a campaign), then published to Azure Service Bus by the worker.
create table outbox_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  aggregate_id uuid not null,
  payload jsonb not null,
  traceparent text,
  created_at timestamptz not null default now(),
  locked_until timestamptz,
  published_at timestamptz,
  dead_lettered_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  check (not (published_at is not null and dead_lettered_at is not null))
);
create index outbox_events_pending
  on outbox_events (created_at)
  where published_at is null and dead_lettered_at is null;
create index outbox_events_aggregate on outbox_events (aggregate_id, created_at);

-- Idempotent consumer ledger: a message delivered more than once has no second effect.
create table processed_messages (
  message_id uuid not null,
  consumer text not null,
  event_type text not null,
  processed_at timestamptz not null default now(),
  primary key (message_id, consumer)
);

-- One row per accepted store in a confirmed campaign, recorded by the ordering consumer.
create table order_dispatches (
  campaign_id uuid not null references campaigns(id) on delete cascade,
  store_id uuid not null references organizations(id),
  message_id uuid not null,
  status text not null check (status in ('dispatched', 'failed')),
  external_order_ref text,
  line_count integer not null check (line_count > 0),
  planned_units integer not null check (planned_units > 0),
  support_cents integer not null check (support_cents >= 0),
  dispatched_at timestamptz not null default now(),
  primary key (campaign_id, store_id)
);
create index order_dispatches_store on order_dispatches (store_id);

-- Messages that exhausted retries in the outbox relay or a consumer, kept for inspection
-- and replay after the underlying cause is fixed.
create table dead_letter_messages (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null,
  consumer text not null,
  event_type text not null,
  aggregate_id uuid not null,
  payload jsonb not null,
  traceparent text,
  reason text not null,
  attempts integer not null check (attempts > 0),
  dead_lettered_at timestamptz not null default now(),
  replayed_at timestamptz
);
create index dead_letter_messages_open
  on dead_letter_messages (dead_lettered_at)
  where replayed_at is null;
