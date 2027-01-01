import { describe, expect, it } from 'vitest';
import type { ProductOption } from '@/features/stock/product-options';
import type { Purchase, ReturnableBill } from './returns.api';
import { addLine, billLines, cashProblem, lineItem, newLine, refusals, returnAll, settlement, toCents, work } from './return-lines';
import type { Pricing, ReturnLine } from './return-lines';

const milk: ProductOption = {
  id: 'milk', name: 'Milk Pack', sku: 'MILK', barcode: '111', baseUnitId: 'pkt', unit: 'pkt',
  units: [{ id: 'u', unitId: 'ctn', unitName: 'ctn', conversion: '12', sellingPrice: '3480', wholesalePrice: null, barcode: '222' }],
  currentStock: '0', sellingPrice: '300', purchasePrice: '262', imagePath: null,
};
const bought: Purchase = {
  productId: 'milk', bought: '24', returned: '4', invoiceNumber: 'NT-2', date: '2026-12-24T10:00:00Z', prices: { pkt: '232.38', ctn: '2788.60' }, cost: '200',
};
const products = new Map([['milk', milk]]);
const history = new Map([['milk', bought]]);
const sold: Pricing = { products, bought: history, sold: history };
const unsold: Pricing = { products, bought: new Map(), sold: new Map() };
const passerBy: Pricing = { products, bought: null, sold: history };
const nobody: Pricing = { products, bought: null, sold: null };
const line = (over: Partial<ReturnLine> = {}): ReturnLine => ({ ...newLine('milk', 'pkt', ''), ...over });

const bill: ReturnableBill = {
  id: 'b', invoiceNumber: 'NT-2', date: '2026-12-24T10:00:00Z', customerId: 'c', customerName: 'Ali',
  items: [
    { invoiceItemId: 'i1', productId: 'milk', productName: 'Milk Pack', sku: 'MILK', unitName: 'ctn', conversion: '12', sold: '24', left: '18', leftAmount: '4182.91',
      units: [{ unitId: 'pkt', name: 'pkt', conversion: '1', price: '232.38' }, { unitId: 'ctn', name: 'ctn', conversion: '12', price: '2788.60' }], cost: '200' },
    { invoiceItemId: 'i2', productId: 'tea', productName: 'Tea', sku: 'TEA', unitName: 'pkt', conversion: '1', sold: '5', left: '0', leftAmount: '0', units: [{ unitId: 'pkt', name: 'pkt', conversion: '1', price: '100' }] },
  ],
};

describe('what a return line is worth', () => {
  it('uses what this customer last paid, in the unit chosen', () => {
    expect(work(line({ quantity: '6' }), sold)).toMatchObject({ price: '232.38', cents: 139428, baseMilli: 6000 });
    expect(work(line({ unitId: 'ctn', quantity: '2' }), sold)).toMatchObject({ price: '2788.60', cents: 557720, baseMilli: 24000 });
  });

  it('falls back to the list price with no customer yet, or a passer-by', () => {
    expect(work(line(), nobody)).toMatchObject({ price: '300', hint: 'List price', warn: false });
    expect(work(line(), passerBy)).toMatchObject({ price: '300', hint: 'List price', warn: false });
  });

  it('takes a typed price, and warns when it is more than they paid', () => {
    expect(work(line({ quantity: '2', typed: '250' }), sold)).toMatchObject({ cents: 50000, warn: true });
    expect(work(line({ typed: '250' }), sold).hint).toMatch(/^They paid Rs 232\.38 a pkt\. This is more\.$/);
  });

  it('rounds half a paisa up, as the server does', () => {
    expect(work(line({ quantity: '0.5', typed: '1.01' }), sold).cents).toBe(51);
    expect(work(line({ quantity: '1.5', typed: '0.35' }), sold).cents).toBe(53);
  });

  it('knows the cost from that sale, then from the product', () => {
    expect(work(line({ unitId: 'ctn' }), sold).costCents).toBe(240000);
    expect(work(line(), unsold).costCents).toBe(26200);
  });
});

