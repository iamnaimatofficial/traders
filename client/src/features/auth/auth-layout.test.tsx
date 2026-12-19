import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { APP_NAME, APP_SHORT_NAME, APP_TAGLINE } from '@/lib/brand';
import { renderWithProviders } from '@/test/render';
import { AuthLayout } from './auth-layout';

/** What a screen reader can reach: anything inside an `aria-hidden` subtree is not. */
const announced = (elements: HTMLElement[]) => elements.filter((element) => !element.closest('[aria-hidden="true"]'));

function renderLayout(footer?: string) {
  return renderWithProviders(
    <AuthLayout title="Sign in" subtitle="Use your account." footer={footer}>
      <form aria-label="Sign in" />
    </AuthLayout>,
    { withSession: false },
  );
}

describe('AuthLayout', () => {
  it('names the shop once and carries no slogan or feature list', () => {
    renderLayout();

    expect(announced(screen.getAllByText(APP_NAME))).toHaveLength(1);
    expect(screen.getByText(APP_TAGLINE)).toBeInTheDocument();
    expect(screen.queryByText('Run the shop from one place.')).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
  });

  it('puts the shop’s initials in the mark, as the sidebar does', () => {
    renderLayout();

    expect(screen.getAllByText(APP_SHORT_NAME).length).toBeGreaterThan(0);
  });

  it('draws the sales slip for the eye only, so it adds nothing to read out', () => {
    renderLayout();

    // The slip repeats the shop's name and says "Sales invoice", "Total" and
    // "Paid". All of that is picture, not information: none of it may be
    // reachable by a screen reader.
    for (const word of ['Sales invoice', 'Total', 'Paid']) {
      expect(screen.getByText(word).closest('[aria-hidden="true"]')).not.toBeNull();
    }
    expect(announced(screen.queryAllByText(/\d/))).toHaveLength(0);
  });

  it('has exactly one theme control, still a labelled radio group', () => {
    renderLayout();

    expect(screen.getAllByRole('radiogroup', { name: 'Theme' })).toHaveLength(1);
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });

  it('shows the footer beneath the form when one is given', () => {
    renderLayout('Ask an administrator for access.');

    expect(screen.getByText('Ask an administrator for access.')).toBeInTheDocument();
  });

  it('leaves the footer out when none is given', () => {
    renderLayout();

    expect(screen.queryByText('Ask an administrator for access.')).toBeNull();
  });
});
