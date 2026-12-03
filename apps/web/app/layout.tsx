import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { LanguageProvider } from '../lib/i18n';
import './globals.css';

export const metadata: Metadata = {
  title: 'Yhteispeli',
  description:
    'Kauppojen ja tavarantoimittajien yhteinen kampanjasuunnittelu · Joint campaign planning for stores and suppliers (portfolio project, made-up data).',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fi">
      <body>
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}
