select campaign_id, store_id, product_id, planned_units
from {{ source('app', 'participation_lines') }}
