'use client';

import { CampaignList } from '../../components/campaign-list';
import { Shell } from '../../components/ui';
import { useT } from '../../lib/i18n';

export default function Page() {
  return (
    <Shell kind="store">
      <Invitations />
    </Shell>
  );
}

// What needs a decision comes first: invitations still awaiting this store's reply, soonest
// reply-by day first, each with what it offers and how many stores have joined.
function Invitations() {
  const t = useT().store;
  return (
    <>
      <h1>{t.title}</h1>
      <CampaignList perspective="store" tabs={['awaiting', 'replied', 'closed', 'all']} href={(c) => `/store/${c.id}`} />
    </>
  );
}
