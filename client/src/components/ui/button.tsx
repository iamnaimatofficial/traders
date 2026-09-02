import { forwardRef } from 'react';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { buttonVariants } from './button-variants';
import type { ButtonSize, ButtonVariant } from './button-variants';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /**
   * Shows a spinner and disables the button. Every mutating button in the app
   * sets this, which is what prevents duplicate submissions.
   */
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = 'primary', size = 'md', loading = false, disabled, children, type = 'button', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonVariants({ variant, size, className })}
      {...props}
    >
      {loading && <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
});

export interface ButtonLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** An in-app route. Omit and pass `href` for an API URL or external target. */
  to?: string;
}

/**
 * A link that looks like a button.
 *
 * A separate component rather than an `as`/`asChild` prop: the difference
 * between a link and a button is not cosmetic — it decides the element, the
 * role, and whether Enter or Space activates it — so it should be obvious at the
 * call site which is being rendered. Several screens assert `getByRole('link')`
 * on exactly these controls.
 */
export const ButtonLink = forwardRef<HTMLAnchorElement, ButtonLinkProps>(function ButtonLink(
  { className, variant = 'secondary', size = 'sm', to, children, ...props },
  ref,
) {
  const classes = buttonVariants({ variant, size, className });

  if (to) {
    return (
      <Link ref={ref} to={to} className={classes} {...props}>
        {children}
      </Link>
    );
  }

  return (
    <a ref={ref} className={classes} {...props}>
      {children}
    </a>
  );
});
