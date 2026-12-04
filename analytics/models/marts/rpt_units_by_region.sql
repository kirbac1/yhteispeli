-- For the chain: how many units stores plan, per region, category and campaign month.
-- Draft and cancelled campaigns are left out: nobody will stock for them.
select
  region,
  category,
  cast(date_trunc('month', starts_on) as date) as month,
  count(distinct store_id) as stores,
  count(distinct campaign_id) as campaigns,
  sum(planned_units) as planned_units,
  round(sum(support_eur), 2) as support_eur,
  round(sum(promo_sales_eur), 2) as promo_sales_eur
from {{ ref('fct_planned_lines') }}
where campaign_status in ('proposed', 'confirmed')
group by 1, 2, 3
