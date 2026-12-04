select
  campaign_id,
  product_id,
  promo_price_cents / 100.0 as promo_price_eur,
  support_cents_per_unit / 100.0 as support_eur_per_unit
from {{ source('app', 'campaign_products') }}
