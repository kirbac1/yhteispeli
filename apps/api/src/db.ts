import { Kysely, PostgresDialect, type Generated } from 'kysely';
import pg from 'pg';
import type {
  CampaignStatus,
  Display,
  OrderDispatchStatus,
  OrgKind,
  ParticipationStatus,
  Role,
} from '@yhteispeli/contracts';

// pg turns DATE into a JS Date at local midnight, which shifts days across time zones.
// Campaign dates are calendar days, so keep them as 'YYYY-MM-DD'.
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);
// count() and sum() return bigint; every count and total here fits in a JS number.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value) => Number(value));

export interface Database {
  organizations: {
    id: Generated<string>;
    kind: OrgKind;
    name: string;
    region: string | null;
  };
  users: {
    id: Generated<string>;
    name: string;
    email: string;
    entra_oid: Generated<string | null>;
  };
  memberships: {
    user_id: string;
    organization_id: string;
    role: Role;
    categories: string[] | null;
  };
  products: {
    id: Generated<string>;
    supplier_id: string;
    gtin: string;
    name: string;
    category: string;
    list_price_cents: number;
  };
  campaigns: {
    id: Generated<string>;
    supplier_id: string;
    title: string;
    starts_on: string;
    ends_on: string;
    reply_by: string;
    status: CampaignStatus;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
  campaign_products: {
    campaign_id: string;
    product_id: string;
    promo_price_cents: number;
    support_cents_per_unit: number;
  };
  participations: {
    campaign_id: string;
    store_id: string;
    status: ParticipationStatus;
    display: Display | null;
    version: Generated<number>;
    responded_at: Date | null;
    responded_by: string | null;
  };
  participation_lines: {
    campaign_id: string;
    store_id: string;
    product_id: string;
    planned_units: number;
  };
  audit_log: {
    id: Generated<number>;
    at: Generated<Date>;
    user_id: string;
    action: string;
    organization_id: string;
    campaign_id: string | null;
    detail: Record<string, unknown>;
  };
  outbox_events: {
    id: Generated<string>;
    event_type: string;
    aggregate_id: string;
    payload: unknown;
    traceparent: Generated<string | null>;
    created_at: Generated<Date>;
    locked_until: Generated<Date | null>;
    published_at: Generated<Date | null>;
    dead_lettered_at: Generated<Date | null>;
    attempts: Generated<number>;
    last_error: Generated<string | null>;
  };
  processed_messages: {
    message_id: string;
    consumer: string;
    event_type: string;
    processed_at: Generated<Date>;
  };
  order_dispatches: {
    campaign_id: string;
    store_id: string;
    message_id: string;
    status: OrderDispatchStatus;
    external_order_ref: Generated<string | null>;
    line_count: number;
    planned_units: number;
    support_cents: number;
    dispatched_at: Generated<Date>;
  };
  dead_letter_messages: {
    id: Generated<string>;
    message_id: string;
    consumer: string;
    event_type: string;
    aggregate_id: string;
    payload: unknown;
    traceparent: Generated<string | null>;
    reason: string;
    attempts: number;
    dead_lettered_at: Generated<Date>;
    replayed_at: Generated<Date | null>;
  };
}

export type Db = Kysely<Database>;

export interface DbTimeouts {
  // How long a statement waits for a row lock before giving up (Postgres error 55P03).
  lockTimeoutMs?: number;
  // How long any one statement may run (57014). 0 turns a limit off.
  statementTimeoutMs?: number;
}

// At a reply-by deadline many stores save at once. A request stuck behind a lock should fail
// fast with a "try again" (503) rather than hold a pooled connection until every pool is full.
export function createDb(
  connectionString: string,
  { lockTimeoutMs = 3_000, statementTimeoutMs = 10_000 }: DbTimeouts = {},
): Db {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    ...(lockTimeoutMs ? { lock_timeout: lockTimeoutMs } : {}),
    ...(statementTimeoutMs ? { statement_timeout: statementTimeoutMs } : {}),
  });
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
