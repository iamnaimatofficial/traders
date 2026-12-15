import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { updateProductSchema } from '../../src/modules/products/product.schema.js';
import { updateUserSchema } from '../../src/modules/users/users.schema.js';

/**
 * Built-in roles, units and categories get their ids from `md5(name)::uuid` in
 * the migrations. Those are valid to PostgreSQL but carry no RFC 4122 version
 * or variant, so a strict UUID check would turn the shop's own rows away.
 */
const migrationId = (name: string): string =>
  createHash('md5')
    .update(name)
    .digest('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

describe('ids made by the migrations', () => {
  it.each(['role:administrator', 'role:staff', 'role:order-booker'])('accepts the built-in %s', (name) => {
    expect(updateUserSchema.safeParse({ roleId: migrationId(name) }).success).toBe(true);
  });

  it.each(['pcs', 'kg', 'dozen', 'general'])('accepts the unit or category named %s', (name) => {
    const id = migrationId(name);
    expect(updateProductSchema.safeParse({ categoryId: id, baseUnitId: id }).success).toBe(true);
  });
});
