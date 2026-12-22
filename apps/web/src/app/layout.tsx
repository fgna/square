import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import { ThemeProvider } from '@/lib/theme-provider';
import { loadCommunityTheme } from '@/lib/community-theme.server';
import { QueryProvider } from '@/components/providers/query-provider';
import { Toaster } from '@/components/ui/toast';
import { CookieBanner } from '@/components/gdpr/cookie-banner';
import { OfflineWorker } from '@/components/providers/offline-worker';
import { getServerBranding } from '@/lib/server-branding';
import './globals.css';

// The font files are part of the repository: neither visitors' browsers nor the
// build contact Google (LG München, 3 O 17493/20; the download also failed at random, #83).
const inter = localFont({
  src: '../fonts/inter/inter-latin-wght-normal.woff2',
  weight: '300 700',
  display: 'swap',
  variable: '--font-inter',
  declarations: [{ prop: 'unicode-range', value: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD' }],
});
// Letters of other Latin alphabets, such as ł or ş. Only loaded when a page shows one.
const interExtended = localFont({
  src: '../fonts/inter/inter-latin-ext-wght-normal.woff2',
  weight: '300 700',
  display: 'swap',
  preload: false,
  adjustFontFallback: false,
  variable: '--font-inter-extended',
  declarations: [{ prop: 'unicode-range', value: 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF' }],
});

// Tab title and home-screen name follow the name set in Admin → Settings.
export async function generateMetadata(): Promise<Metadata> {
  const { platformName } = await getServerBranding();
  return {
    title: {
      default: platformName,
      template: `%s | ${platformName}`,
    },
    description: 'A premium community and learning platform',
    applicationName: platformName,
    manifest: '/manifest.webmanifest',
    appleWebApp: { capable: true, title: platformName, statusBarStyle: 'black-translucent' },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#090d16',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const messages = await getMessages();
  const communityTheme = loadCommunityTheme();

  return (
    <html lang={locale} className={`${inter.variable} ${interExtended.variable}`} suppressHydrationWarning>
      <body>
        <NextIntlClientProvider messages={messages}>
          <QueryProvider>
            <ThemeProvider communityTheme={communityTheme}>
              {children}
              <Toaster />
              <CookieBanner />
              <OfflineWorker />
            </ThemeProvider>
          </QueryProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
