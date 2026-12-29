/* eslint-disable @next/next/no-img-element -- drawn into a picture on the server, never sent to a browser */
import { describeShop } from '@/lib/about';
import { initialsOf } from '@/lib/business';

/** The font here has Latin letters only, and draws Urdu wrong. */
const canWrite = (text) => /^[\p{Script=Latin}\p{Script=Common}]+$/u.test(text);

/** For a name that cannot be written here. */
const Bag = ({ size }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M16 10a4 4 0 0 1-8 0M3.1 6h17.8M3.4 5.5A2 2 0 0 0 3 6.7V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.7a2 2 0 0 0-.4-1.2l-2-2.7A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z" />
  </svg>
);

const Letters = ({ business, palette, size, back }) => (
  <div style={{ width: size, height: size, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: size * 0.06, background: back, borderRadius: size * 0.12 }}>
    {canWrite(initialsOf(business.name)) ? (
      <div style={{ display: 'flex', color: '#FFFFFF', fontSize: size * 0.46, lineHeight: 1 }}>{initialsOf(business.name)}</div>
    ) : (
      <Bag size={size * 0.46} />
    )}
    <div style={{ width: size * 0.6, height: size * 0.09, background: palette.second }} />
  </div>
);

export const iconDrawing = (shop, size) => <Letters {...shop} size={size} back={shop.palette.main} />;

/** The name and what the shop sells, above a shelf with some of its packs. `mark` is the logo, or null. */
export function shareDrawing({ shop, mark, packs }) {
  const { business, palette } = shop;
  const about = describeShop(shop);
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: palette.main, color: '#FFFFFF' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 26, padding: '56px 72px 0' }}>
        {mark ? (
          <div style={{ display: 'flex', alignSelf: 'flex-start', padding: 14, background: '#FFFFFF', borderRadius: 10 }}>
            <img {...mark} alt="" />
          </div>
        ) : (
          <Letters {...shop} size={96} back={palette.blue} />
        )}
        <div style={{ display: 'flex', fontSize: business.name.length > 28 ? 52 : 68, lineHeight: 1.1 }}>{canWrite(business.name) ? business.name : 'Order online'}</div>
        {canWrite(about) && <div style={{ display: 'flex', fontSize: 30, lineHeight: 1.35, color: palette.onMain }}>{about}</div>}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', justifyContent: 'space-around', alignItems: 'flex-end', padding: '0 60px' }}>
          {packs.map((pack, index) => (
            <img key={index} {...pack} alt="" />
          ))}
        </div>
        <div style={{ display: 'flex', height: 36, background: palette.second }} />
      </div>
    </div>
  );
}
