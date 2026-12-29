import type { Prisma } from '@prisma/client';
import { logger } from '../../config/logger.js';
import { prisma } from '../../config/prisma.js';
import { conflict, unprocessable } from '../../utils/app-error.js';
import { localDateKey } from '../../utils/date-range.js';
import { decimalToString } from '../../utils/numeric.js';
import { offerPicture } from '../storage/r2-usage.js';
import { IMAGE_TYPES, releaseStored, storeFile, uploadsEnabled } from '../storage/storage.service.js';
import { designSchema } from './shop-design.schema.js';
import type { Design, DesignItem, Look } from './shop-design.schema.js';

/** The one row. */
const ID = 1;
/** Under what the hosting accepts in one request, which is 4.5 MB. */
export const PICTURE_MAX_BYTES = 4 * 1024 * 1024;
/** An unused picture is left alone this long: somebody may still be about to publish it. */
const UNUSED_MS = 24 * 3_600_000;

const CHANGED = 'Somebody else published the shop banners while you were changing them. Reload to see theirs, then make your change again.';

const OWN_LOOK: Look = { main: '#10273A', second: '#F5C542', about: '' };

export interface DesignView {
  /** 0 while nothing has been published. */
  version: number;
  content: Design & { look: Look };
  updatedAt: Date | null;
  updatedBy: string | null;
  /** The date in the shop's time zone, which is what the first and last days go by. */
  today: string;
  uploadsEnabled: boolean;
}

const picturesOf = ({ banners, posters }: Design): string[] =>
  [...banners, ...posters].flatMap(({ picture, phonePicture }) => [picture, phonePicture]).filter((url): url is string => url !== null);

/** Null for a design this program cannot read, such as one from an older version of it. */
function readable(content: unknown): Design | null {
  const read = designSchema.safeParse(content);
  if (!read.success) logger.warn({ issues: read.error.issues.slice(0, 5) }, 'The published shop design cannot be read');
  return read.success ? read.data : null;
}

const businessOf = () =>
  prisma.business.findFirst({ select: { id: true, timezone: true, onlineMinimumOrder: true }, orderBy: { createdAt: 'asc' } });

const todayIn = (timezone = 'Asia/Karachi') => localDateKey(new Date(), timezone);

/** What the owner starts from. It says what the shop's own top line says until something is published. */
function starter(minimumOrder: Prisma.Decimal | undefined): Design {
  const smallest = minimumOrder?.gt(0) ? ` Smallest order Rs ${decimalToString(minimumOrder).replace(/\B(?=(\d{3})+(?!\d))/, ',')}.` : '';
  return { line: { on: true, text: `Cash on delivery.${smallest}`, pos: 'left', bg: '#10273A', ink: 'auto' }, banners: [], posters: [] };
}

export async function getDesign(): Promise<DesignView> {
  const [business, row] = await Promise.all([
    businessOf(),
    prisma.shopDesign.findUnique({ where: { id: ID }, include: { updatedBy: { select: { name: true } } } }),
  ]);
  const content = (row && readable(row.content)) ?? starter(business?.onlineMinimumOrder);
  return {
    version: row?.version ?? 0,
    content: { ...content, look: content.look ?? OWN_LOOK },
    updatedAt: row?.updatedAt ?? null,
    updatedBy: row?.updatedBy?.name ?? null,
    today: todayIn(business?.timezone),
    uploadsEnabled: uploadsEnabled(),
  };
}

/** Replaces the whole design, but only over the version the person was looking at. */
export async function publishDesign(userId: string, version: number, sent: Design): Promise<DesignView> {
  const shown = [...new Set(picturesOf(sent))];
  if ((await prisma.shopPicture.count({ where: { url: { in: shown } } })) !== shown.length) {
    throw unprocessable('One of the pictures is no longer here. Choose it again.');
  }

  const before = await prisma.shopDesign.findUnique({ where: { id: ID }, select: { content: true } });
  const previous = before && designSchema.safeParse(before.content);
  // A page opened before the shop had colours knows nothing of them, and must not reset them.
  const content: Design = { ...sent, look: sent.look ?? previous?.data?.look };
  const saved =
    version === 0
      ? await prisma.shopDesign.createMany({ data: { id: ID, content, updatedById: userId }, skipDuplicates: true })
      : await prisma.shopDesign.updateMany({ where: { id: ID, version }, data: { content, updatedById: userId, version: { increment: 1 } } });
  if (saved.count === 0) throw conflict(CHANGED);

  logger.info({ userId, version: version + 1 }, 'Shop design published');
  // The design before this one is still on pages customers have open.
  await removeUnusedPictures([...shown, ...(previous?.success ? picturesOf(previous.data) : [])]);
  return getDesign();
}

