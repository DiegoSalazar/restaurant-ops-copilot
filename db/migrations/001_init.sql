create table restaurants (
  id        text primary key,
  name      text not null,
  timezone  text not null
);

-- One row per event we accepted. The primary key is what makes ingestion idempotent.
create table events (
  restaurant_id   text not null references restaurants (id),
  event_id        text not null,
  type            text not null,
  order_id        text,
  occurred_at     timestamptz not null,
  payload         jsonb not null,
  status          text not null default 'accepted'
                  check (status in ('accepted', 'processing', 'ready', 'failed')),
  problems        text[] not null default '{}',
  problems_source text check (problems_source in ('structured', 'ai', 'keywords')),
  error           text,
  received_at     timestamptz not null default now(),
  primary key (restaurant_id, event_id)
);

create table findings (
  id                  text primary key,
  restaurant_id       text not null references restaurants (id),
  state               text not null default 'open'
                      check (state in ('open', 'resolved', 'merged')),
  -- "Updating" in the UI is 'analyzing' with an analyzed_version already present.
  analysis_status     text not null default 'analyzing'
                      check (analysis_status in ('analyzing', 'retrying', 'ready', 'failed')),
  evidence_version    integer not null default 0,
  analyzed_version    integer,
  failed_attempts     integer not null default 0,
  last_error          text,
  priority            text not null check (priority in ('high', 'medium', 'low')),
  priority_reason     text not null,
  merged_into         text references findings (id),
  previous_finding_id text references findings (id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  resolved_at         timestamptz
);
create index findings_by_restaurant on findings (restaurant_id, state);

-- The primary key means an event can support only one finding, whatever the workers do.
create table finding_events (
  restaurant_id text not null,
  event_id      text not null,
  finding_id    text not null references findings (id),
  primary key (restaurant_id, event_id),
  foreign key (restaurant_id, event_id) references events (restaurant_id, event_id)
);
create index finding_events_by_finding on finding_events (finding_id);

create table analyses (
  id               bigint generated always as identity primary key,
  finding_id       text not null references findings (id),
  evidence_version integer not null,
  status           text not null check (status in ('ready', 'failed')),
  provider         text not null,
  model            text not null,
  attempts         integer not null,
  issue            text,
  statements       jsonb not null default '[]',
  rejected         jsonb not null default '[]',
  raw_output       jsonb,
  error            text,
  created_at       timestamptz not null default now()
);
-- At most one successful analysis per version of the evidence.
create unique index one_ready_analysis_per_version
  on analyses (finding_id, evidence_version) where status = 'ready';

create table actions (
  id             bigint generated always as identity primary key,
  finding_id     text not null references findings (id),
  text           text not null,
  event_ids      text[] not null,
  status         text not null default 'todo' check (status in ('todo', 'done', 'dismissed')),
  dismiss_reason text check (dismiss_reason in ('not_accurate', 'not_useful', 'already_handled')),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index actions_by_finding on actions (finding_id);

insert into restaurants (id, name, timezone) values
  ('rest_123', 'Mama Rosa Trattoria', 'America/New_York'),
  ('rest_456', 'Golden Wok', 'America/Chicago'),
  ('rest_789', 'Taqueria El Sol', 'America/Los_Angeles');
