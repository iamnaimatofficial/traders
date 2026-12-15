import { z } from 'zod';
import { hasAnyChange } from '../../utils/query.js';
import { whenWrongType } from '../../utils/zod-messages.js';

/**
 * The recovery rules.
 *
 * Each field is checked here for its own range. The rules that tie two fields
 * together (Reminder 2 against the agreed days, the warning against the agreed days)
 * are checked in the service, on the values as they will be after the save: a request
 * that sends only one field has to be judged against the other, which is stored.
 *
 * One message per field, whatever is wrong with it — too low, too high, a fraction
 * or not a number — because the person fixing it needs the rule, not the type error.
 */

export const RECOVERY_SETTINGS_COPY = {
  agreedDays: 'Choose between 1 and 60 days.',
  reminder2Day: 'Reminder 2 must come at least two days after the agreed days, and by day 90.',
  repeatEveryDays: 'Choose between 1 and 30 days.',
  maxReminders: 'Choose between 2 and 20 reminders.',
  warningDay: 'Warning must come after the agreed days, and by day 120.',
} as const;

const wholeNumber = (min: number, max: number, message: string) =>
  z.number(whenWrongType(message)).int(message).min(min, message).max(max, message);

export const updateRecoverySettingsSchema = z
  .object({
    agreedDays: wholeNumber(1, 60, RECOVERY_SETTINGS_COPY.agreedDays).optional(),
    // At least 3: the agreed days are at least 1, and Reminder 2 comes two days after them.
    reminder2Day: wholeNumber(3, 90, RECOVERY_SETTINGS_COPY.reminder2Day).optional(),
    repeatEveryDays: wholeNumber(1, 30, RECOVERY_SETTINGS_COPY.repeatEveryDays).optional(),
    maxReminders: wholeNumber(2, 20, RECOVERY_SETTINGS_COPY.maxReminders).optional(),
    // At least 2: the warning comes after the agreed days, which are at least 1.
    warningDay: wholeNumber(2, 120, RECOVERY_SETTINGS_COPY.warningDay).optional(),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export type UpdateRecoverySettingsInput = z.infer<typeof updateRecoverySettingsSchema>;
