-- How many AI calls were made, counted in one place because every worker shares the same limits.
create table ai_usage (
  scope  text not null,         -- 'everyone' for the rate limit, or a restaurant's ID for its budget
  unit   text not null check (unit in ('minute', 'day')),
  period timestamptz not null,  -- when the minute or day began, in UTC
  calls  integer not null,
  primary key (scope, unit, period)
);