describe('what cannot be returned', () => {
  const said = (lines: ReturnLine[], pricing: Pricing) => [...refusals(lines, pricing).values()];

  it('is what this customer was never sold, whoever they are', () => {
    expect(said([line()], unsold)).toEqual(['Never sold to this customer, so it cannot be returned.']);
    expect(said([line()], { ...passerBy, sold: new Map() })).toHaveLength(1);
    expect(said([line()], nobody)).toEqual([]);
  });

  it('is more than they bought and still have, in any unit', () => {
    expect(said([line({ quantity: '20' })], sold)).toEqual([]);
    expect(said([line({ quantity: '21' })], sold)).toEqual(['Only 20 pkt sold to this customer and not returned yet.']);
    expect(said([line({ unitId: 'ctn', quantity: '2' })], passerBy)).toHaveLength(1);
  });

  it('adds lines of the same product together, a bill’s among them', () => {
    const first = line({ quantity: '15' });
    const second = line({ quantity: '6', reason: 'DAMAGED', restock: false });
    expect([...refusals([first, second], sold).keys()]).toEqual([second.key]);
    const [fromBill] = billLines(bill, [], '') as [ReturnLine];
    expect(said([{ ...fromBill, quantity: '1' }, line({ quantity: '9' })], sold)).toHaveLength(1);
    expect(said([{ ...fromBill, quantity: '1' }, line({ quantity: '8' })], sold)).toEqual([]);
  });

  it('is anything once all they bought is back', () => {
    const back: Pricing = { ...sold, sold: new Map([['milk', { ...bought, returned: '24' }]]) };
    expect(said([line()], back)).toEqual(['All they bought has already been returned.']);
  });
});

describe('items from a bill', () => {
  it('brings in what is left, nothing counted yet, in the unit it was sold in', () => {
    const lines = billLines(bill, [], '');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ productId: 'milk', unitId: 'ctn', quantity: '', bill: { invoiceNumber: 'NT-2' } });
    expect(billLines(bill, lines, '')).toEqual([]);
  });

  it('cannot go past the bill, in any unit', () => {
    const [row] = billLines(bill, [], '') as [ReturnLine];
    expect(work(row, sold).max).toBe(1);
    expect(work({ ...row, unitId: 'pkt' }, sold).max).toBe(18);
  });

  it('gives back exactly what was paid when all that is left returns', () => {
    const [row] = returnAll(billLines(bill, [], ''));
    expect(row).toMatchObject({ unitId: 'pkt', quantity: '18' });
    expect(work(row as ReturnLine, sold).cents).toBe(418291);
  });
});

describe('the list', () => {
  it('adds the same thing to its line, and keeps a different reason apart', () => {
    const first = line({ quantity: '2', reason: 'EXPIRED', restock: false });
    const same = addLine([first], line({ quantity: '3', reason: 'EXPIRED', restock: false }));
    expect(same).toHaveLength(1);
    expect(same[0]?.quantity).toBe('5');
    expect(addLine([first], line({ quantity: '1', reason: 'DAMAGED', restock: false }))).toHaveLength(2);
  });

  it('starts damaged and expired goods as a loss, the rest as stock', () => {
    expect(newLine('milk', 'pkt', 'EXPIRED').restock).toBe(false);
    expect(newLine('milk', 'pkt', 'DID_NOT_SELL').restock).toBe(true);
  });

  it('sends a price only when the server would not reach it itself', () => {
    const ready = line({ quantity: '2', reason: 'EXPIRED', restock: false });
    expect(lineItem(ready, sold)).not.toHaveProperty('unitPrice');
    expect(lineItem({ ...ready, typed: '200' }, sold)).toMatchObject({ unitPrice: '200.00' });
    // A passer-by's last price was some other passer-by's.
    expect(lineItem(ready, passerBy)).toMatchObject({ unitPrice: '300.00' });
  });
});

describe('giving it back', () => {
  it('splits the total the way that was chosen', () => {
    expect(settlement(100000, 'balance', '400')).toEqual({ cash: 0, balance: 100000 });
    expect(settlement(100000, 'cash', '')).toEqual({ cash: 100000, balance: 0 });
    expect(settlement(100000, 'both', '400')).toEqual({ cash: 40000, balance: 60000 });
  });

  it('says what is wrong with the cash', () => {
    expect(cashProblem(100000, 'both', '', toCents('18600'), 'PKR')).toBe('Type how much cash you are giving.');
    expect(cashProblem(100000, 'both', '1200', toCents('18600'), 'PKR')).toBe('The return is only worth Rs 1,000.00.');
    expect(cashProblem(100000, 'cash', '', toCents('600'), 'PKR')).toBe('There is only Rs 600.00 cash in hand.');
    expect(cashProblem(100000, 'balance', '', 0, 'PKR')).toBe('');
  });
});
