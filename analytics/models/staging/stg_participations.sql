-- One row per store invited to a campaign: invited (no reply yet), accepted or declined.
select
  campaign_id,
  store_id,
  status as reply_status,
  display,
  responded_at
from {{ source('app', 'participations') }}
