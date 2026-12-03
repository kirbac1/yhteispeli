'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { CampaignDetail, Product } from '@yhteispeli/contracts';
import { ErrorNote, Load, Shell } from '../../../components/ui';
import { api, useLoad } from '../../../lib/api';
import { addDays, euros, helsinkiToday, money, parseEuros } from '../../../lib/format';
import { useT } from '../../../lib/i18n';

export default function Page() {
  return (
    <Shell kind="supplier">
      <NewCampaign />
    </Shell>
  );
}

interface Line {
  selected: boolean;
  promo: string;
  support: string;
}

function NewCampaign() {
  const router = useRouter();
  const t = useT().newCampaign;
  const today = helsinkiToday();
  const [title, setTitle] = useState('');
  const [replyBy, setReplyBy] = useState(addDays(today, 7));
  const [startsOn, setStartsOn] = useState(addDays(today, 14));
  const [endsOn, setEndsOn] = useState(addDays(today, 20));
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [error, setError] = useState<unknown>();
  const [saving, setSaving] = useState(false);

  const products = useLoad(async () => {
    const list = await api<Product[]>('/products');
    // Start from 20 % off the list price, with the supplier covering half of the discount.
    setLines(
      Object.fromEntries(
        list.map((p) => [
          p.id,
          { selected: false, promo: euros(Math.round(p.listPriceCents * 0.8)), support: euros(Math.round(p.listPriceCents * 0.1)) },
        ]),
      ),
    );
    return list;
  }, []);

  const update = (id: string, change: Partial<Line>) => setLines({ ...lines, [id]: { ...lines[id]!, ...change } });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(undefined);
    const chosen = Object.entries(lines).filter(([, l]) => l.selected);
    if (!chosen.length) return setError(new Error(t.pickOne));
    const items = chosen.map(([productId, l]) => ({
      productId,
      promoPriceCents: parseEuros(l.promo),
      supportCentsPerUnit: parseEuros(l.support),
    }));
    if (items.some((i) => i.promoPriceCents === null || i.supportCentsPerUnit === null)) {
      return setError(new Error(t.pricesAreNumbers));
    }
    setSaving(true);
    try {
      const created = await api<CampaignDetail>('/campaigns', {
        method: 'POST',
        body: { title, replyBy, startsOn, endsOn, products: items },
      });
      router.push(`/supplier/${created.id}`);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <p className="crumbs">
        <Link href="/supplier">{t.crumb}</Link> /
      </p>
      <h1>{t.title}</h1>
      <div className="fields">
        <label className="wide">
          {t.name}
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t.namePlaceholder} required />
        </label>
        <label>
          {t.replyBy}
          <input type="date" value={replyBy} onChange={(e) => setReplyBy(e.target.value)} required />
        </label>
        <label>
          {t.starts}
          <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} required />
        </label>
        <label>
          {t.ends}
          <input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} required />
        </label>
      </div>

      <h2>{t.products}</h2>
      <Load state={products}>
        {(list) => (
          <table>
            <thead>
              <tr>
                <th />
                <th>{t.product}</th>
                <th>{t.gtin}</th>
                <th className="num">{t.listPrice}</th>
                <th className="num">{t.promoPrice}</th>
                <th className="num">{t.support}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => {
                const line = lines[p.id];
                if (!line) return null;
                return (
                  <tr key={p.id} className={line.selected ? '' : 'dim'}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={t.include(p.name)}
                        checked={line.selected}
                        onChange={(e) => update(p.id, { selected: e.target.checked })}
                      />
                    </td>
                    <td>{p.name}</td>
                    <td className="mono">{p.gtin}</td>
                    <td className="num">{money(p.listPriceCents)}</td>
                    <td className="num">
                      <input className="money" inputMode="decimal" value={line.promo} onChange={(e) => update(p.id, { promo: e.target.value })} />
                    </td>
                    <td className="num">
                      <input className="money" inputMode="decimal" value={line.support} onChange={(e) => update(p.id, { support: e.target.value })} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Load>

      <ErrorNote error={error} />
      <div className="actions">
        <button type="submit" disabled={saving}>
          {saving ? t.saving : t.save}
        </button>
        <span className="muted small">{t.note}</span>
      </div>
    </form>
  );
}
