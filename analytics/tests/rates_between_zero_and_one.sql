select campaign_id, response_rate, acceptance_rate
from {{ ref('rpt_supplier_campaigns') }}
where response_rate not between 0 and 1 or acceptance_rate not between 0 and 1
