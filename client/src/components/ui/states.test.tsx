import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { EmptyState } from './states';

describe('EmptyState', () => {
  it('states an empty chart in one quiet block when compact', () => {
    // A dashboard full of empty charts read as a wall of tall boxes with an
    // icon in each. Compact says the same thing in a line.
    const { container } = render(
      <EmptyState compact title="No sales in this period" description="Record a sale and it will appear here." />,
    );

    expect(screen.getByText('No sales in this period')).toBeInTheDocument();
    expect(screen.getByText('Record a sale and it will appear here.')).toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
    expect(container.firstElementChild).not.toHaveClass('min-h-56');
  });

  it('keeps the full empty state when not compact', () => {
    const { container } = render(<EmptyState title="Nothing here" description="Add one." />);
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
