-- For suppliers: per campaign, how stores replied and what the support will cost.
with replies as (
  select
    campaign_id,
    count(*) as invited,
    count(*) filter (where reply_status = 'accepted') as accepted,
    count(*) filter (where reply_status = 'declined') as declined,
    count(*) filter (where reply_status = 'invited') as awaiting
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
  round((r.accepted + r.declined)::numeric / nullif(r.invited, 0), 3) as response_rate,
  round(r.accepted::numeric / nullif(r.accepted + r.declined, 0), 3) as acceptance_rate,
  coalesce(l.planned_units, 0) as planned_units,
  round(coalesce(l.support_eur, 0), 2) as support_eur
from {{ ref('stg_campaigns') }} c
join {{ ref('stg_suppliers') }} su using (supplier_id)
left join replies r using (campaign_id)
left join lines l using (campaign_id)
