create table app_files (
  id uuid primary key,
  app_id uuid not null,
  record_id uuid not null,
  filename text not null,
  payload text not null,
  foreign key (app_id, record_id) references app_rows(app_id, id) on delete cascade
);
create index app_files_record on app_files(app_id, record_id);
