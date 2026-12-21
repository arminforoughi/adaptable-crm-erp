create table built_apps (
  id uuid primary key,
  owner_id text not null references users(id),
  spec jsonb not null,
  revision integer not null default 1,
  updated_at timestamptz not null default now()
);
create index built_apps_owner on built_apps(owner_id, updated_at desc);
create table app_rows (
  app_id uuid not null references built_apps(id) on delete cascade,
  id uuid not null,
  entity text not null,
  cells jsonb not null,
  primary key (app_id, id)
);
create index app_rows_entity on app_rows(app_id, entity);
create table app_versions (
  app_id uuid not null references built_apps(id) on delete cascade,
  version integer not null,
  prompt text not null,
  spec jsonb not null,
  primary key(app_id, version)
);
