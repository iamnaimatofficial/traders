import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ChangeChip, MoneyText } from './money-text';

describe('MoneyText', () => {
  it('keeps the whole amount as one readable string for screen readers and searches', () => {
    render(
      <p>
        <MoneyText value="4350" currency="PKR" />
      </p>,
    );
    expect(screen.getByText(/4,350\.00/)).toBeInTheDocument();
  });

  it('draws the rupee prefix and the paisa as their own quieter pieces', () => {
    const { container } = render(<MoneyText value="4350" currency="PKR" />);
    expect(container.querySelector('.money-cur')).toHaveTextContent('Rs');
    expect(container.querySelector('.money-dec')).toHaveTextContent('.00');
  });

  it('shows a dash, unsplit, when there is no amount', () => {
    render(<MoneyText value={null} />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });
});

describe('ChangeChip', () => {
  it('says "New" when there is nothing to compare with', () => {
    render(<ChangeChip percent={null} />);
    expect(screen.getByText('New')).toBeInTheDocument();
  });

  it('marks a rise in emerald and a fall in rose, with the size as a percentage', () => {
    render(
      <>
        <ChangeChip percent="12.0" />
        <ChangeChip percent="-4.0" />
      </>,
    );
    expect(screen.getByText('12%')).toHaveClass('text-success');
    expect(screen.getByText('4%')).toHaveClass('text-danger');
    // The direction is spoken, not left to the arrow's colour.
    expect(screen.getByText(/^Down/)).toHaveClass('sr-only');
  });
});
