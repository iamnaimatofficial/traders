import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tag } from 'lucide-react';
import { renderWithProviders } from '@/test/render';
import { ReferenceListCard } from './reference-list-card';
import type { ReferenceListCardProps } from './reference-list-card';

interface Row {
  id: string;
  name: string;
}

type Status = 'all' | 'active' | 'inactive';

const props = (overrides: Partial<ReferenceListCardProps<Row, Status>> = {}): ReferenceListCardProps<Row, Status> => ({
  nouns: 'categories',
  noun: 'category',
  icon: Tag,
  title: 'Product categories',
  description: 'Every product belongs to a category.',
  addLabel: 'Add category',
  emptyDescription: 'Add at least one category.',
  onAdd: vi.fn(),
  columns: [{ key: 'name', header: 'Category', render: (row: Row) => row.name }],
  rows: [{ id: 'c1', name: 'Dairy' }],
  rowKey: (row) => row.id,
  meta: { total: 4, page: 1, pageSize: 20, pageCount: 1 },
  isPending: false,
  isError: false,
  onRetry: vi.fn(),
  onPageChange: vi.fn(),
  search: '',
  onSearchChange: vi.fn(),
  status: 'all',
  onStatusChange: vi.fn(),
  isFiltered: false,
  ...overrides,
});

describe('ReferenceListCard', () => {
  it('counts what the list holds with the right noun', () => {
    const { rerender } = renderWithProviders(<ReferenceListCard {...props()} />, { withSession: false });
    expect(screen.getByText('4 categories')).toBeInTheDocument();

    rerender(<ReferenceListCard {...props({ meta: { total: 1, page: 1, pageSize: 20, pageCount: 1 } })} />);
    expect(screen.getByText('1 category')).toBeInTheDocument();
  });

  it('filters by status through the switch', async () => {
    const onStatusChange = vi.fn();
    renderWithProviders(<ReferenceListCard {...props({ onStatusChange })} />, { withSession: false });

    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Active' }));

    expect(onStatusChange).toHaveBeenCalledWith('active');
  });
});
