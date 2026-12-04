-- For suppliers: per campaign, how stores replied and what the support will cost.
-- Plain SQL that runs the same on PostgreSQL and Snowflake (no FILTER, no :: casts).
with replies as (
  select
    campaign_id,
    count(*) as invited,
    sum(case when reply_status = 'accepted' then 1 else 0 end) as accepted,
    sum(case when reply_status = 'declined' then 1 else 0 end) as declined,
    sum(case when reply_status = 'invited' then 1 else 0 end) as awaiting
  from {{ ref('stg_participations') }}
  group by 1
),
lines as (
  select campaign_id, sum(planned_units) as planned_units, sum(support_eur) as support_eur
  from {{ ref('fct_planned_lines') }}
  group by 1
)
select
  c.campaign_id,
  su.supplier_name,
  c.campaign_title,
  c.campaign_status,
  c.starts_on,
  coalesce(r.invited, 0) as invited,
  coalesce(r.accepted, 0) as accepted,
  coalesce(r.declined, 0) as declined,
  coalesce(r.awaiting, 0) as awaiting,
  -- Share of invited stores that answered at all, and of those, how many said yes.
  round((r.accepted + r.declined) * 1.0 / nullif(r.invited, 0), 3) as response_rate,
  round(r.accepted * 1.0 / nullif(r.accepted + r.declined, 0), 3) as acceptance_rate,
  coalesce(l.planned_units, 0) as planned_units,
  round(coalesce(l.support_eur, 0), 2) as support_eur
from {{ ref('stg_campaigns') }} c
join {{ ref('stg_suppliers') }} su on su.supplier_id = c.supplier_id
left join replies r on r.campaign_id = c.campaign_id
left join lines l on l.campaign_id = c.campaign_id
