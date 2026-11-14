import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SegmentedControl } from './segmented-control';

describe('SegmentedControl', () => {
  it('marks the chosen option pressed and reports a new choice', async () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        label="Chart period"
        value="30"
        options={[
          { value: '7', label: '7 days' },
          { value: '30', label: '30 days' },
        ]}
        onChange={onChange}
      />,
    );

    expect(screen.getByRole('group', { name: 'Chart period' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(screen.getByRole('button', { name: '7 days' }));

    expect(onChange).toHaveBeenCalledWith('7');
  });
});
