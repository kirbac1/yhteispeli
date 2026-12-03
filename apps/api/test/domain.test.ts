import { describe, expect, it } from 'vitest';
import { readConfig } from '../src/config';
import { addDays, checkCampaignDates, gtinCheckDigit, helsinkiDate, replyOpen, transition } from '../src/domain';

describe('campaign status', () => {
  it('moves draft → proposed → confirmed', () => {
    expect(transition('draft', 'propose')).toBe('proposed');
    expect(transition('proposed', 'confirm')).toBe('confirmed');
  });

  it('cancels drafts and proposed campaigns', () => {
    expect(transition('draft', 'cancel')).toBe('cancelled');
    expect(transition('proposed', 'cancel')).toBe('cancelled');
  });

  it.each([
    ['draft', 'confirm'],
    ['proposed', 'propose'],
    ['confirmed', 'cancel'],
    ['confirmed', 'propose'],
    ['cancelled', 'propose'],
    ['cancelled', 'confirm'],
  ] as const)('refuses %s → %s with a 409 that says what is allowed', (status, action) => {
    expect(() => transition(status, action)).toThrow(expect.objectContaining({ status: 409 }));
    expect(() => transition(status, action)).toThrow(/only .* campaigns can be/);
  });
});

describe('reply window', () => {
  it('is open while proposed, up to and including the reply-by day', () => {
    expect(replyOpen({ status: 'proposed', reply_by: '2027-03-05' }, '2027-03-05')).toBe(true);
    expect(replyOpen({ status: 'proposed', reply_by: '2027-03-05' }, '2027-03-06')).toBe(false);
  });

  it('is closed once the campaign is no longer proposed', () => {
    expect(replyOpen({ status: 'confirmed', reply_by: '2027-03-05' }, '2027-03-01')).toBe(false);
    expect(replyOpen({ status: 'draft', reply_by: '2027-03-05' }, '2027-03-01')).toBe(false);
  });
});

describe('campaign dates', () => {
  const today = '2027-03-01';

  it('accepts reply-by today, before a start that is before the end', () => {
    expect(() => checkCampaignDates({ replyBy: today, startsOn: '2027-03-10', endsOn: '2027-03-10' }, today)).not.toThrow();
  });

  it('lists every problem at once', () => {
    expect(() =>
      checkCampaignDates({ replyBy: '2027-02-01', startsOn: '2027-01-10', endsOn: '2027-01-05' }, today),
    ).toThrow(/end date is before the start date; stores must reply before the campaign starts; the reply-by date has already passed/);
  });
});

describe('dates and numbers', () => {
  it('uses the Helsinki day, not the UTC day', () => {
    // 23:30 UTC on 1 March is already 2 March in Helsinki (UTC+2 in winter).
    expect(helsinkiDate(new Date('2027-03-01T23:30:00Z'))).toBe('2027-03-02');
  });

  it('adds days across month ends and the spring clock change', () => {
    expect(addDays('2027-02-27', 3)).toBe('2027-03-02');
    expect(addDays('2027-03-27', 2)).toBe('2027-03-29');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('computes GTIN-13 check digits', () => {
    expect(gtinCheckDigit('400638133393')).toBe(1); // 4006381333931, a common worked example
    expect(gtinCheckDigit('200000000001')).toBe(5);
  });
});

describe('config', () => {
  const base = { DATABASE_URL: 'postgres://x', DEV_AUTH: '1', DEV_AUTH_SECRET: 'sixteen-chars-ok' };

  it('reads a valid local config', () => {
    expect(readConfig(base)).toEqual({
      databaseUrl: 'postgres://x',
      devAuthSecret: 'sixteen-chars-ok',
      entra: null,
      host: '127.0.0.1',
      port: 4000,
    });
  });

  it('allows the dev sign-in in production only for a declared public demo', () => {
    expect(readConfig({ ...base, NODE_ENV: 'production', PUBLIC_DEMO: '1', HOST: '0.0.0.0' }).host).toBe('0.0.0.0');
  });

  it.each([
    [{ ...base, DATABASE_URL: undefined }, /DATABASE_URL is not set/],
    [{ ...base, NODE_ENV: 'production' }, /also needs PUBLIC_DEMO=1/],
    [{ ...base, DEV_AUTH: undefined }, /No sign-in method is configured/],
    [{ ...base, DEV_AUTH_SECRET: 'short' }, /at least 16 characters/],
    [{ ...base, PORT: 'eighty' }, /PORT must be a number/],
  ])('fails loudly on a bad setting (%#)', (env, message) => {
    expect(() => readConfig(env)).toThrow(message);
  });
});
