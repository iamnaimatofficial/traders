import { z } from 'zod';
import { listQuerySchema, nameField, optionalText } from '../../utils/query.js';
import { moneyField } from '../../utils/numeric.js';

/**
 * Suppliers.
 *
 * The domain term is "Supplier" everywhere in code and in the database. The
 * business interface may present these records as "Sellers"; that is a label
 * choice in the UI and never leaks into the data model.
 */
export const listSuppliersQuerySchema = listQuerySchema;

export const createSupplierSchema = z.object({
  companyName: nameField('Company name', { min: 2, max: 150 }),
  contactPerson: optionalText(150, 'Contact person'),
  phone: optionalText(50, 'Phone number'),
  address: optionalText(500, 'Address'),

  /**
   * Payable carried in from previous records. Written as an opening ledger
   * transaction when the supplier is created, so it cannot be edited later —
   * a correction belongs in an adjustment entry.
   */
  openingBalance: moneyField('Opening balance').default('0'),

  notes: optionalText(1000, 'Notes'),
  active: z.boolean().default(true),
});

export const updateSupplierSchema = z
  .object({
    companyName: nameField('Company name', { min: 2, max: 150 }).optional(),
    contactPerson: optionalText(150, 'Contact person'),
    phone: optionalText(50, 'Phone number'),
    address: optionalText(500, 'Address'),
    notes: optionalText(1000, 'Notes'),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'No changes were supplied.' });

export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;
