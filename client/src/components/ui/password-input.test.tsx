import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PasswordInput } from './password-input';

/**
 * The reveal and the Caps Lock hint both exist to settle the same argument —
 * "it says my password is wrong" — without the user having to guess. What is
 * worth pinning is that neither of them changes what gets submitted, and that
 * the reveal never survives a remount.
 */
function Harness() {
  return (
    <form>
      <label htmlFor="pw">Password</label>
      <PasswordInput id="pw" />
      <button type="submit">Sign in</button>
    </form>
  );
}

const field = () => screen.getByLabelText('Password');

describe('PasswordInput', () => {
  it('hides the password until the reveal is pressed, and hides it again after', async () => {
    render(<Harness />);
    expect(field()).toHaveAttribute('type', 'password');

    await userEvent.click(screen.getByRole('button', { name: /show password/i }));
    expect(field()).toHaveAttribute('type', 'text');

    await userEvent.click(screen.getByRole('button', { name: /hide password/i }));
    expect(field()).toHaveAttribute('type', 'password');
  });

  it('reports its state to assistive technology rather than only swapping an icon', async () => {
    render(<Harness />);
    const toggle = screen.getByRole('button', { name: /show password/i });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: /hide password/i })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not submit the form when the reveal is pressed', async () => {
    // A button without an explicit type submits. On the sign-in screen that
    // means an attempt with a half-typed password, against a rate limiter that
    // allows ten.
    render(<Harness />);
    expect(screen.getByRole('button', { name: /show password/i })).toHaveAttribute('type', 'button');
  });

  it('starts hidden on every mount, so a revealed password is never left behind', async () => {
    const { unmount } = render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: /show password/i }));
    expect(field()).toHaveAttribute('type', 'text');
    unmount();

    render(<Harness />);
    expect(field()).toHaveAttribute('type', 'password');
  });

  it('warns while Caps Lock is on and stops once the field is left', async () => {
    render(<Harness />);
    await userEvent.click(field());

    await userEvent.keyboard('{CapsLock}a');
    expect(screen.getByRole('status')).toHaveTextContent(/caps lock is on/i);

    await userEvent.tab();
    expect(screen.queryByText(/caps lock is on/i)).not.toBeInTheDocument();

    // Leave the key as it was found, so a later test in this file is not typing
    // in capitals without knowing it.
    await userEvent.keyboard('{CapsLock}');
  });

  it('says nothing about Caps Lock when it is off', async () => {
    render(<Harness />);
    await userEvent.click(field());
    await userEvent.keyboard('abc');

    expect(screen.queryByText(/caps lock is on/i)).not.toBeInTheDocument();
  });

  it('stays a normal field: the value is readable and the reveal does not alter it', async () => {
    render(<Harness />);
    await userEvent.type(field(), 'CorrectHorse1!');
    await userEvent.click(screen.getByRole('button', { name: /show password/i }));

    expect(field()).toHaveValue('CorrectHorse1!');
  });
});
