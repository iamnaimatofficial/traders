import { describe, expect, it } from 'vitest';
import { requiredSelect } from './form-schema';

/**
 * Built-in roles, units and categories get their ids from `md5(name)::uuid` in
 * the server's migrations: valid to PostgreSQL, but without the RFC 4122 version
 * and variant a strict UUID check insists on. A form must not turn them away.
 * These are those ids for the names beside them.
 */
const MIGRATION_IDS: Record<string, string> = {
  'role:administrator': 'e73a6b0e-a84c-7e53-3f27-cc8f4d6545ca',
  'role:staff': '80dc18fc-1bef-b45f-9a87-65fc6748d18f',
  'role:order-booker': '04c1b23e-0478-ca03-d18d-8b8ae75359bc',
  pcs: '3ecf2642-759a-04bd-3616-642bd56bed59',
  kg: 'ebe86682-666f-2ab3-da08-43ed3097e4b3',
  general: '958153f1-b8b9-6ec4-c4eb-2147429105d9',
};

describe('requiredSelect', () => {
  it.each(Object.entries(MIGRATION_IDS))('accepts the id the migrations made for %s', (_name, id) => {
    expect(requiredSelect('role').safeParse(id).success).toBe(true);
  });

  it('still asks for a choice when nothing is selected, in the usual words', () => {
    const result = requiredSelect('customer type').safeParse('');
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toBe('Choose a customer type.');
  });
});
