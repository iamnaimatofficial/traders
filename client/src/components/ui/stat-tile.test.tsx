import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { StatGrid, StatTile } from './stat-tile';

const renderPlain = (ui: Parameters<typeof renderWithProviders>[0]) => renderWithProviders(ui, { withSession: false });

describe('StatTile', () => {
  it('keeps label, figure and detail in one card with no div between them', () => {
    renderPlain(<StatTile label="Cash in hand" value="Rs 1,200.00" detail="Rs 50.00 in today" />);

    const tile = screen.getByText('Cash in hand').closest('div') as HTMLElement;
    expect(tile).toHaveAttribute('data-slot', 'card');
    expect(within(tile).getByText('Rs 1,200.00')).toBeInTheDocument();
    expect(within(tile).getByText('Rs 50.00 in today')).toBeInTheDocument();
  });

  it('shows a dash for a figure that has not arrived, never a blank or a zero', () => {
    renderPlain(<StatTile label="Sales" value={undefined} />);

    const tile = screen.getByText('Sales').closest('div') as HTMLElement;
    expect(within(tile).getByText('—')).toBeInTheDocument();
  });

  it('draws no icon or decoration, even as a link', () => {
    const { container } = renderPlain(<StatTile label="Low stock" value={2} to="/stock" />);

    expect(container.querySelector('svg')).toBeNull();
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', '/stock');
    expect(within(link).getByText('Low stock')).toBeInTheDocument();
  });

  it('colours the figure only when the figure is a state', () => {
    renderPlain(
      <>
        <StatTile label="Net profit" value="-Rs 5.00" tone="danger" />
        <StatTile label="Sales" value="Rs 9.00" />
      </>,
    );

    expect(screen.getByText('-Rs 5.00')).toHaveClass('text-danger');
    expect(screen.getByText('Rs 9.00')).toHaveClass('text-ink');
  });

  it('keeps the size of a supporting figure beside its colour', () => {
    // Guards the class merge: a size and a colour passed together must both survive.
    renderPlain(<StatTile label="Low stock" value={3} tone="warning" emphasis="secondary" />);

    expect(screen.getByText('3')).toHaveClass('text-h3', 'text-warning');
  });
});

describe('StatGrid', () => {
  it('names a titled strip as a region holding its figures', () => {
    renderPlain(
      <StatGrid title="Today">
        <StatTile label="Sales" value="Rs 1.00" />
      </StatGrid>,
    );

    expect(within(screen.getByRole('region', { name: 'Today' })).getByText('Sales')).toBeInTheDocument();
  });

  it('is not a landmark when it has no title', () => {
    renderPlain(
      <StatGrid>
        <StatTile label="Sales" value="Rs 1.00" />
      </StatGrid>,
    );

    expect(screen.queryByRole('region')).toBeNull();
  });

  it('keeps rows even: three figures share one row, six make two rows of three', () => {
    const grid = (count: number) => {
      const { container, unmount } = renderPlain(
        <StatGrid>
          {Array.from({ length: count }, (_, index) => (
            <StatTile key={index} label={`Figure ${index}`} value={index} />
          ))}
        </StatGrid>,
      );
      const classes = (container.querySelector('.grid') as HTMLElement).className;
      unmount();
      return classes;
    };

    expect(grid(3)).toContain('lg:grid-cols-3');
    expect(grid(4)).toContain('lg:grid-cols-4');
    expect(grid(6)).toContain('lg:grid-cols-3');
  });

  it('ignores a figure that is conditionally absent', () => {
    const showLimit = false;
    const { container } = renderPlain(
      <StatGrid>
        <StatTile label="Balance" value="Rs 1.00" />
        <StatTile label="Opening balance" value="Rs 0.00" />
        {showLimit && <StatTile label="Credit limit" value="Rs 5.00" />}
      </StatGrid>,
    );

    expect((container.querySelector('.grid') as HTMLElement).className).toContain('lg:grid-cols-2');
  });
});
