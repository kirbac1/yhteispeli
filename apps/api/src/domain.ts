// Campaign rules that do not need the database, so they are tested on their own.
import type { CampaignStatus } from '@yhteispeli/contracts';
import { badRequest, conflict } from './errors';

const statusFi: Record<CampaignStatus, string> = {
  draft: 'luonnos',
  proposed: 'ehdotettu',
  confirmed: 'vahvistettu',
  cancelled: 'peruttu',
};
const actionFi: Record<Transition, string> = { propose: 'ehdottaa', confirm: 'vahvistaa', cancel: 'perua' };

export type Transition = 'propose' | 'confirm' | 'cancel';

const from: Record<Transition, CampaignStatus[]> = {
  propose: ['draft'],
  confirm: ['proposed'],
  // A confirmed campaign has gone to ordering; undoing it is a separate flow, not a cancel.
  cancel: ['draft', 'proposed'],
};

const to: Record<Transition, CampaignStatus> = {
  propose: 'proposed',
  confirm: 'confirmed',
  cancel: 'cancelled',
};

export function transition(current: CampaignStatus, action: Transition): CampaignStatus {
  if (!from[action].includes(current)) {
    throw conflict(
      `Cannot ${action} a ${current} campaign: only ${from[action].join(' or ')} campaigns can be ${to[action]}.`,
      `Kampanjaa ei voi ${actionFi[action]} tilassa ${statusFi[current]}: se onnistuu vain tilassa ${from[action].map((s) => statusFi[s]).join(' tai ')}.`,
    );
  }
  return to[action];
}

// Stores can reply while the campaign is proposed, up to and including the reply-by day.
export function replyOpen(campaign: { status: CampaignStatus; reply_by: string }, today: string) {
  return campaign.status === 'proposed' && today <= campaign.reply_by;
}

export function checkCampaignDates(
  dates: { startsOn: string; endsOn: string; replyBy: string },
  today: string,
) {
  const problems: [string, string][] = [];
  if (dates.endsOn < dates.startsOn) problems.push(['the end date is before the start date', 'loppupäivä on ennen alkupäivää']);
  if (dates.replyBy >= dates.startsOn) {
    problems.push(['stores must reply before the campaign starts', 'kauppojen on vastattava ennen kampanjan alkua']);
  }
  if (dates.replyBy < today) problems.push(['the reply-by date has already passed', 'vastauspäivä on jo mennyt']);
  if (problems.length) {
    throw badRequest(
      `Check the dates: ${problems.map(([en]) => en).join('; ')}.`,
      `Tarkista päivämäärät: ${problems.map(([, fi]) => fi).join('; ')}.`,
    );
  }
}

// Reply deadlines are days in the stores' own time zone, not UTC days.
export function helsinkiDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Helsinki' }).format(now);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// GTIN-13 check digit: weights 1 and 3 alternate from the left over the first 12 digits.
export function gtinCheckDigit(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}
