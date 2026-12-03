-- Organizations are suppliers, stores and the chain office. A user can belong to several,
-- with one role in each (memberships).
create table organizations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('supplier', 'store', 'chain')),
  name text not null,
  region text,
  check ((kind = 'store') = (region is not null))
);

-- In production a user row is created on first Entra ID sign-in (step 2).
create table users (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null unique check (email = lower(email))
);

-- A person can work for several organizations (a retailer who runs two stores, an agency
-- serving several suppliers) with one role in each. Which roles fit which kind of
-- organization, and what each role may do, is defined in code (contracts: roles).
create table memberships (
  user_id uuid not null references users(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  role text not null check (role in ('admin', 'key_account', 'viewer', 'retailer', 'manager', 'staff', 'category_manager')),
  -- Limits a chain category manager to campaigns with products in these categories.
  categories text[] check (categories is null or role = 'category_manager'),
  primary key (user_id, organization_id)
);
create index memberships_organization on memberships (organization_id);

-- Kept in sync from the product master system (step 2); seeded for now.
create table products (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references organizations(id),
  gtin text not null unique check (gtin ~ '^[0-9]{13}$'),
  name text not null,
  category text not null,
  list_price_cents integer not null check (list_price_cents > 0)
);

create table campaigns (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references organizations(id),
  title text not null,
  starts_on date not null,
  ends_on date not null,
  reply_by date not null,
  status text not null check (status in ('draft', 'proposed', 'confirmed', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on),
  check (reply_by < starts_on)
);
create index campaigns_supplier on campaigns (supplier_id);

create table campaign_products (
  campaign_id uuid not null references campaigns(id) on delete cascade,
  product_id uuid not null references products(id),
  promo_price_cents integer not null check (promo_price_cents > 0),
  support_cents_per_unit integer not null check (support_cents_per_unit >= 0),
  primary key (campaign_id, product_id)
);

-- One row per invited store. version backs the If-Match check, so two people at the
-- same store cannot silently overwrite each other's reply.
create table participations (
  campaign_id uuid not null references campaigns(id) on delete cascade,
  store_id uuid not null references organizations(id),
  status text not null check (status in ('invited', 'accepted', 'declined')),
  display text check (display in ('shelf', 'end_cap', 'floor_stand')),
  version integer not null default 1,
  responded_at timestamptz,
  responded_by uuid references users(id),
  primary key (campaign_id, store_id),
  check ((status = 'accepted') = (display is not null))
);
create index participations_store on participations (store_id);

create table participation_lines (
  campaign_id uuid not null,
  store_id uuid not null,
  product_id uuid not null,
  planned_units integer not null check (planned_units > 0),
  primary key (campaign_id, store_id, product_id),
  foreign key (campaign_id, store_id) references participations on delete cascade,
  foreign key (campaign_id, product_id) references campaign_products on delete cascade
);

-- Who changed what: campaign changes, store replies and changes to who may do what.
create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid not null references users(id),
  action text not null,
  organization_id uuid not null references organizations(id),
  campaign_id uuid references campaigns(id) on delete cascade,
  detail jsonb not null default '{}'
);
create index audit_log_campaign on audit_log (campaign_id, at);
create index audit_log_organization on audit_log (organization_id, at);
