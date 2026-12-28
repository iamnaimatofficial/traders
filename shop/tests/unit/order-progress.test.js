import { describe, expect, test } from 'vitest';
import { orderProgress, statusName } from '@/lib/order-progress';

const at = (hour) => `2026-12-27T0${hour}:00:00.000Z`;
const order = (status, history, how = 'deliver') => ({ status, how, history: history.map(([name, hour]) => ({ status: name, at: at(hour) })) });
const states = (value) => orderProgress(value).steps.map((step) => step.state);

describe('orderProgress', () => {
  test('a new order is at the first step', () => {
    const progress = orderProgress(order('pending', [['pending', 1]]));
    expect(progress.say).toBe('The shop is checking your order.');
    expect(progress.steps.map((step) => step.name)).toEqual(['Pending', 'Confirmed', 'Processing', 'Ready for delivery', 'Dispatched', 'Delivered']);
    expect(progress.steps.map((step) => step.state)).toEqual(['now', 'next', 'next', 'next', 'next', 'next']);
    expect(progress.steps[0].at).toBe(at(1));
  });

  test('steps the shop skipped count as done, without a time', () => {
    const progress = orderProgress(order('dispatched', [['pending', 1], ['confirmed', 2], ['dispatched', 3]]));
    expect(progress.steps.map((step) => step.state)).toEqual(['done', 'done', 'done', 'done', 'now', 'next']);
    expect(progress.steps[2].at).toBeNull();
  });

  test('a delivered order has every step done', () => {
    expect(states(order('delivered', [['pending', 1], ['delivered', 2]]))).toEqual(['done', 'done', 'done', 'done', 'done', 'now']);
  });

  test('a cancelled order stops where it was', () => {
    const progress = orderProgress(order('cancelled', [['pending', 1], ['confirmed', 2], ['cancelled', 3]]));
    expect(progress.steps.map((step) => [step.name, step.state])).toEqual([['Pending', 'done'], ['Confirmed', 'done'], ['Cancelled', 'stopped']]);
    expect(progress.say).toBe('This order was cancelled.');
  });

  test('an order to collect is not dispatched', () => {
    const progress = orderProgress(order('ready', [['pending', 1], ['ready', 2]], 'collect'));
    expect(progress.steps.map((step) => step.name)).toEqual(['Pending', 'Confirmed', 'Processing', 'Ready to collect', 'Collected']);
    expect(progress.say).toBe('Packed and waiting for you at the shop.');
  });

  test('an unknown status does not break the page', () => {
    expect(orderProgress(order('lost', [['pending', 1]])).steps[0].state).toBe('now');
  });
});

test('names a status', () => {
  expect(statusName({ status: 'ready', how: 'deliver' })).toBe('Ready for delivery');
  expect(statusName({ status: 'delivered', how: 'collect' })).toBe('Collected');
  expect(statusName({ status: 'cancelled', how: 'collect' })).toBe('Cancelled');
});
