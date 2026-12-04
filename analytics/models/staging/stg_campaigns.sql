select
  id as campaign_id,
  supplier_id,
  title as campaign_title,
  status as campaign_status,
  starts_on,
  ends_on,
  reply_by,
  created_at
from {{ source('app', 'campaigns') }}
