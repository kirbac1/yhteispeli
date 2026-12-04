select
  id as product_id,
  supplier_id,
  gtin,
  name as product_name,
  category,
  list_price_cents / 100.0 as list_price_eur
from {{ source('app', 'products') }}
