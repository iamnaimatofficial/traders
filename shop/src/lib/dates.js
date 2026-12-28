const day = (date, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(date);

/** "Today, 10:42 am", in the customer's own time. */
export function formatWhen(iso, now = new Date(), timeZone = undefined) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(date).replace(/\s/, ' ').toLowerCase();
  const [then, today, yesterday] = [date, now, new Date(now.getTime() - 86_400_000)].map((each) => day(each, timeZone));
  if (then === today) return `Today, ${time}`;
  if (then === yesterday) return `Yesterday, ${time}`;
  const sameYear = then.slice(0, 4) === today.slice(0, 4);
  return `${new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'long', year: sameYear ? undefined : 'numeric' }).format(date)}, ${time}`;
}
