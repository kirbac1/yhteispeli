import { describe, expect, it } from 'vitest';
import { hasData, resetData } from '../src/seed';
import { useTestApp } from './helpers';

const t = useTestApp();

// The deploy runs "seed --if-empty" on every release: it must fill only a new, empty database.
describe('seeding on deploy', () => {
  it('sees data once seeded and none after a reset', async () => {
    expect(await hasData(t.db)).toBe(true);
    await resetData(t.db);
    expect(await hasData(t.db)).toBe(false);
  });
});
