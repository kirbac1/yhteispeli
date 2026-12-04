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
from {{ ref('stg_participation_lines') }} l
join {{ ref('stg_participations') }} pa using (campaign_id, store_id)
join {{ ref('stg_campaigns') }} c using (campaign_id)
join {{ ref('stg_campaign_products') }} cp using (campaign_id, product_id)
join {{ ref('stg_products') }} p using (product_id)
join {{ ref('stg_stores') }} s using (store_id)
