import { PaymentPartyType, RouteDay, StockMovementType } from '@prisma/client';
import { prisma } from '../src/config/prisma.js';
import { env } from '../src/config/env.js';
import { APP_NAME } from '../src/config/brand.js';
import { hashPassword } from '../src/modules/auth/auth.service.js';
import { createCustomer } from '../src/modules/customers/customer.service.js';
import { createSupplier } from '../src/modules/suppliers/supplier.service.js';
import { createProduct } from '../src/modules/products/product.service.js';
import { ensureSystemRoles } from '../src/modules/roles/role.service.js';
import { ensureDefaultUnits } from '../src/modules/units/unit.service.js';
import { recordManualMovement } from '../src/modules/stock/stock.service.js';
import { createInvoice } from '../src/modules/invoices/invoice.service.js';
import { recordPayment } from '../src/modules/payments/payment.service.js';
import { createAdjustment } from '../src/modules/credits/credit.service.js';
import { createExpense } from '../src/modules/expenses/expense.service.js';
import { ensureDefaultExpenseCategories } from '../src/modules/expenses/expense-category.service.js';

/**
 * Development seed — fabricated trade, for manual testing.
 *
 * This is the counterpart to `seed-prod.ts`, and the split is the point. The
 * production seed installs starting data and nothing else; everything invented
 * lives here: customers, suppliers, a product catalogue, stock movements,
 * sales, payments, credit adjustments and expenses.
 *
 * Everything is created by calling the same services the API calls, never by
 * inserting rows directly. That matters: a sale seeded this way really does
 * deduct stock, write movements and post ledger entries, so the dashboards and
 * reports you are about to look at are showing genuinely consistent data rather
 * than a hand-built illusion.
 *
 * It refuses to run against production, and refuses to run on a database that
 * already holds business records — so it can never quietly double a shop's
 * real figures.
 *
 *   npm run db:seed:dev
 *   npm run db:seed:dev -- --force   # wipe existing demo data first
 */

const FORCE = process.argv.includes('--force');

const ADMIN = { name: 'System Administrator', email: 'admin@naimat.local', password: 'ChangeMe123!' };
const STAFF = { name: 'Sara Iqbal', email: 'sara@naimat.local', password: 'ChangeMe123!' };
const BOOKER = { name: 'Imran Yousaf', email: 'imran@naimat.local', password: 'ChangeMe123!' };

/** Dates spread over the last few weeks so reports and charts have a shape. */
function daysAgo(days: number): Date {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(10, 30, 0, 0);
  return date;
}

