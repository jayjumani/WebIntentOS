import Link from 'next/link';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getSupabaseConfig } from '@/lib/validation/supabase-env';
import { signIn, signOut } from './actions';

export const dynamic = 'force-dynamic';

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; confirmation?: string }>;
}) {
  const { error, confirmation } = await searchParams;
  const configured = getSupabaseConfig().status === 'configured';
  let signedIn = false;
  if (configured) {
    try {
      const supabase = await createSupabaseServerClient();
      const { data } = await supabase.auth.getUser();
      signedIn = Boolean(data.user);
    } catch {
      // An unavailable or expired session must not be treated as authenticated.
    }
  }
  return (
    <main className="auth-page">
      <div className="auth-card">
        <Link href="/" className="auth-brand">
          WebIntent<span>OS</span>
        </Link>
        {confirmation === 'success' && signedIn && (
          <p role="status">Your email has been confirmed and you are signed in.</p>
        )}
        {confirmation === 'failed' && (
          <p className="auth-message" role="alert">
            The confirmation link is invalid or expired. Open it in the browser used to register,
            try signing in, or contact support for a new link.
          </p>
        )}
        {signedIn ? (
          <>
            <h1>Account</h1>
            <p>You are signed in.</p>
            <form action={signOut}>
              <button className="auth-submit">Sign out</button>
            </form>
            <Link className="auth-back" href="/">
              Back to overview
            </Link>
          </>
        ) : (
          <>
            <h1>Sign in</h1>
            <p>Sign in to your workspace.</p>
            {!configured || error === 'unavailable' ? (
              <p className="auth-message" role="alert">
                Sign-in is unavailable. Contact your administrator.
              </p>
            ) : null}
            {configured && error === 'invalid' ? (
              <p className="auth-message" role="alert">
                Unable to sign in. Check your credentials and try again.
              </p>
            ) : null}
            <form action={signIn} className="auth-form">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                maxLength={254}
                required
                disabled={!configured}
              />
              <label htmlFor="password">Password</label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                maxLength={256}
                required
                disabled={!configured}
              />
              <button className="auth-submit" disabled={!configured}>
                Sign in
              </button>
            </form>
            <Link className="auth-back" href="/register">
              Create an account
            </Link>
            <Link className="auth-back" href="/">
              Back to overview
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
