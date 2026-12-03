'use client';

// The app's language: Finnish or English. The choice is remembered in this browser;
// before anyone chooses, the browser's own languages decide.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { permissionTexts, roleLabels, type Lang } from '@yhteispeli/contracts';
import { dictionaries, type Messages } from './messages';

const KEY = 'yhteispeli.lang';

// Read by code outside React (number formats, the API client), kept in step with the provider.
let current: Lang = 'fi';
export const currentLang = (): Lang => current;

function preferred(): Lang {
  const saved = localStorage.getItem(KEY);
  if (saved === 'fi' || saved === 'en') return saved;
  return navigator.languages.some((l) => l.toLowerCase().startsWith('fi')) ? 'fi' : 'en';
}

const LangContext = createContext<{ lang: Lang; setLang: (lang: Lang) => void }>({ lang: current, setLang: () => {} });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setState] = useState<Lang>(current);

  function apply(next: Lang) {
    current = next;
    document.documentElement.lang = next;
    setState(next);
  }

  // The server renders Finnish; the browser switches after the first render, so the two match.
  useEffect(() => apply(preferred()), []);

  const setLang = (next: Lang) => {
    localStorage.setItem(KEY, next);
    apply(next);
  };
  return <LangContext.Provider value={{ lang, setLang }}>{children}</LangContext.Provider>;
}

export const useLang = () => useContext(LangContext);

export function useT(): Messages & { roles: (typeof roleLabels)[Lang]; permissions: (typeof permissionTexts)[Lang] } {
  const { lang } = useLang();
  return { ...dictionaries[lang], roles: roleLabels[lang], permissions: permissionTexts[lang] };
}

export function LanguageSwitch() {
  const { lang, setLang } = useLang();
  const t = useT();
  return (
    <div className="lang-switch" role="group" aria-label={t.common.language}>
      {(['fi', 'en'] as const).map((l) => (
        <button key={l} type="button" aria-pressed={lang === l} lang={l} onClick={() => setLang(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
