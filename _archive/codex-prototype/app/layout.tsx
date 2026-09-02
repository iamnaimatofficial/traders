import type { Metadata } from 'next';
import { Manrope } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/providers';

const manrope = Manrope({
  variable: '--font-manrope',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:5175'),
  title: 'Naimat Traders — Store Management',
  description: 'Sales, stock, customers, suppliers, payments, and reports in one reliable workspace.',
  openGraph: { title: 'Naimat Traders', description: 'Store management, made reliable.', images: ['/og.png'] },
  twitter: { card: 'summary_large_image', title: 'Naimat Traders', description: 'Store management, made reliable.', images: ['/og.png'] },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${manrope.variable} antialiased`}><Providers>{children}</Providers></body>
    </html>
  );
}
