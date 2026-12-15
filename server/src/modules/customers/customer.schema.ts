import { z } from 'zod';
import {
  PICKER_PAGE_SIZE,
  hasAnyChange,
  listQuerySchema,
  listQuerySchemaWith,
  nameField,
  optionalText,
  pageSizeField,
} from '../../utils/query.js';
import { moneyField, optionalMoneyField } from '../../utils/numeric.js';
import { whenMissing } from '../../utils/zod-messages.js';

/** What narrows the customer list; the totals band above it takes the same set. */
const customerScopeShape = {
  /** Filter by customer type; `all` leaves the list unfiltered. */
  typeId: z.union([z.string().guid('That customer type is not valid.'), z.literal('all')]).default('all'),
  /**
   * Filter by recovery area. `all` leaves the list unfiltered; `none` finds the
   * customers no round covers, which is the list an admin needs when setting
   * routes up.
   */
  areaId: z
    .union([z.string().guid('That area is not valid.'), z.literal('all'), z.literal('none')])
    .default('all'),
};

/** Pages up to PICKER_PAGE_SIZE: the sale screen's customer picker reads the whole active list at once. */
export const listCustomersQuerySchema = listQuerySchemaWith({ ...customerScopeShape, pageSize: pageSizeField(PICKER_PAGE_SIZE) });

/**
 * The totals band over the customer list: every filter the list has, none of its
 * paging. Unlike the sales and payment bands this one keeps `status` — whether a
 * customer is active is a question about who is in the list, not a breakdown the
 * band reports side by side, so "12 customers" has to mean the 12 rows.
 */
export const customerStatsQuerySchema = listQuerySchema.omit({ page: true, pageSize: true }).extend(customerScopeShape);

export const createCustomerSchema = z.object({
  name: nameField('Customer name', { min: 2, max: 150 }),
  phone: optionalText(50, 'Phone number'),
  address: optionalText(500, 'Address'),
  /** How reminders address this customer, e.g. "Haji Sahib". Falls back to their name when empty. */
  addressAs: optionalText(60, 'Bulane ka naam'),
  typeId: z.string(whenMissing('Customer type is required.')).guid('Choose a valid customer type.'),

  /** The recovery round this customer sits on. Optional — a walk-in has none. */
  areaId: z.string().guid('Choose a valid area.').nullable().optional(),

  /**
   * Balance carried in from the business's previous records. It is recorded as
   * an opening ledger transaction when the customer is created, which is why it
   * cannot be edited afterwards — a correction is an adjustment entry, not a
   * rewrite of history.
   */
  openingBalance: moneyField('Opening balance').default('0'),

  /**
   * Captured but not enforced. The plan does not state whether the limit blocks
   * a sale or merely informs the user, so no policy is invented here; Phase 4
   * decides, with the decision isolated in the invoice service.
   */
  creditLimit: optionalMoneyField('Credit limit'),

  notes: optionalText(1000, 'Notes'),
  active: z.boolean().default(true),
  /** Don't send this customer automatic WhatsApp messages (invoices, reminders). */
  whatsappOptOut: z.boolean().optional(),
});

export const updateCustomerSchema = z
  .object({
    name: nameField('Customer name', { min: 2, max: 150 }).optional(),
    phone: optionalText(50, 'Phone number'),
    address: optionalText(500, 'Address'),
    addressAs: optionalText(60, 'Bulane ka naam'),
    typeId: z.string().guid('Choose a valid customer type.').optional(),
    /** `null` takes the customer off their round. */
    areaId: z.string().guid('Choose a valid area.').nullable().optional(),
    creditLimit: optionalMoneyField('Credit limit'),
    notes: optionalText(1000, 'Notes'),
    active: z.boolean().optional(),
    whatsappOptOut: z.boolean().optional(),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export type ListCustomersQuery = z.infer<typeof listCustomersQuerySchema>;
export type CustomerStatsQuery = z.infer<typeof customerStatsQuerySchema>;
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;
