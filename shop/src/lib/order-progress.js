const STEPS = {
  pending: { name: 'Pending', say: 'The shop is checking your order.' },
  confirmed: { name: 'Confirmed', say: 'The shop accepted your order.' },
  processing: { name: 'Processing', say: 'Your items are being packed.' },
  ready: { name: 'Ready for delivery', say: 'Packed and waiting for the van.' },
  dispatched: { name: 'Dispatched', say: 'On the way to you.' },
  delivered: { name: 'Delivered', say: 'You received it.' },
  cancelled: { name: 'Cancelled', say: 'This order was cancelled.' },
};

export const isStatus = (value) => Object.hasOwn(STEPS, value);

const COLLECT = {
  ready: { name: 'Ready to collect', say: 'Packed and waiting for you at the shop.' },
  delivered: { name: 'Collected', say: 'You collected it.' },
};

const PATHS = {
  deliver: ['pending', 'confirmed', 'processing', 'ready', 'dispatched', 'delivered'],
  collect: ['pending', 'confirmed', 'processing', 'ready', 'delivered'],
};

const wording = (status, how) => (how === 'collect' && COLLECT[status]) || STEPS[status] || STEPS.pending;

export const statusName = ({ status, how }) => wording(status, how).name;

export const isFinished = ({ status }) => status === 'delivered' || status === 'cancelled';

const CANCELLED_BY = { customer: 'You cancelled this order.', shop: 'The shop cancelled this order.' };

export function orderProgress({ status, how, history, cancelledBy }) {
  const times = Object.fromEntries(history.map((entry) => [entry.status, entry.at]));
  const step = (id, state) => ({ id, state, name: wording(id, how).name, at: times[id] ?? null });
  const path = PATHS[how] ?? PATHS.deliver;

  if (status === 'cancelled') {
    return { say: CANCELLED_BY[cancelledBy] ?? STEPS.cancelled.say, steps: [...path.filter((id) => id in times).map((id) => step(id, 'done')), step('cancelled', 'stopped')] };
  }
  const reached = Math.max(0, path.indexOf(status));
  return {
    say: wording(status, how).say,
    steps: path.map((id, index) => step(id, index < reached ? 'done' : index === reached ? 'now' : 'next')),
  };
}
