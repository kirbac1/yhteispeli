'use client';

import type { Overview as OverviewData } from '@yhteispeli/contracts';
import { Load, ReplyBar, Shell, Stat, Status } from '../../components/ui';
import { api, readSession, useLoad } from '../../lib/api';
import { date, money, period, units } from '../../lib/format';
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
        {({ campaigns, totals }) => (
          <>
            <div className="stats">
              <Stat tone="coral" label={t.campaigns} value={units(totals.campaigns)} />
              <Stat tone="green" label={t.storeReplies} value={<ReplyBar replies={totals} />} />
              <Stat tone="sun" label={t.awaiting} value={units(totals.awaiting)} />
              <Stat tone="blue" label={t.plannedUnits} value={units(totals.plannedUnits)} />
              <Stat tone="coral" label={t.support} value={money(totals.supportCents)} />
            </div>
            {campaigns.length === 0 ? (
              <p className="muted">{t.empty}</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>{t.supplier}</th>
                    <th>{t.campaign}</th>
                    <th>{t.period}</th>
                    <th>{t.replyBy}</th>
                    <th>{t.status}</th>
                    <th>{t.replies}</th>
                    <th className="num">{t.plannedUnits}</th>
                    <th className="num">{t.support}</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => (
                    <tr key={c.id}>
                      <td>{c.supplier.name}</td>
                      <td>{c.title}</td>
                      <td>{period(c.startsOn, c.endsOn)}</td>
                      <td>{date(c.replyBy)}</td>
                      <td>
                        <Status status={c.status} />
                      </td>
                      <td>
                        <ReplyBar replies={c.replies} />
                      </td>
                      <td className="num">{units(c.plannedUnits)}</td>
                      <td className="num">{money(c.supportCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </Load>
    </>
  );
}