/** Never fails the publish it follows: a picture left behind costs less than a banner lost. */
async function removeUnusedPictures(used: string[]): Promise<void> {
  try {
    const business = await businessOf();
    const unused = { url: { notIn: used }, createdAt: { lt: new Date(Date.now() - UNUSED_MS) } };
    for (const { id, url, key } of await prisma.shopPicture.findMany({ where: unused })) {
      const gone = await prisma.shopPicture.deleteMany({ where: { id, ...unused } });
      if (gone.count > 0 && business) await releaseStored('banners', business.id, { url, key });
    }
  } catch (error) {
    logger.warn({ err: error }, 'Could not remove unused banner pictures');
  }
}

export async function addPicture(file: { buffer: Buffer; mimetype: string }): Promise<{ url: string }> {
  const business = await businessOf();
  if (!business) throw unprocessable('Finish setting up the business first.');
  const stored = await storeFile({
    bucket: 'banners',
    ownerId: business.id,
    buffer: file.buffer,
    mimeType: file.mimetype,
    maxBytes: PICTURE_MAX_BYTES,
    allowedTypes: IMAGE_TYPES,
  });
  // The same picture uploaded again has the same address on R2, and starts its day anew.
  await prisma.shopPicture.upsert({
    where: { url: stored.url },
    create: { url: stored.url, key: stored.objectKey },
    update: { createdAt: new Date() },
  });
  return { url: stored.url };
}

export type ShopItem = Omit<DesignItem, 'on' | 'from' | 'until'>;

/** What the online shop is told: only what is on today, with nothing on it that customers cannot open or buy. */
export interface PublishedDesign {
  look: Look;
  line: Omit<Design['line'], 'on'> | null;
  banners: ShopItem[];
  posters: ShopItem[];
}

export async function publishedDesign(
  timezone: string | undefined,
  inShop: { categories: ReadonlySet<string>; products: ReadonlySet<string>; canBeBought: ReadonlySet<string> },
): Promise<PublishedDesign | null> {
  // The shop must stay open without its banners, also while the program is newer than the database.
  const row = await prisma.shopDesign.findUnique({ where: { id: ID }, select: { content: true } }).catch((error: unknown) => {
    logger.error({ err: error }, 'The shop design could not be read');
    return null;
  });
  const design = row && readable(row.content);
  if (!design) return null;

  const today = todayIn(timezone);
  const canOpen = ({ to, id }: DesignItem['opens']) =>
    to === 'category' ? inShop.categories.has(id ?? '') : to === 'product' ? inShop.products.has(id ?? '') : true;
  const onToday = (items: DesignItem[]): ShopItem[] =>
    items.flatMap(({ on, from, until, ...item }) => {
      if (!on || (from && today < from) || (until && today > until)) return [];
      const products = item.style === 'products' ? item.products.filter((id) => inShop.canBeBought.has(id)) : [];
      const picture = item.style === 'picture' ? offerPicture(item.picture) : null;
      if ((item.style === 'products' && products.length === 0) || (item.style === 'picture' && !picture)) return [];
      return [
        {
          ...item,
          opens: canOpen(item.opens) ? item.opens : { to: 'products' as const, id: null },
          products,
          picture,
          phonePicture: picture && offerPicture(item.phonePicture),
        },
      ];
    });
  const { on, ...line } = design.line;
  return { look: design.look ?? OWN_LOOK, line: on ? line : null, banners: onToday(design.banners), posters: onToday(design.posters) };
}
