create table ai_usage (
  user_id text not null,
  day date not null,
  n integer not null,
  primary key (user_id, day)
);
