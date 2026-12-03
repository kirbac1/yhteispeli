import type { Lang } from '@yhteispeli/contracts';

// A message in both languages the apps speak. Every error a person can see has both, so a
// missing translation is a type error, not an English sentence in a Finnish screen.
export type Text = Record<Lang, string>;

// An error the caller can act on: the status and message go back to the client as is, in
// the language the request asked for.
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly text: Text,
  ) {
    super(text.en);
  }
}

export const badRequest = (en: string, fi: string) => new AppError(400, 'invalid_request', { en, fi });
export const unauthorized = (en: string, fi: string) => new AppError(401, 'unauthorized', { en, fi });
export const forbidden = (en: string, fi: string) => new AppError(403, 'forbidden', { en, fi });
export const notFound = (en: string, fi: string) => new AppError(404, 'not_found', { en, fi });
export const conflict = (en: string, fi: string) => new AppError(409, 'conflict', { en, fi });

// The language of the answer, from Accept-Language: the first of Finnish or English the
// caller prefers, English when it names neither.
export function langOf(header: string | string[] | undefined): Lang {
  const ranked = [header ?? ''].flat().join(',').split(',').map((part, i) => {
    const [tag = '', ...params] = part.trim().toLowerCase().split(';');
    const q = Number(params.find((p) => p.trim().startsWith('q='))?.split('=')[1] ?? 1);
    return { lang: tag.split('-')[0], q: Number.isFinite(q) ? q : 0, i };
  });
  ranked.sort((a, b) => b.q - a.q || a.i - b.i);
  const hit = ranked.find((r) => r.q > 0 && (r.lang === 'fi' || r.lang === 'en'));
  return hit?.lang === 'fi' ? 'fi' : 'en';
}

// Calendar days as Finns write them: 8.12.2026.
export const finnishDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}.${Number(m)}.${y}`;
};
