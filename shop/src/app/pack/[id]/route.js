import { cutOut } from '@/lib/cut-out';
import { mark } from '@/lib/pack-picture';
import { getProducts } from '@/data/catalogue';

const LARGEST_PHOTO = 12_000_000;
/** The address holds the picture's own name, so another picture has another address and this one can be kept for good. */
const FOR_GOOD = 'public, max-age=31536000, s-maxage=31536000, immutable';

/** A product's photo without the white around the pack, for the banners. Only photos of products are read, so nobody can send this to another address. */
export async function GET(request, { params }) {
  const { id } = await params;
  const image = (await getProducts()).find((product) => product.id === id)?.image;
  if (!image?.startsWith('http')) return new Response(null, { status: 404 });
  const asItIs = () => new Response(null, { status: 302, headers: { Location: image, 'Cache-Control': 'public, max-age=60, s-maxage=60' } });
  // Another mark is made up, or from just before or after the photo was changed. That is not worth the work, or keeping for good.
  if (new URL(request.url).searchParams.get('v') !== mark(image)) return asItIs();
  try {
    const answer = await fetch(image, { signal: AbortSignal.timeout(8000), redirect: 'error' });
    const photo = answer.ok ? await answer.arrayBuffer() : null;
    if (!photo || photo.byteLength > LARGEST_PHOTO) throw new Error(`status ${answer.status}`);
    return new Response(await cutOut(Buffer.from(photo)), { headers: { 'Content-Type': 'image/webp', 'Cache-Control': FOR_GOOD, 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) {
    console.error('A photo could not be cut out, so it is shown as it is:', id, error.message);
    return asItIs();
  }
}
