-- The evidence version the manager last reviewed. New evidence makes the finding "New" again.
alter table findings add column reviewed_version integer;

-- One row, shared by the web app (which sets it) and the worker (which obeys it). Demo only.
create table simulator (
  id         boolean primary key default true check (id),
  ai_failure text check (ai_failure in ('timeout', 'malformed'))
);
insert into simulator default values;