async function main(): Promise<void> {
  if (env.isProduction) {
    throw new Error('Refusing to seed demo data into a production database.');
  }

  const existingInvoices = await prisma.invoice.count();
  const existingCustomers = await prisma.customer.count();

  if ((existingInvoices > 0 || existingCustomers > 0) && !FORCE) {
    console.error(
      `This database already holds ${existingCustomers} customer(s) and ${existingInvoices} invoice(s).\n` +
        'Re-run with --force to clear them first, or use `npm run db:clean`.',
    );
    process.exitCode = 1;
    return;
  }

  if (FORCE) {
    console.log('Clearing existing data…');
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        "CustomerTransaction", "SupplierTransaction", "StockTransaction",
        "InvoiceItem", "Invoice", "Payment", "Expense", "ExpenseCategory",
        "ProductUnit", "Product", "Unit", "Category", "Customer", "CustomerType",
        "UserRoute", "RecoveryArea", "Supplier",
        "Business", "User", "RolePermission", "Role"
      RESTART IDENTITY CASCADE
    `);
  }

  // --- Roles, users and business ------------------------------------------
  // Roles come first: a user cannot exist without one.
  await ensureSystemRoles();
  const roleBySlug = new Map(
    (await prisma.role.findMany({ select: { id: true, slug: true } })).map((role) => [role.slug, role.id]),
  );
  const roleId = (slug: string): string => {
    const id = roleBySlug.get(slug);
    if (!id) throw new Error(`The "${slug}" role is missing; the migration should have created it.`);
    return id;
  };

  const admin = await prisma.user.create({
    data: { name: ADMIN.name, email: ADMIN.email, passwordHash: await hashPassword(ADMIN.password), roleId: roleId('administrator') },
    select: { id: true },
  });
  const staff = await prisma.user.create({
    data: { name: STAFF.name, email: STAFF.email, passwordHash: await hashPassword(STAFF.password), roleId: roleId('staff') },
    select: { id: true },
  });
  // A field salesman, so the order-booker path is visible in the demo without
  // anyone having to construct it.
  const booker = await prisma.user.create({
    data: {
      name: BOOKER.name,
      email: BOOKER.email,
      passwordHash: await hashPassword(BOOKER.password),
      roleId: roleId('order-booker'),
    },
    select: { id: true },
  });

  await prisma.business.create({
    data: {
      name: APP_NAME,
      address: '12 Market Road, Lahore',
      // Two lines, so the demo letterhead shows the list rather than a single
      // number — which is what the invoice actually prints now.
      phones: {
        create: [
          { label: 'Shop', number: '+92 42 35700001', sortOrder: 0 },
          { label: 'Owner', number: '+92 300 1234567', sortOrder: 1 },
        ],
      },
      invoicePrefix: 'NT-',
      currency: 'PKR',
      defaultPaymentMethod: 'Cash',
      lowStockThreshold: '5',
    },
  });

  const [regular, wholesale] = await Promise.all([
    prisma.customerType.create({ data: { name: 'Regular' }, select: { id: true } }),
    prisma.customerType.create({ data: { name: 'Wholesale' }, select: { id: true } }),
  ]);
  console.log('Created users, business settings and customer types.');

  // --- Categories --------------------------------------------------------
  const categories = await Promise.all(
    [
      { name: 'Grains & Pulses', description: 'Rice, flour, lentils' },
      { name: 'Dairy', description: 'Milk, butter, yoghurt' },
      { name: 'Beverages', description: 'Tea, soft drinks, water' },
      { name: 'Household', description: 'Cleaning and paper goods' },
    ].map((data) => prisma.category.create({ data, select: { id: true, name: true } })),
  );
  const categoryByName = new Map(categories.map((category) => [category.name, category.id]));
  console.log(`Created ${categories.length} categories.`);

  // --- Products ----------------------------------------------------------
  const productSpecs = [
    { name: 'Basmati Rice 5kg', sku: 'RICE-BAS-5', category: 'Grains & Pulses', unit: 'bag', purchase: '1850', selling: '2200', wholesale: '2050', minimum: '10', opening: '120' },
    { name: 'Wheat Flour 10kg', sku: 'FLOUR-10', category: 'Grains & Pulses', unit: 'bag', purchase: '1150', selling: '1400', wholesale: '1300', minimum: '15', opening: '80' },
    { name: 'Red Lentils 1kg', sku: 'DAAL-MSR-1', category: 'Grains & Pulses', unit: 'pkt', purchase: '260', selling: '320', wholesale: null, minimum: '25', opening: '200' },
    { name: 'Full Cream Milk 1L', sku: 'MILK-FC-1', category: 'Dairy', unit: 'pkt', purchase: '210', selling: '250', wholesale: null, minimum: '40', opening: '150' },
    { name: 'Butter 500g', sku: 'BUTTER-500', category: 'Dairy', unit: 'pkt', purchase: '780', selling: '950', wholesale: null, minimum: '10', opening: '35' },
    { name: 'Tea Leaves 900g', sku: 'TEA-900', category: 'Beverages', unit: 'pkt', purchase: '1420', selling: '1750', wholesale: '1620', minimum: '8', opening: '60' },
    { name: 'Mineral Water 1.5L', sku: 'WATER-15', category: 'Beverages', unit: 'btl', purchase: '55', selling: '80', wholesale: null, minimum: '60', opening: '240' },
    // Deliberately left low and empty so the low-stock and out-of-stock states
    // are visible without anyone having to construct them.
    { name: 'Cooking Oil 5L', sku: 'OIL-5L', category: 'Household', unit: 'can', purchase: '3100', selling: '3600', wholesale: '3400', minimum: '12', opening: '6' },
    { name: 'Dishwash Liquid 1L', sku: 'DISH-1L', category: 'Household', unit: 'btl', purchase: '290', selling: '380', wholesale: null, minimum: '10', opening: '0' },
  ];

  // Units are reference data: the standard set plus any the specs above use.
  await ensureDefaultUnits();
  await prisma.unit.createMany({
    data: [...new Set(productSpecs.map((spec) => spec.unit))].map((name) => ({ name })),
    skipDuplicates: true,
  });

  const productIds = new Map<string, string>();
  for (const spec of productSpecs) {
    const product = await createProduct({
      name: spec.name,
      sku: spec.sku,
      barcode: null,
      categoryId: categoryByName.get(spec.category) as string,
      unit: spec.unit,
      units: [],
      purchasePrice: spec.purchase,
      sellingPrice: spec.selling,
      wholesalePrice: spec.wholesale,
      minimumStock: spec.minimum,
      description: null,
      active: true,
    });
    productIds.set(spec.sku, product.id);

    // Opening stock goes through the stock service, so each product gets a real
    // OPENING movement and its cached quantity reconciles with its history.
    if (Number(spec.opening) > 0) {
      await recordManualMovement(
        {
          productId: product.id,
          movementType: StockMovementType.OPENING,
          quantity: spec.opening,
          notes: 'Carried in from previous records',
        },
        admin.id,
      );
    }
  }
  console.log(`Created ${productSpecs.length} products with opening stock.`);

  // A later delivery and a breakage, so the movement history is not uniform.
  await recordManualMovement(
    { productId: productIds.get('MILK-FC-1') as string, movementType: StockMovementType.ENTRY, quantity: '60', notes: 'Weekly delivery' },
    admin.id,
  );
  await recordManualMovement(
    {
      productId: productIds.get('BUTTER-500') as string,
      movementType: StockMovementType.ADJUSTMENT,
      direction: 'OUT',
      quantity: '3',
      notes: 'Damaged in storage',
    },
    admin.id,
  );

  // --- Recovery areas ----------------------------------------------------
  // Two rounds on different days, so the recovery screen's day filter has
  // something to filter. The walk-in customer is deliberately left off both.
  const areaSpecs = [
    { name: 'Iqbal Town', routeDay: RouteDay.MONDAY, notes: 'Collect before 2pm — shops close early.' },
    { name: 'Cantt Bazaar', routeDay: RouteDay.FRIDAY, notes: null },
  ];
  const areaIds = new Map<string, string>();
  for (const spec of areaSpecs) {
    const area = await prisma.recoveryArea.create({
      data: { name: spec.name, routeDay: spec.routeDay, notes: spec.notes },
      select: { id: true },
    });
    areaIds.set(spec.name, area.id);
  }
  // The order booker works one of the two rounds. Leaving the other unassigned
  // is deliberate: the recovery challan must print correctly for an area with
  // no booker, and the demo should show that state rather than hide it.
  await prisma.userRoute.create({
    data: { userId: booker.id, areaId: areaIds.get('Iqbal Town') as string },
  });
  console.log(`Created ${areaSpecs.length} recovery areas, one assigned to ${BOOKER.name}.`);

  // --- Customers ---------------------------------------------------------
  const customerSpecs = [
    { name: 'Ali Traders', phone: '0300 1234567', type: wholesale.id, opening: '25000', limit: '100000', address: 'Shop 4, Iqbal Town Main Road', area: 'Iqbal Town' },
    { name: 'Bilal General Store', phone: '0321 9876543', type: wholesale.id, opening: '12500', limit: '50000', address: 'Near the clock tower, Iqbal Town', area: 'Iqbal Town' },
    { name: 'Ayesha Khan', phone: '0333 5551234', type: regular.id, opening: '0', limit: null, address: 'Street 7, Cantt Bazaar', area: 'Cantt Bazaar' },
    { name: 'Hassan Mart', phone: '0345 7778888', type: wholesale.id, opening: '0', limit: '75000', address: 'Block C, Cantt Bazaar', area: 'Cantt Bazaar' },
    { name: 'Walk-in Customer', phone: null, type: regular.id, opening: '0', limit: null, address: null, area: null },
  ];

  const customerIds = new Map<string, string>();
  for (const spec of customerSpecs) {
    const customer = await createCustomer(
      {
        name: spec.name,
        phone: spec.phone,
        address: spec.address,
        typeId: spec.type,
        areaId: spec.area ? (areaIds.get(spec.area) as string) : null,
        openingBalance: spec.opening,
        creditLimit: spec.limit,
        notes: null,
        active: true,
      },
      // The seed acts as the administrator, who works no round and is therefore
      // not confined to one.
      { id: admin.id, permissions: [] },
    );
    customerIds.set(spec.name, customer.id);
  }
  console.log(`Created ${customerSpecs.length} customers.`);

  // --- Suppliers ---------------------------------------------------------
  const supplierSpecs = [
    { companyName: 'Metro Wholesale', contact: 'Imran Sheikh', phone: '042 111 2222', opening: '85000' },
    { companyName: 'Sunrise Foods', contact: 'Nadia Aslam', phone: '042 333 4444', opening: '0' },
    { companyName: 'Punjab Dairy Supply', contact: 'Kamran Ali', phone: '042 555 6666', opening: '32000' },
  ];

  const supplierIds = new Map<string, string>();
  for (const spec of supplierSpecs) {
    const supplier = await createSupplier(
      {
        companyName: spec.companyName,
        contactPerson: spec.contact,
        phone: spec.phone,
        address: null,
        openingBalance: spec.opening,
        notes: null,
        active: true,
      },
      admin.id,
    );
    supplierIds.set(spec.companyName, supplier.id);
  }
  console.log(`Created ${supplierSpecs.length} suppliers.`);

  // --- Sales -------------------------------------------------------------
  // A spread of fully paid, partly paid and pure credit sales across recent
  // days. Each one deducts stock and posts ledger entries for real.
  const saleSpecs = [
    { customer: 'Ali Traders', daysAgo: 12, paid: 'full', items: [['RICE-BAS-5', '10', '2050'], ['FLOUR-10', '6', '1300']] },
    { customer: 'Bilal General Store', daysAgo: 10, paid: 'partial', items: [['TEA-900', '8', '1620'], ['MILK-FC-1', '24', '250']] },
    { customer: 'Ayesha Khan', daysAgo: 8, paid: 'full', items: [['DAAL-MSR-1', '3', '320'], ['WATER-15', '6', '80']] },
    { customer: 'Hassan Mart', daysAgo: 6, paid: 'credit', items: [['RICE-BAS-5', '15', '2050'], ['OIL-5L', '2', '3400']] },
    { customer: 'Ali Traders', daysAgo: 4, paid: 'partial', items: [['BUTTER-500', '5', '950'], ['MILK-FC-1', '30', '250']] },
    { customer: 'Walk-in Customer', daysAgo: 2, paid: 'full', items: [['WATER-15', '12', '80'], ['DAAL-MSR-1', '2', '320']] },
    { customer: 'Bilal General Store', daysAgo: 1, paid: 'credit', items: [['FLOUR-10', '10', '1300']] },
    { customer: 'Ayesha Khan', daysAgo: 0, paid: 'full', items: [['MILK-FC-1', '4', '250'], ['TEA-900', '1', '1750']] },
  ] as const;

  let invoiceCount = 0;
  for (const sale of saleSpecs) {
    const items = sale.items.map(([sku, quantity, unitPrice]) => ({
      productId: productIds.get(sku) as string,
      quantity,
      unitPrice,
      discountType: 'AMOUNT' as const,
      discountValue: '0',
    }));

    // Totals are computed by the invoice service; this only decides how much of
    // it was settled at the counter.
    const gross = sale.items.reduce((sum, [, quantity, price]) => sum + Number(quantity) * Number(price), 0);
    const paidAmount =
      sale.paid === 'full' ? gross.toFixed(2) : sale.paid === 'partial' ? (gross * 0.4).toFixed(2) : '0';

    const result = await createInvoice(
      {
        customerId: customerIds.get(sale.customer) as string,
        date: daysAgo(sale.daysAgo),
        items,
        // The seed posts real sales; drafts are exercised by the tests.
        draft: false,
        discount: '0',
        paidAmount,
        notes: null,
      },
      // Alternating so "recorded by" is not uniformly one person.
      invoiceCount % 2 === 0 ? staff.id : admin.id,
    );
    invoiceCount += 1;

    if (result.credit.exceedsLimit) {
      console.log(`  · ${result.invoice.invoiceNumber} takes ${sale.customer} past their credit limit (advisory).`);
    }
  }
  console.log(`Created ${invoiceCount} invoices with stock deductions and ledger entries.`);

  // --- Payments and adjustments -----------------------------------------
  await recordPayment(
    {
      partyType: PaymentPartyType.CUSTOMER,
      customerId: customerIds.get('Ali Traders') as string,
      amount: '20000',
      date: daysAgo(3),
      paymentMethod: 'Bank',
      reference: 'TRF-99120',
      notes: 'Part settlement of outstanding balance',
    },
    admin.id,
  );

  await recordPayment(
    {
      partyType: PaymentPartyType.CUSTOMER,
      customerId: customerIds.get('Bilal General Store') as string,
      amount: '5000',
      date: daysAgo(1),
      paymentMethod: 'Cash',
      reference: null,
      notes: null,
    },
    staff.id,
  );

  await recordPayment(
    {
      partyType: PaymentPartyType.SUPPLIER,
      supplierId: supplierIds.get('Metro Wholesale') as string,
      amount: '40000',
      date: daysAgo(5),
      paymentMethod: 'Bank',
      reference: 'CHQ-40118',
      notes: null,
    },
    admin.id,
  );

  // Goods received on credit. The MVP has no purchase module, so this is an
  // explicit, explained ledger adjustment rather than an invented document.
  await createAdjustment(
    'supplier',
    supplierIds.get('Sunrise Foods') as string,
    {
      direction: 'increase',
      amount: '46500',
      date: daysAgo(7),
      reason: 'Goods received on credit, delivery note SF-2291',
      notes: null,
    },
    admin.id,
  );

  await createAdjustment(
    'customer',
    customerIds.get('Hassan Mart') as string,
    { direction: 'decrease', amount: '1200', reason: 'Goodwill allowance for damaged carton', notes: null },
    admin.id,
  );
  console.log('Recorded payments and ledger adjustments.');

  // --- Expenses ----------------------------------------------------------
  // Running costs, so the profit summary shows a net figure rather than a
  // gross one. Weighted towards the last few days because the expenses screen
  // opens on the current month.
  await ensureDefaultExpenseCategories();
  const expenseCategoryIds = new Map(
    (await prisma.expenseCategory.findMany({ select: { id: true, name: true } })).map((row) => [row.name, row.id]),
  );

  const expenseSpecs = [
    { category: 'Shop rent', amount: '35000', daysAgo: 8, method: 'Bank', reference: 'RENT-09', notes: 'Monthly shop rent' },
    { category: 'Salaries', amount: '48000', daysAgo: 7, method: 'Cash', reference: null, notes: 'Two staff, one month' },
    { category: 'Electricity', amount: '9400', daysAgo: 6, method: 'Bank', reference: 'WAPDA-8842', notes: null },
    { category: 'Transport', amount: '3200', daysAgo: 5, method: 'Cash', reference: null, notes: 'Delivery van fuel' },
    { category: 'Packing & stationery', amount: '1850', daysAgo: 4, method: 'Cash', reference: null, notes: 'Carry bags and invoice books' },
    { category: 'Phone & internet', amount: '2600', daysAgo: 3, method: 'Bank', reference: null, notes: null },
    { category: 'Repairs & maintenance', amount: '4500', daysAgo: 2, method: 'Cash', reference: null, notes: 'Chiller thermostat' },
    { category: 'Refreshments', amount: '900', daysAgo: 1, method: 'Cash', reference: null, notes: 'Tea for staff' },
  ];

  for (const spec of expenseSpecs) {
    await createExpense(
      {
        categoryId: expenseCategoryIds.get(spec.category) as string,
        amount: spec.amount,
        date: daysAgo(spec.daysAgo),
        paymentMethod: spec.method,
        reference: spec.reference,
        notes: spec.notes,
      },
      admin.id,
    );
  }
  console.log(`Recorded ${expenseSpecs.length} expenses.`);

  // --- Summary -----------------------------------------------------------
  const [invoices, movements, customerEntries, supplierEntries, payments] = await Promise.all([
    prisma.invoice.count(),
    prisma.stockTransaction.count(),
    prisma.customerTransaction.count(),
    prisma.supplierTransaction.count(),
    prisma.payment.count(),
  ]);

  const receivable = await prisma.customerTransaction.aggregate({ _sum: { amount: true } });
  const payable = await prisma.supplierTransaction.aggregate({ _sum: { amount: true } });

  console.log('\n─────────────────────────────────────────────');
  console.log('Demo data ready.\n');
  console.log(`  Invoices             ${invoices}`);
  console.log(`  Stock movements      ${movements}`);
  console.log(`  Customer ledger      ${customerEntries} entries`);
  console.log(`  Supplier ledger      ${supplierEntries} entries`);
  console.log(`  Payments             ${payments}`);
  console.log(`  Total receivable     ${receivable._sum.amount?.toString() ?? '0'}`);
  console.log(`  Total payable        ${payable._sum.amount?.toString() ?? '0'}`);
  console.log('\nSign in with:');
  console.log(`  Administrator   ${ADMIN.email} / ${ADMIN.password}`);
  console.log(`  Staff           ${STAFF.email} / ${STAFF.password}`);
  console.log(`  Order Booker    ${BOOKER.email} / ${BOOKER.password}   (works the Iqbal Town round)`);
  console.log('─────────────────────────────────────────────\n');
}

main()
  .catch((error: unknown) => {
    console.error('Demo seed failed:', error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
