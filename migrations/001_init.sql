create table users (
  id text primary key,
  email text not null unique check (email = lower(email)),
  name text not null,
  password_hash text not null,
  studio boolean not null default false,          -- can create and open every workspace
  created_at timestamptz not null default now()
);
create table sessions (
  token_hash text primary key,
  user_id text not null references users on delete cascade,
  expires_at timestamptz not null
);
create index on sessions (user_id);

create table tenants (
  id text primary key,
  cfg jsonb not null,
  cfg_version int not null default 1,
  rev bigint not null default 1,                  -- goes up on every change; also the per-workspace write lock
  next_order int not null default 1001,
  next_invoice int not null default 2001,
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
create table members (
  tenant_id text not null references tenants on delete cascade,
  user_id text not null references users on delete cascade,
  role_id text not null,                          -- id of an entry in tenants.cfg.roles
  admin boolean not null default false,
  primary key (tenant_id, user_id)
);
create index on members (user_id);
-- One-time links: workspace invitations and password resets. Only a hash of the token is kept.
create table links (
  token_hash text primary key,
  id text not null unique,
  kind text not null check (kind in ('invite', 'reset')),
  email text not null,
  tenant_id text references tenants on delete cascade,
  role_id text,
  admin boolean not null default false,
  expires_at timestamptz not null,
  check (kind = 'reset' or (tenant_id is not null and role_id is not null))
);

-- Business records. Every key includes tenant_id, so a row can never point at another client's data.
create table contacts (
  tenant_id text not null references tenants on delete cascade, id text not null,
  name text not null, org text not null, city text not null, phone text not null, tag text not null,
  seq bigint generated always as identity, deleted_at timestamptz,
  primary key (tenant_id, id)
);
create table items (
  tenant_id text not null references tenants on delete cascade, id text not null,
  name text not null, min numeric(14,3) not null, price numeric(14,2) not null, sup text not null, inc numeric(14,3) not null default 0,
  seq bigint generated always as identity, deleted_at timestamptz,
  primary key (tenant_id, id)
);
create table stock_moves (
  id bigint generated always as identity primary key,
  tenant_id text not null, item_id text not null,
  day date not null, qty numeric(14,3) not null, why text not null, user_id text references users on delete set null,
  foreign key (tenant_id, item_id) references items on delete cascade
);
create index on stock_moves (tenant_id, item_id, id);
create table deals (
  tenant_id text not null references tenants on delete cascade, id text not null,
  title text not null, contact_id text, value numeric(14,2) not null, stage text not null, owner text not null,
  due date not null, fields jsonb not null default '{}',
  seq bigint generated always as identity, deleted_at timestamptz,
  primary key (tenant_id, id),
  foreign key (tenant_id, contact_id) references contacts (tenant_id, id)
);
create table deal_notes (
  id bigint generated always as identity primary key,
  tenant_id text not null, deal_id text not null, day date not null, body text not null, user_id text references users on delete set null,
  foreign key (tenant_id, deal_id) references deals on delete cascade
);
create index on deal_notes (tenant_id, deal_id, id);
create table orders (
  tenant_id text not null references tenants on delete cascade, id text not null,
  no int not null, title text not null, contact_id text, total numeric(14,2) not null, day date not null,
  status text not null default 'Open' check (status in ('Open', 'Fulfilled', 'Invoiced')), deal_id text,
  seq bigint generated always as identity, deleted_at timestamptz,
  primary key (tenant_id, id), unique (tenant_id, no),
  foreign key (tenant_id, contact_id) references contacts (tenant_id, id),
  foreign key (tenant_id, deal_id) references deals (tenant_id, id)
);
-- One live order per deal, whatever happens in the application.
create unique index one_order_per_deal on orders (tenant_id, deal_id) where deal_id is not null and deleted_at is null;
create table lines (
  id bigint generated always as identity primary key,
  tenant_id text not null, deal_id text, order_id text, item_id text not null,
  qty numeric(14,3) not null, price numeric(14,2),  -- price is fixed when the order is completed
  check ((deal_id is null) <> (order_id is null)),
  foreign key (tenant_id, deal_id) references deals (tenant_id, id) on delete cascade,
  foreign key (tenant_id, order_id) references orders (tenant_id, id) on delete cascade,
  foreign key (tenant_id, item_id) references items (tenant_id, id)
);
create index on lines (tenant_id, deal_id);
create index on lines (tenant_id, order_id);
create index on lines (tenant_id, item_id);
create table invoices (
  tenant_id text not null references tenants on delete cascade, id text not null,
  no int not null, title text not null, contact_id text, total numeric(14,2) not null, due date not null,
  paid_at timestamptz, order_id text,
  seq bigint generated always as identity, deleted_at timestamptz,
  primary key (tenant_id, id), unique (tenant_id, no),
  foreign key (tenant_id, contact_id) references contacts (tenant_id, id),
  foreign key (tenant_id, order_id) references orders (tenant_id, id)
);
create unique index one_invoice_per_order on invoices (tenant_id, order_id) where order_id is not null and deleted_at is null;
create table events (
  tenant_id text not null references tenants on delete cascade, id text not null,
  title text not null, who text not null, day date not null, hour numeric(5,2) not null, len numeric(5,2) not null, contact_id text,
  seq bigint generated always as identity, deleted_at timestamptz,
  primary key (tenant_id, id),
  foreign key (tenant_id, contact_id) references contacts (tenant_id, id)
);
create table audit (
  id bigint generated always as identity primary key,
  tenant_id text references tenants on delete cascade, user_id text references users on delete set null,
  at timestamptz not null default now(), action text not null, record text, detail jsonb
);
create index on audit (tenant_id, id);
