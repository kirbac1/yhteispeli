-- The region report must not lose or double units: it totals the same as the fact table.
select report.units as report_units, fact.units as fact_units
from (select coalesce(sum(planned_units), 0) as units from {{ ref('rpt_units_by_region') }}) report,
     (select coalesce(sum(planned_units), 0) as units from {{ ref('fct_planned_lines') }}
      where campaign_status in ('proposed', 'confirmed')) fact
where report.units <> fact.units
