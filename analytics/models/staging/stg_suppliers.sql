select id as supplier_id, name as supplier_name
from {{ source('app', 'organizations') }}
where kind = 'supplier'
