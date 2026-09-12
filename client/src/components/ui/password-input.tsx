import { forwardRef, useState } from 'react';
import type { InputHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Input } from './field';

/**
 * A password field that can be read back, and that says when Caps Lock is on.
 *
 * Both exist for the same reason: the commonest cause of a failed sign-in is a
 * password that was typed correctly into a box that could not be checked. A
 * reveal turns "it says my password is wrong" into something the person can
 * settle themselves, and the Caps Lock hint catches the one typo a reveal does
 * not make obvious — a correct password in the wrong case looks identical.
 *
 * The toggle is a real `<button type="button">`: rendering it as a div would
 * leave it off the tab order, and leaving off `type` would make it submit the
 * form, which on this screen means attempting a sign-in with a half-typed
 * password and burning one of the ten attempts the rate limiter allows.
 *
 * It starts hidden on every mount and is never remembered. A revealed password
 * left over from the last visit is a shoulder-surfing hazard the user did not
 * ask for.
 */
export const PasswordInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function PasswordInput({ className, onKeyDown, onKeyUp, onBlur, ...props }, ref) {
    const [revealed, setRevealed] = useState(false);
    const [capsLock, setCapsLock] = useState(false);

    // Read from the event rather than tracked from keystrokes: the browser
    // reports the actual modifier state, so it is right even when the key was
    // pressed before this field had focus.
    const readCapsLock = (event: React.KeyboardEvent<HTMLInputElement>) => {
      setCapsLock(event.getModifierState('CapsLock'));
    };

    return (
      <>
        <div className="relative">
          <Input
            ref={ref}
            type={revealed ? 'text' : 'password'}
            className={cn('pr-11', className)}
            onKeyDown={(event) => {
              readCapsLock(event);
              onKeyDown?.(event);
            }}
            onKeyUp={(event) => {
              readCapsLock(event);
              onKeyUp?.(event);
            }}
            onBlur={(event) => {
              // The warning is about what is being typed now; leaving the field
              // ends that, and a hint left behind under an empty box is noise.
              setCapsLock(false);
              onBlur?.(event);
            }}
            {...props}
          />
          <button
            type="button"
            // Deliberately out of the tab order. The keyboard path from the
            // password field is straight to the submit button, and a stop in
            // between is a tax on everyone to serve a control that changes
            // nothing about what gets submitted.
            tabIndex={-1}
            aria-label={revealed ? 'Hide password' : 'Show password'}
            aria-pressed={revealed}
            className={cn(
              'absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-md',
              'text-ink-subtle transition hover:text-ink',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
            )}
            onClick={() => setRevealed((shown) => !shown)}
          >
            {revealed ? <EyeOff aria-hidden className="h-4 w-4" /> : <Eye aria-hidden className="h-4 w-4" />}
          </button>
        </div>

        {/* `role="status"` rather than an alert: it is a heads-up about the
            keyboard, not a failure, and an assertive announcement on every
            keystroke would talk over the person typing. */}
        {capsLock && (
          <p role="status" className="mt-1.5 text-caption font-medium text-warning">
            Caps Lock is on.
          </p>
        )}
      </>
    );
  },
);
