import type { Metadata, Viewport } from 'next';
import { Toaster } from 'sonner';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'VibeRoom — совместный просмотр видео по любой ссылке',
    template: '%s — VibeRoom',
  },
  description:
    'Смотрите видео вместе с друзьями: вставьте ссылку на YouTube, TikTok, VK, Rutube, Twitch или прямой файл — VibeRoom найдёт видео и синхронизирует просмотр.',
  applicationName: 'VibeRoom',
  icons: { icon: '/icon.svg' },
  appleWebApp: { capable: true, statusBarStyle: 'black-translucent', title: 'VibeRoom' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  themeColor: '#07070c',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru" className="dark">
      <body className="min-h-dvh bg-[#07070c] font-sans text-white">
        {children}
        <Toaster
          theme="dark"
          position="top-center"
          richColors
          toastOptions={{
            style: {
              background: '#12121d',
              border: '1px solid rgba(255,255,255,0.1)',
              color: '#fff',
            },
          }}
        />
      </body>
    </html>
  );
}
