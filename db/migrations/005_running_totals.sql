-- What the priority is worked out from, kept up to date as events join. Findings from before this
-- column have none until their next event, which counts their evidence once.
alter table findings add column totals jsonb;
