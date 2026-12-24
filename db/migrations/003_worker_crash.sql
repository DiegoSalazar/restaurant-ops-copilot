-- Set by the simulator's crash button, and cleared by the worker that obeys it. Demo only.
alter table simulator add column crash_worker boolean not null default false;
