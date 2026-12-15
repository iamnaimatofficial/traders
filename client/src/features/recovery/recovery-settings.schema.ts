import { z } from 'zod';

/** The server's wording, word for word, so a browser refusal and a server one read the same. */
export const RECOVERY_SETTINGS_COPY = {
  agreedDays: 'Choose between 1 and 60 days.',
  reminder2Day: 'Reminder 2 must come at least two days after the agreed days, and by day 90.',
  repeatEveryDays: 'Choose between 1 and 30 days.',
  maxReminders: 'Choose between 2 and 20 reminders.',
  warningDay: 'Warning must come after the agreed days, and by day 120.',
} as const;

/** One message per field, whatever is wrong with it: the person fixing it needs the rule. */
const wholeNumber = (min: number, max: number, message: string) =>
  // `<number>`: a coerced field's input is `unknown` since Zod 4, which the form's typing would inherit.
  z.coerce.number<number>({ error: message }).int(message).min(min, message).max(max, message);

/**
 * Mirrors the server's rules, including the two that tie fields together. The server
 * checks those on the merged values; here the form holds all five, so it checks them
 * on what is typed.
 */
export const recoveryFormSchema = z
  .object({
    agreedDays: wholeNumber(1, 60, RECOVERY_SETTINGS_COPY.agreedDays),
    reminder2Day: wholeNumber(3, 90, RECOVERY_SETTINGS_COPY.reminder2Day),
    repeatEveryDays: wholeNumber(1, 30, RECOVERY_SETTINGS_COPY.repeatEveryDays),
    maxReminders: wholeNumber(2, 20, RECOVERY_SETTINGS_COPY.maxReminders),
    warningDay: wholeNumber(2, 120, RECOVERY_SETTINGS_COPY.warningDay),
  })
  .superRefine((values, ctx) => {
    if (values.reminder2Day < values.agreedDays + 2) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['reminder2Day'], message: RECOVERY_SETTINGS_COPY.reminder2Day });
    }
    if (values.warningDay <= values.agreedDays) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['warningDay'], message: RECOVERY_SETTINGS_COPY.warningDay });
    }
  });

export type RecoveryFormValues = z.infer<typeof recoveryFormSchema>;

/**
 * The days, counted from the invoice, on which a reminder goes out.
 *
 * Reminder 1 is the day after the agreed days, Reminder 2 is its own day, and each
 * later one comes the repeat interval after the last, up to the most allowed. Null
 * while the numbers do not make a ladder (a box left empty, or Reminder 2 too early),
 * so the screen says nothing rather than something wrong.
 *
 * Takes whatever the inputs hold: a number input hands back text until it is validated.
 */
export function reminderDays(values: Partial<Record<keyof RecoveryFormValues, unknown>>): number[] | null {
  const agreed = Number(values.agreedDays);
  const second = Number(values.reminder2Day);
  const every = Number(values.repeatEveryDays);
  const most = Number(values.maxReminders);
  const whole = [agreed, second, every, most].every(Number.isInteger);
  if (!whole || agreed < 1 || second < agreed + 2 || every < 1 || most < 2 || most > 20) return null;

  const days = [agreed + 1, second];
  while (days.length < most) days.push((days[days.length - 1] ?? second) + every);
  return days;
}

/** `8, 15 and 19`. */
export function joinDays(days: number[]): string {
  const last = days[days.length - 1];
  return days.length < 2 ? String(last) : `${days.slice(0, -1).join(', ')} and ${last}`;
}
