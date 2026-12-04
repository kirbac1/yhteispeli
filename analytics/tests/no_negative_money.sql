-- Support and sales can be zero but never negative.
select campaign_id, store_id, product_id, support_eur, promo_sales_eur
from {{ ref('fct_planned_lines') }}
where support_eur < 0 or promo_sales_eur < 0 or planned_units <= 0
