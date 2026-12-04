import type { CampaignSummary, Lang, ParticipationStatus } from '@yhteispeli/contracts';
import { currentLang } from './i18n';

// Numbers, money and dates in the app's language: 1 234,50 € and 15.12.2026 in Finnish,
// €1,234.50 and 15 Dec 2026 in English.
const formats: Record<
  Lang,
  { eur: Intl.NumberFormat; euros: Intl.NumberFormat; number: Intl.NumberFormat; day: Intl.DateTimeFormat }
> = {
  fi: {
    eur: new Intl.NumberFormat('fi-FI', { style: 'currency', currency: 'EUR' }),
    euros: new Intl.NumberFormat('fi-FI', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }),
    number: new Intl.NumberFormat('fi-FI'),
    day: new Intl.DateTimeFormat('fi-FI', { day: 'numeric', month: 'numeric', year: 'numeric' }),
  },
  en: {
    eur: new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }),
    euros: new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }),
    number: new Intl.NumberFormat('en-GB'),
    day: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
  },
};
const f = () => formats[currentLang()];

export const money = (cents: number) => f().eur.format(cents / 100);
// Whole euros, for totals in the millions where cents are noise.
export const wholeMoney = (cents: number) => f().euros.format(Math.round(cents / 100));
export const units = (n: number) => f().number.format(n);
export const date = (iso: string) => f().day.format(new Date(`${iso}T12:00:00`));
export const period = (from: string, to: string) => `${date(from)} – ${date(to)}`;

// Accepts "1,59", "1.59" or "2".
export function parseEuros(text: string): number | null {
  const n = Number(text.replace(/\s/g, '').replace(',', '.'));
  return text.trim() !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

// For a price field: a decimal comma in Finnish, a point in English.
export const euros = (cents: number) => {
  const text = (cents / 100).toFixed(2);
  return currentLang() === 'fi' ? text.replace('.', ',') : text;
};

export function helsinkiToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Helsinki' }).format(new Date());
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Whole Helsinki days from today until an ISO day: 0 on the day itself, negative after it.
export function daysUntil(isoDate: string, today = helsinkiToday()): number {
  return Math.round((Date.parse(`${isoDate}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}

// A store's counts cover only its own reply, so exactly one of them is 1.
export function storeReply(c: CampaignSummary): ParticipationStatus {
  return c.replies.accepted ? 'accepted' : c.replies.declined ? 'declined' : 'invited';
}
