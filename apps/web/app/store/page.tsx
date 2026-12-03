'use client';

import Link from 'next/link';
import type { CampaignSummary } from '@yhteispeli/contracts';
import { Load, Shell, Status } from '../../components/ui';
import { api, useLoad } from '../../lib/api';
import { date, period, storeReply } from '../../lib/format';
import { useT } from '../../lib/i18n';

export default function Page() {
  return (
    <Shell kind="store">
      <Invitations />
    </Shell>
  );
}

function Invitations() {
  const campaigns = useLoad(() => api<CampaignSummary[]>('/campaigns'), []);
  const t = useT().store;
  return (
    <>
      <h1>{t.title}</h1>
      <Load state={campaigns}>
        {(list) =>
          list.length === 0 ? (
            <p className="muted">{t.empty}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>{t.campaign}</th>
                  <th>{t.supplier}</th>
                  <th>{t.period}</th>
                  <th>{t.replyBy}</th>
                  <th>{t.campaignStatus}</th>
                  <th>{t.yourReply}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/store/${c.id}`}>{c.title}</Link>
                    </td>
                    <td>{c.supplier.name}</td>
                    <td>{period(c.startsOn, c.endsOn)}</td>
                    <td>{date(c.replyBy)}</td>
                    <td>
                      <Status status={c.status} />
                    </td>
                    <td>
                      <Status status={storeReply(c)} />
                    </td>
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
