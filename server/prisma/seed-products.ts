import { Prisma } from '@prisma/client';
import { prisma } from '../src/config/prisma.js';
import { createProduct } from '../src/modules/products/product.service.js';
import { ensureDefaultUnits } from '../src/modules/units/unit.service.js';

/**
 * WOOW snack catalogue.
 *
 * A real product list, not demo data, so this is kept apart from `seed-prod.ts`
 * (which creates only the starting data an installation cannot work without)
 * and from `seed-dev.ts` (which fabricates trade for manual testing). It is the
 * one seed a shop may genuinely want and may equally skip, which is why it is
 * its own script. This script writes catalogue rows and
 * nothing else: no customers, no invoices, and — deliberately — no opening
 * stock. Inventing quantities would put figures on the dashboard and the stock
 * report that no delivery ever justified. Receive the real stock through Stock →
 * Record movement, or through a purchase, and the history will be true.
 *
 * Products are created through `createProduct`, the same service the API uses,
 * so every rule the screens enforce — SKU uniqueness and casing, a valid and
 * active category, a real base unit, decimal money — applies here too.
 *
 * Idempotent: a SKU that already exists is skipped, never overwritten, so the
 * script can be re-run after adding rows to the table below without touching
 * anything a shopkeeper has since edited.
 *
 *   npm run db:seed:products
 *   npm run db:seed:products -- --dry-run   # show what would be created
 */

/**
 * ⚠ ASSUMPTION — REPLACE WITH YOUR REAL COST PRICES.
 *
 * The source list gives retail prices only, but a product cannot be created
 * without a purchase price: it is what every profit figure in the system is
 * derived from. Rather than scatter invented numbers through the table, cost is
 * derived from one ratio, in one place, so it is a single edit to correct.
 *
 * Until it is corrected, the gross-profit report will be wrong by exactly the
 * difference between this ratio and your real trade margin. Nothing else is
 * affected — sales, stock and balances never read the purchase price.
 */
// Blank counts as absent, not as a choice: a Compose file or a CI secret that
// passes the variable through unset supplies "", and `??` would take that as a
// deliberate ratio of nothing — which parses as NaN and is rejected in main(),
// well after the operator has stopped wondering what they typed wrong.
const COST_RATIO =
  process.env.SEED_COST_RATIO === undefined || process.env.SEED_COST_RATIO.trim() === ''
    ? '0.8'
    : process.env.SEED_COST_RATIO;

/** Parsed once. An unparseable value becomes NaN and is rejected in main(). */
const ratio = new Prisma.Decimal(Number(COST_RATIO));

/** Every item here is a snack; the category is created if it is not already there. */
const CATEGORY = 'Snacks';

/** A packet is what the shop counts, sells and reorders. */
const BASE_UNIT = 'pkt';

interface ProductSpec {
  name: string;
  sku: string;
  /** Printed on the pack. Kept out of the name, which is reproduced verbatim. */
  pack: string;
  /** Retail price in rupees, as a decimal string — never a float. */
  retail: string;
  /** Anything the pack size or price line does not capture on its own. */
  note?: string;
}

const PRODUCTS: ProductSpec[] = [
  {
    name: 'Spicy Nimko',
    sku: 'WOOW-SN-001',
    pack: '14 g',
    retail: '10.00',
    // The source lists this one as a range — 14 g to 36 g at Rs. 10 to Rs. 30 —
    // under a single SKU. It is created at the entry size, because three sizes
    // are three products with three SKUs and only one was given. Add the larger
    // packs as their own rows when their SKUs are known.
    note: 'Available 14 g to 36 g (Rs. 10 to Rs. 30). This row is the 14 g pack.',
  },
  { name: 'Degi Papar', sku: 'WOOW-DP-002', pack: '14 g', retail: '10.00' },
  { name: 'Meri Slanty', sku: 'WOOW-MS-003', pack: '14 g', retail: '10.00' },
  { name: 'Mazay Ka Challa', sku: 'WOOW-MC-004', pack: '14 g', retail: '10.00' },
  { name: 'Rainbow Snacks', sku: 'WOOW-RS-005', pack: '14 g', retail: '10.00' },
  { name: 'Tandoori Kabab', sku: 'WOOW-TK-006', pack: '14 g', retail: '10.00' },
  { name: 'Karari Slim Sticks', sku: 'WOOW-KSS-007', pack: '14 g', retail: '10.00' },
  { name: 'Dum Biryani', sku: 'WOOW-DB-008', pack: '14 g', retail: '10.00' },
  { name: 'Sab Da Yaar 804', sku: 'WOOW-SDY-009', pack: '14 g', retail: '10.00' },
  { name: "Fish'O Bugles - Sweet & Spicy", sku: 'WOOW-FBS-010', pack: '14 g', retail: '10.00' },
  { name: "Fish'O Bugles - Simple Salty", sku: 'WOOW-FBS-011', pack: '14 g', retail: '10.00' },
  { name: "Fish'O Bugles - Very Veggie", sku: 'WOOW-FBV-012', pack: '14 g', retail: '10.00' },
  { name: 'Croakers - Chocolate', sku: 'WOOW-CC-013', pack: '20 g', retail: '20.00' },
  { name: 'Croakers - Strawberry', sku: 'WOOW-CS-014', pack: '20 g', retail: '20.00' },
  { name: 'Croakers - Orange', sku: 'WOOW-CO-015', pack: '20 g', retail: '20.00' },
  { name: '3 Idiots - Salad Maza', sku: 'WOOW-3I-016', pack: '26 g', retail: '20.00' },
  { name: 'De Mirchi Papar', sku: 'WOOW-DM-017', pack: '26 g', retail: '20.00' },
  { name: 'Spider-Man Slanty', sku: 'WOOW-SMS-018', pack: '26 g', retail: '20.00' },
  { name: 'Piyazzz French Onion Hoops', sku: 'WOOW-PFOH-019', pack: '26 g', retail: '20.00' },
];

