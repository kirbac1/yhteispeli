'use client';

import Link from 'next/link';
import type { CampaignSummary } from '@yhteispeli/contracts';
import { Load, ReplyBar, Shell, Status } from '../../components/ui';
import { api, can, useLoad } from '../../lib/api';
import { date, money, period, units } from '../../lib/format';
import { useT } from '../../lib/i18n';

export default function Page() {
  return (
    <Shell kind="supplier">
      <Campaigns />
    </Shell>
  );
}

function Campaigns() {
  const campaigns = useLoad(() => api<CampaignSummary[]>('/campaigns'), []);
  const t = useT().supplier;
  return (
    <>
      <div className="row heading">
        <h1>{t.title}</h1>
        <span className="spacer" />
        {can('campaigns:write') ? (
          <Link className="button" href="/supplier/new">
            {t.newCampaign}
          </Link>
        ) : (
          <span className="note">{t.readOnly}</span>
        )}
      </div>
      <Load state={campaigns}>
        {(list) =>
          list.length === 0 ? (
            <p className="muted">{t.empty}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>{t.campaign}</th>
                  <th>{t.period}</th>
                  <th>{t.replyBy}</th>
                  <th>{t.status}</th>
                  <th>{t.replies}</th>
                  <th className="num">{t.plannedUnits}</th>
                  <th className="num">{t.yourSupport}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/supplier/${c.id}`}>{c.title}</Link>
                    </td>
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
          )
        }
      </Load>
    </>
  );
}
