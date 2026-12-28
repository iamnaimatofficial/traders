import { isStatus } from './order-progress';

// What a device saved may be damaged, or written by an older version of the shop. One bad order must not stop a page.

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value !== '';
const isAmount = (value) => Number.isFinite(value) && value >= 0;
const isDate = (value) => isText(value) && !Number.isNaN(Date.parse(value));
const isHow = (value) => value === 'deliver' || value === 'collect';
const maybeText = (value) => value === undefined || typeof value === 'string';

const isLine = (line) =>
  isObject(line) && [line.key, line.name, line.unitName].every(isText) && [line.price, line.quantity, line.sum].every(isAmount);

const isStep = (step) => isObject(step) && isStatus(step.status) && isDate(step.at);

const isOrder = (order) =>
  isObject(order) &&
  [order.number, order.requestId].every(isText) &&
  isStatus(order.status) &&
  isHow(order.how) &&
  isDate(order.placedAt) &&
  isAmount(order.total) &&
  [order.name, order.phone, order.address, order.notes, order.secret].every(maybeText) &&
  (order.reason == null || typeof order.reason === 'string') &&
  (order.discount === undefined || isAmount(order.discount)) &&
  Array.isArray(order.history) &&
  order.history.every(isStep) &&
  Array.isArray(order.lines) &&
  order.lines.every(isLine);

export const cleanOrders = (saved) => (Array.isArray(saved) ? saved.filter(isOrder) : []);

export const cleanDetails = (saved) => (isObject(saved) && isHow(saved.how) && [saved.name, saved.phone, saved.address, saved.notes ?? ''].every((value) => typeof value === 'string') ? saved : null);