/**
 * Retail × ratio, to two decimals.
 *
 * `Prisma.Decimal` rather than float arithmetic, like every other money path in
 * this codebase: `20 * 0.8` happens to be exact, but plenty of ratio-and-price
 * pairs are not, and a cost price that arrives as 15.999999999 is a bug waiting
 * to surface in a profit report.
 */
function costFrom(retail: string): string {
  return new Prisma.Decimal(retail).mul(ratio).toDecimalPlaces(2).toFixed(2);
}

function describe(spec: ProductSpec): string {
  return [`${spec.pack} pack.`, spec.note].filter(Boolean).join(' ');
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');

  if (!ratio.isFinite() || ratio.lte(0) || ratio.gt(1)) {
    throw new Error(`SEED_COST_RATIO must be greater than 0 and at most 1; received "${COST_RATIO}".`);
  }

  // Duplicate SKUs in the table below would fail one at a time, halfway through
  // a run. Catching it here reports every clash at once, before anything is
  // written.
  const seen = new Map<string, string>();
  const clashes: string[] = [];
  for (const spec of PRODUCTS) {
    const sku = spec.sku.toUpperCase();
    const first = seen.get(sku);
    if (first) clashes.push(`${sku} is used by both "${first}" and "${spec.name}"`);
    else seen.set(sku, spec.name);
  }
  if (clashes.length > 0) throw new Error(`Duplicate SKUs in the seed list:\n  ${clashes.join('\n  ')}`);

  console.log(`Cost prices are ${ratio.mul(100).toDecimalPlaces(2).toString()}% of retail (SEED_COST_RATIO). Correct them before relying on profit figures.`);

  const existing = new Set(
    (
      await prisma.product.findMany({
        where: { sku: { in: [...seen.keys()] } },
        select: { sku: true },
      })
    ).map((row) => row.sku),
  );

  const pending = PRODUCTS.filter((spec) => !existing.has(spec.sku.toUpperCase()));

  if (dryRun) {
    console.log(`\nDry run — nothing was written.\n`);
    for (const spec of pending) {
      console.log(`  + ${spec.sku.padEnd(15)} ${spec.name.padEnd(32)} ${spec.pack.padEnd(6)} cost ${costFrom(spec.retail).padStart(6)}  retail ${spec.retail}`);
    }
    console.log(`\n${pending.length} to create, ${existing.size} already present.`);
    return;
  }

  await ensureDefaultUnits();

  // The category must exist and be active before a product can reference it.
  // Reactivated if it was switched off, because the products below need it.
  const category = await prisma.category.upsert({
    where: { name: CATEGORY },
    update: { active: true },
    create: { name: CATEGORY, description: 'Crisps, namkeen and packaged snacks.', active: true },
    select: { id: true },
  });

  let created = 0;
  for (const spec of pending) {
    await createProduct({
      name: spec.name,
      sku: spec.sku,
      barcode: null,
      categoryId: category.id,
      unit: BASE_UNIT,
      units: [],
      purchasePrice: costFrom(spec.retail),
      sellingPrice: spec.retail,
      wholesalePrice: null,
      // Left at 0 so each product falls back to the business-wide low-stock
      // threshold rather than a number invented here.
      minimumStock: '0',
      description: describe(spec),
      active: true,
    });
    created += 1;
    console.log(`  + ${spec.sku}  ${spec.name}`);
  }

  console.log(
    `\nCreated ${created} product(s) in "${CATEGORY}".` +
      (existing.size > 0 ? ` Skipped ${existing.size} already present.` : '') +
      `\nEvery product starts at zero stock — record the real quantities from Stock → Record movement.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error('Product seed failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
