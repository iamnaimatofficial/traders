import { describe, expect, it } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { activeCustomerOptionsQueryKey, customerQueriesExceptPicker } from './customer-options';

describe('customerQueriesExceptPicker', () => {
  it('marks every customer query out of date except the picker list, and nothing else', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    const list = ['customers', 'list', { page: 1 }];
    const detail = ['customers', 'c1'];
    const products = ['products', 'options'];
    for (const key of [activeCustomerOptionsQueryKey, list, detail, products]) queryClient.setQueryData(key, []);

    await queryClient.invalidateQueries(customerQueriesExceptPicker);

    const invalidated = (key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated;
    expect(invalidated(activeCustomerOptionsQueryKey)).toBe(false);
    expect(invalidated(list)).toBe(true);
    expect(invalidated(detail)).toBe(true);
    expect(invalidated(products)).toBe(false);
  });
});
