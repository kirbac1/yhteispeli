-- Only a store that said yes plans units. Lines under a declined or unanswered invitation
-- would be counted in the reports though the store will not stock them.
select l.campaign_id, l.store_id, pa.reply_status
from {{ ref('stg_participation_lines') }} l
join {{ ref('stg_participations') }} pa using (campaign_id, store_id)
where pa.reply_status <> 'accepted'
