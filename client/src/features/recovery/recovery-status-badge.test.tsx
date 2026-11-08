import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RecoveryStatusBadge } from './recovery-status-badge';

describe('RecoveryStatusBadge', () => {
  it('says Late in the warning tone', () => {
    render(<RecoveryStatusBadge status="LATE" paused={false} />);
    expect(screen.getByText('Late')).toHaveClass('text-warning');
  });

  it('says Warning in the danger tone', () => {
    render(<RecoveryStatusBadge status="WARNING" paused={false} />);
    expect(screen.getByText('⚠ Warning')).toHaveClass('text-destructive');
  });

  it('says Needs a visit in the danger tone', () => {
    render(<RecoveryStatusBadge status="NEEDS_VISIT" paused={false} />);
    expect(screen.getByText('Needs a visit')).toHaveClass('text-destructive');
  });

  it('adds a neutral Paused badge beside the status', () => {
    render(<RecoveryStatusBadge status="LATE" paused />);
    expect(screen.getByText('Late')).toBeInTheDocument();
    expect(screen.getByText('Paused')).toHaveClass('text-muted-foreground');
  });

  it('shows Paused alone when there is no status to show', () => {
    render(<RecoveryStatusBadge status="NOT_DUE" paused />);
    expect(screen.getByText('Paused')).toBeInTheDocument();
  });

  it.each(['CLEAR', 'NOT_DUE'] as const)('shows nothing for %s', (status) => {
    const { container } = render(<RecoveryStatusBadge status={status} paused={false} />);
    expect(container).toBeEmptyDOMElement();
  });
});
