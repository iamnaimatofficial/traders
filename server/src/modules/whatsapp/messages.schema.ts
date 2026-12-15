import { z } from 'zod';
import { documentEncodingSchema, localDateField } from '../../utils/query.js';
import { whenMissing } from '../../utils/zod-messages.js';

const STATUSES = ['QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED', 'CANCELLED'] as const;

export const listMessagesQuerySchema = z.object({
  status: z.enum(['all', ...STATUSES]).default('all'),
  search: z.string().trim().max(100, 'Search term is too long.').default(''),
  page: z.coerce.number().int().positive('Page must be 1 or greater.').default(1),
  pageSize: z.coerce.number().int().min(1).max(100, 'Page size may not exceed 100.').default(25),
});

/**
 * A message typed by a person, to a number or to a customer.
 *
 * The length cap is WhatsApp's own comfort limit for a text, not its hard one:
 * a long block of text from a business number is the kind of message people
 * report, and an invoice or statement is sent as a document, not pasted in.
 */
export const sendMessageSchema = z.object({
  phone: z.string(whenMissing('A phone number is required.')).trim().min(1, 'A phone number is required.').max(30, 'That phone number is too long.'),
  body: z.string(whenMissing('The message cannot be empty.')).trim().min(1, 'The message cannot be empty.').max(1000, 'Keep the message under 1000 characters.'),
  customerId: z.string().guid('That customer is not valid.').optional(),
  recipientName: z.string().trim().max(100).optional(),
});

/**
 * Remind everyone on the Customer credits list that matches these filters.
 * `dryRun` says who would be reminded and queues nothing.
 */
export const bulkReminderSchema = z.object({
  filter: z
    .object({
      search: z.string().trim().max(100).default(''),
      status: z.enum(['active', 'inactive', 'all']).default('active'),
      areaId: z
        .union([z.string().guid('That area route is not valid.'), z.literal('all'), z.literal('none')])
        .default('all'),
    })
    // Not `.default({})`: the default must go through the fields' own defaults, as it did in Zod 3.
    .prefault({}),
  withStatement: z.boolean().default(false),
  dryRun: z.boolean().default(false),
});

const messageLanguage = z.enum(['ROMAN_URDU', 'URDU'], { error: 'Choose Roman Urdu or Urdu.' });

export const updateSettingsSchema = z
  .object({
    autoSendInvoices: z.boolean().optional(),
    remindersEnabled: z.boolean().optional(),
    autoSendThankYou: z.boolean().optional(),
    messageLanguage: messageLanguage.optional(),
    /** Who signs the messages. Blank clears it, and the messages are signed with the shop's name. */
    senderName: z
      .string()
      .trim()
      .max(40, 'Keep the name under 40 characters.')
      .nullable()
      .transform((value) => value || null)
      .optional(),
    /** Thank-yous and reminders as a picture with the wording as its caption, or the wording alone. */
    sendPictures: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'No changes were supplied.' });

/** Which language the preview is written in. */
export const previewQuerySchema = z.object({ language: messageLanguage });

/** The pictures a customer can receive: the thank-you, its account-clear form, and the reminder. */
export const PREVIEW_PICTURES = ['thanks', 'clear', 'reminder'] as const;
export type PreviewPictureName = (typeof PREVIEW_PICTURES)[number];

export const previewPictureParamsSchema = z.object({ picture: z.enum(PREVIEW_PICTURES) });
export const previewPictureQuerySchema = previewQuerySchema.merge(documentEncodingSchema);

export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

const optionalPhone = z.string().trim().max(30, 'That phone number is too long.').optional();

/** The number to send to, if it should differ from the one on file. Empty means "use the file's". */
export const sendDocumentSchema = z.object({ phone: optionalPhone });

export const sendStatementSchema = z.object({
  phone: optionalPhone,
  dateFrom: localDateField.optional(),
  dateTo: localDateField.optional(),
});

export type SendDocumentInput = z.infer<typeof sendDocumentSchema>;
export type SendStatementInput = z.infer<typeof sendStatementSchema>;
