-- Whether a second AI call also checked the claims. It can fail, and then only code has checked them.
alter table analyses add column judged boolean not null default false;
