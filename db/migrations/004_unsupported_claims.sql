-- A third way for the simulator to stand in for the AI: claims that code should reject. Demo only.
alter table simulator
  drop constraint simulator_ai_failure_check,
  add constraint simulator_ai_failure_check check (ai_failure in ('timeout', 'malformed', 'unsupported_claims'));
