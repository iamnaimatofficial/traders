import { Plus_Jakarta_Sans } from 'next/font/google';
import { getShop } from '@/data/catalogue';
import { cssColours } from '@/lib/palette';
import { publicSettings, settings } from '@/lib/settings';
import { rootMetadata } from '@/lib/seo';
import { KeepTabsTogether } from '@/stores/hydrated';
import { ShopAway } from '@/components/shop-away';
import { ShopProvider } from '@/components/shop-provider';
import { OfflineNotice } from '@/components/layout/notices';
import { SiteFooter } from '@/components/layout/site-footer';
import { SiteHeader } from '@/components/layout/site-header';
import { TopLine } from '@/components/layout/top-line';
import './globals.css';

const jakarta = Plus_Jakarta_Sans({ subsets: ['latin'], variable: '--font-jakarta' });

export const generateMetadata = async () => rootMetadata(await getShop());

export const generateViewport = async () => ({ themeColor: (await getShop()).palette.main, viewportFit: 'cover' });

const NOTICE = settings.pos ? 'This shop is not open yet. Please do not order.' : 'Test shop. Orders are not sent.';

export default async function RootLayout({ children, panel }) {
  const { products, minimumOrder, away, business, palette } = await getShop();
  return (
    <html lang="en" className={jakarta.variable} style={cssColours(palette)}>
      <body>
        <ShopProvider products={products} minimumOrder={minimumOrder} settings={{ ...publicSettings, call: business.phones[0]?.href ?? null }}>
          <a href="#main" className="sr-only z-50 rounded-control bg-white px-4 py-3 font-semibold focus:not-sr-only focus:fixed focus:top-3 focus:left-3">
            Skip to the page
          </a>
          <div className="flex min-h-dvh flex-col">
            {!settings.live && <aside aria-label="Notice" className="bg-yellow px-4 py-1.5 text-center text-[13px] leading-5 font-semibold">{NOTICE}</aside>}
            <OfflineNotice />
            {away ? (
              <ShopAway />
            ) : (
              <>
                <TopLine />
                <SiteHeader />
                {children}
                <SiteFooter />
              </>
            )}
          </div>
          {!away && panel}
          <KeepTabsTogether />
        </ShopProvider>
      </body>
    </html>
  );
}
