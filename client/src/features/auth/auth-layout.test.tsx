import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { APP_NAME, APP_TAGLINE } from '@/lib/brand';
import { renderWithProviders } from '@/test/render';
import { AuthLayout } from './auth-layout';

describe('AuthLayout', () => {
  it('is a plain form: the business named once, no slogan or feature list', () => {
    renderWithProviders(
      <AuthLayout title="Sign in" subtitle="Use your account.">
        <form aria-label="Sign in" />
      </AuthLayout>,
      { withSession: false },
    );

    expect(screen.getAllByText(APP_NAME)).toHaveLength(1);
    expect(screen.getByText(APP_TAGLINE)).toBeInTheDocument();
    expect(screen.queryByText('Run the shop from one place.')).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
  });

  it('shows the footer beneath the form when one is given', () => {
    renderWithProviders(
      <AuthLayout title="Sign in" subtitle="Use your account." footer="Ask an administrator for access.">
        <form aria-label="Sign in" />
      </AuthLayout>,
      { withSession: false },
    );

    expect(screen.getByText('Ask an administrator for access.')).toBeInTheDocument();
  });
});
