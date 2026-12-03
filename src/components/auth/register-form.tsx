'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { register } from '@/app/register/actions';
import type { RegistrationState } from '@/lib/registration';

const initialState: RegistrationState = { status: 'idle' };

export function RegisterForm() {
  const [state, action, pending] = useActionState(register, initialState);
  return (
    <>
      {state.status === 'check_email' ? (
        <p role="status">
          If registration was completed, open the confirmation email in this browser or sign in. If
          you do not receive an email, try signing in or contact support.
        </p>
      ) : (
        <>
          {state.status === 'invalid' && (
            <p className="auth-message" role="alert">
              Enter a valid email and matching passwords of at least 8 characters and at most 72
              bytes.
            </p>
          )}
          {state.status === 'unavailable' && (
            <p className="auth-message" role="alert">
              Registration could not be confirmed. If you already have an account, sign in;
              otherwise try later or contact support.
            </p>
          )}
          <form action={action} className="auth-form">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              required
              disabled={pending}
            />
            <label htmlFor="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              required
              disabled={pending}
            />
            <label htmlFor="confirmPassword">Confirm password</label>
            <input
              id="confirmPassword"
              name="confirmPassword"
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              required
              disabled={pending}
            />
            <button type="submit" className="auth-submit" disabled={pending}>
              {pending ? 'Creating account…' : 'Create account'}
            </button>
          </form>
        </>
      )}
      <Link className="auth-back" href="/sign-in">
        Already have an account? Sign in
      </Link>
    </>
  );
}
