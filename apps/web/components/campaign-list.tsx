'use client';

// A long list of campaigns, searched, filtered, sorted and paged on the server. At chain scale a
// store can have hundreds of open invitations and the chain office thousands of campaigns, so
// nothing here loads the whole list.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { CampaignListQuery, CampaignSummary } from '@yhteispeli/contracts';
import { apiPage } from '../lib/api';
import { date, daysUntil, money, period, storeReply, units } from '../lib/format';
import { useT } from '../lib/i18n';
import { Status } from './ui';

const PAGE = 20;
type Tab = 'awaiting' | 'replied' | 'open' | 'closed' | 'all';
type Sort = NonNullable<CampaignListQuery['sort']>;

export function CampaignList({
  perspective,
  tabs,
  href,
  regions,
}: {
  // A store sees its own reply on each row; the chain office sees the campaign's status.
  perspective: 'store' | 'chain';
  tabs: Tab[];
  // Where a row opens; without it the rows are read-only (the chain office has no campaign page).
  href?: (c: CampaignSummary) => string;
  // Offered as a filter when given (the chain office); a store sees only its own region's campaigns.
  regions?: string[];
}) {
  const t = useT().list;
  const [tab, setTab] = useState<Tab>(tabs[0]!);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [region, setRegion] = useState('');
  const [sort, setSort] = useState<Sort>('replyBy');
  const [page, setPage] = useState<{ items: CampaignSummary[]; total: number }>();
  const [error, setError] = useState<string>();
  const [loadingMore, setLoadingMore] = useState(false);
  // Only the latest query may land: an older, slower answer must not overwrite a newer one.
  const latest = useRef(0);

  // Search as you type, once typing pauses.
  useEffect(() => {
    const id = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(id);
  }, [text]);

  const path = (offset: number) => {
    const p = new URLSearchParams({ sort, limit: String(PAGE), offset: String(offset) });
    if (tab !== 'all') p.set('state', tab);
    if (q) p.set('q', q);
    if (category) p.set('category', category);
    if (region) p.set('region', region);
    return `/campaigns?${p}`;
  };

  useEffect(() => {
    const request = ++latest.current;
    setPage(undefined);
    setError(undefined);
    apiPage<CampaignSummary>(path(0)).then(
      (first) => request === latest.current && setPage(first),
      (e: Error) => request === latest.current && setError(e.message),
    );
  }, [tab, q, category, region, sort]);

  async function more() {
    if (!page) return;
    const request = latest.current;
    setLoadingMore(true);
    try {
      const next = await apiPage<CampaignSummary>(path(page.items.length));
      if (request === latest.current) setPage({ items: [...page.items, ...next.items], total: next.total });
    } catch (e) {
      if (request === latest.current) setError((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section className="campaign-list">
      <div className="tabs" role="tablist">
        {tabs.map((value) => (
          <button
            key={value}
            role="tab"
            aria-selected={tab === value}
            className={tab === value ? 'active' : ''}
            onClick={() => setTab(value)}
          >
            {t.tabs[value]}
            {tab === value && page ? <span className="count">{units(page.total)}</span> : null}
          </button>
        ))}
      </div>

      <div className="list-tools">
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t.search}
          aria-label={t.search}
        />
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t.allCategories}>
          <option value="">{t.allCategories}</option>
          {Object.entries(t.category).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {regions && (
          <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label={t.allRegions}>
            <option value="">{t.allRegions}</option>
            {regions.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        )}
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={t.sort}>
          {(Object.keys(t.sorts) as Sort[]).map((value) => (
            <option key={value} value={value}>
              {t.sorts[value]}
            </option>
          ))}
        </select>
      </div>

      {error && <p className="error">{error}</p>}
      {!page && !error && <div className="skeleton" />}
      {page && page.items.length === 0 && <p className="muted">{t.none}</p>}
      {page && page.items.length > 0 && (
        <>
          <ul className="campaign-cards">
            {page.items.map((c) => (
              <CampaignCard key={c.id} campaign={c} perspective={perspective} href={href?.(c)} />
            ))}
          </ul>
          <div className="list-more">
            <span className="muted small">{t.count(units(page.items.length), units(page.total))}</span>
            {page.items.length < page.total && (
              <button className="secondary" onClick={more} disabled={loadingMore}>
                {t.more}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function CampaignCard({
  campaign: c,
  perspective,
  href,
}: {
  campaign: CampaignSummary;
  perspective: 'store' | 'chain';
  href?: string;
}) {
  const t = useT().list;
  const days = daysUntil(c.replyBy);
  const open = c.status === 'proposed' && days >= 0;
  const reply = storeReply(c);
  const shownRegions = c.reach.regions.slice(0, 3);
  const hiddenRegions = c.reach.regions.length - shownRegions.length;
  return (
    <li className="card campaign-card">
      <div className="campaign-card-head">
        {href ? (
          <Link href={href} className="campaign-card-title">
            {c.title}
          </Link>
        ) : (
          <span className="campaign-card-title">{c.title}</span>
        )}
        <Status status={perspective === 'store' && c.status === 'proposed' ? reply : c.status} />
      </div>
      <div className="muted">
        {c.supplier.name} · {t.products(c.offer.productCount)}
        {c.offer.categories.length > 0 && ` · ${c.offer.categories.map((k) => t.category[k] ?? k).join(', ')}`}
      </div>
      <div className="campaign-card-facts">
        {c.offer.maxSupportCentsPerUnit > 0 && <span>{t.supportUpTo(money(c.offer.maxSupportCentsPerUnit))}</span>}
        {c.reach.stores > 0 && <span>{t.joined(units(c.reach.joined), units(c.reach.stores))}</span>}
        {shownRegions.length > 0 && (
          <span title={c.reach.regions.join(', ')}>
            {shownRegions.join(', ')}
            {hiddenRegions > 0 && ` +${hiddenRegions}`}
          </span>
        )}
        {perspective === 'chain' && c.plannedUnits > 0 && <span>{t.planned(units(c.plannedUnits), money(c.supportCents))}</span>}
      </div>
      <div className="campaign-card-foot">
        <span className="muted small">
          {period(c.startsOn, c.endsOn)} · {t.replyBy(date(c.replyBy))}
          {open && (
            <>
              {' · '}
              <b className={days <= 2 && (perspective === 'chain' || reply === 'invited') ? 'soon' : ''}>{t.daysLeft(days)}</b>
            </>
          )}
        </span>
        {href && (
          <Link href={href} className="button secondary small-button">
            {perspective === 'store' && open && reply === 'invited' ? t.decide : t.open}
          </Link>
        )}
      </div>
    </li>
  );
}
