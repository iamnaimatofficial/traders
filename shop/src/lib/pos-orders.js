import { add } from './money';
import { nameWithPrice, readName } from './pos-products';
import { unitWord } from './words';

// Between the way the shop's pages speak of an order and the way the POS does.

/** The POS writes an id with dashes. */
export const asGuid = (id) => id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** A cart from when this device saw the samples may hold things the POS has never heard of. */
export const toItems = (items) =>
  Object.entries(items)
    .map(([key, quantity]) => ({ ids: key.split(':'), quantity }))
    .filter(({ ids }) => ids.length === 2 && ids.every((id) => GUID.test(id)))
    .map(({ ids: [productId, unitId], quantity }) => ({ productId, unitId, quantity }));

const keyOf = ({ productId, unitId }) => `${productId}:${unitId ?? 'gone'}`;

/** `left` is null when the POS has fewer than asked but still plenty: how many is its own business. */
export const readProblems = (problems) =>
  problems.map(({ kind, ...problem }) => {
    if (kind === 'price') return { kind, total: Number(problem.total) };
    if (kind === 'minimum') return { kind, minimum: Number(problem.minimum), missing: add([Number(problem.minimum), -Number(problem.total)]) };
    return { kind, key: keyOf(problem), ...(kind === 'less' && { left: problem.left }) };
  });

export const fromPos = ({ delivery, address, notes, discount, total, lines, ...order }) => ({
  ...order,
  how: delivery === 'COLLECT' ? 'collect' : 'deliver',
  address: address ?? '',
  notes: notes ?? '',
  discount: Number(discount),
  total: Number(total),
  lines: lines.map((line) => ({ key: keyOf(line), name: nameWithPrice(readName(line.name)), unitName: unitWord(line.unitName), price: Number(line.price), quantity: Number(line.quantity), sum: Number(line.sum) })),
});
