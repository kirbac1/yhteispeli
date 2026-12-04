import type { MetadataRoute } from 'next';

// Lets phones install the web app from the browser ("Install app" / "Add to Home screen"), which
// covers Android without a store build. Browsers offer it once the site is served over HTTPS.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Yhteispeli',
    short_name: 'Yhteispeli',
    description:
      'Kauppojen ja tavarantoimittajien yhteinen kampanjasuunnittelu · Joint campaign planning for stores and suppliers (portfolio project, made-up data).',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    // White like the sticky header, so the installed app's status bar runs into it.
    theme_color: '#ffffff',
    background_color: '#faf8f5',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      // The mark sits inside the central circle that launchers keep when they crop to their own shape.
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
