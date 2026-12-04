-- The fact table's grain: a store plans each product of a campaign at most once.
-- A join that fans out (such as a duplicated price row) would show up here.
select campaign_id, store_id, product_id, count(*)
from {{ ref('fct_planned_lines') }}
group by 1, 2, 3
having count(*) > 1
