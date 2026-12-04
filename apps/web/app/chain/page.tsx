'use client';

import type { Overview as OverviewData } from '@yhteispeli/contracts';
import { CampaignList } from '../../components/campaign-list';
import { Load, ReplyBar, Shell, Stat } from '../../components/ui';
import { api, readSession, useLoad } from '../../lib/api';
import { units, wholeMoney } from '../../lib/format';
import { useT } from '../../lib/i18n';

export default function Page() {
  return (
    <Shell kind="chain">
      <Overview />
    </Shell>
  );
}

function Overview() {
  const overview = useLoad(() => api<OverviewData>('/overview'), []);
  const all = useT();
  const t = all.chain;
  const categories = readSession()?.active.categories;
  return (
    <>
      <h1>{t.title}</h1>
      {categories && <p className="note">{t.scope(categories.map((c) => all.people.category[c] ?? c).join(', '))}</p>}
      <Load state={overview}>
        {({ totals, regions }) => (
          <>
            <div className="stats">
              <Stat tone="coral" label={t.campaigns} value={units(totals.campaigns)} />
              <Stat tone="green" label={t.storeReplies} value={<ReplyBar replies={totals} />} />
              <Stat tone="sun" label={t.awaiting} value={units(totals.awaiting)} />
              <Stat tone="blue" label={t.plannedUnits} value={units(totals.plannedUnits)} />
              <Stat tone="coral" label={t.support} value={wholeMoney(totals.supportCents)} />
            </div>
            {totals.campaigns === 0 ? (
              <p className="muted">{t.empty}</p>
            ) : (
              // Thousands of campaigns at chain scale: searched, filtered and paged on the server.
              <CampaignList perspective="chain" tabs={['open', 'closed', 'all']} regions={regions} />
            )}
          </>
        )}
      </Load>
    </>
  );
}
