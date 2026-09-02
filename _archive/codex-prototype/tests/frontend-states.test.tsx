// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/states';

describe('shared frontend states', () => {
  it('renders loading, error, and empty messages accessibly', () => {
    const { rerender } = render(<LoadingState label="Loading products…" />);
    expect(screen.getByText('Loading products…')).toBeInTheDocument();
    rerender(<ErrorState message="Products could not be loaded." />);
    expect(screen.getByText('Products could not be loaded.')).toBeInTheDocument();
    rerender(<EmptyState title="No products" description="Add the first product." />);
    expect(screen.getByText('No products')).toBeInTheDocument();
  });
});
