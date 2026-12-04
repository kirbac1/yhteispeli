-- One row per product a store plans to sell in a campaign: the grain every report builds on.
-- Euros are worked out here once, so no report computes support or sales differently.
select
  l.campaign_id,
  l.store_id,
  l.product_id,
  c.supplier_id,
  c.campaign_status,
  c.starts_on,
  s.region,
  p.category,
  pa.display,
  l.planned_units,
  l.planned_units * cp.support_eur_per_unit as support_eur,
  l.planned_units * cp.promo_price_eur as promo_sales_eur
-- Explicit ON, not USING: chained USING joins are read differently by PostgreSQL and Snowflake.
from {{ ref('stg_participation_lines') }} l
join {{ ref('stg_participations') }} pa on pa.campaign_id = l.campaign_id and pa.store_id = l.store_id
join {{ ref('stg_campaigns') }} c on c.campaign_id = l.campaign_id
join {{ ref('stg_campaign_products') }} cp on cp.campaign_id = l.campaign_id and cp.product_id = l.product_id
join {{ ref('stg_products') }} p on p.product_id = l.product_id
join {{ ref('stg_stores') }} s on s.store_id = l.store_id
