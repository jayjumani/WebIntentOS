import { timingSafeEqual } from 'node:crypto';

export const CONFIRMATION_COOKIE = 'wi_signup_state';

export type ConfirmationClient = {
  auth: {
    verifyOtp: (params: { token_hash: string; type: 'email' }) => Promise<{
      data: { session: unknown | null };
      error: unknown;
    }>;
  };
};

export async function confirmEmail(
  params: URLSearchParams,
  client: () => Promise<ConfirmationClient>,
  cookieState: string | undefined,
): Promise<boolean> {
  if (
    [...params.keys()].some((key) => !['token_hash', 'type', 'state'].includes(key)) ||
    params.getAll('token_hash').length !== 1 ||
    params.getAll('type').length !== 1 ||
    params.getAll('state').length !== 1 ||
    params.get('type') !== 'email'
  )
    return false;
  const token = params.get('token_hash');
  const state = params.get('state');
  if (!token || !/^[A-Za-z0-9_-]{16,512}$/.test(token)) return false;
  if (
    !state ||
    !cookieState ||
    !/^[A-Za-z0-9_-]{43}$/.test(state) ||
    !/^[A-Za-z0-9_-]{43}$/.test(cookieState) ||
    !timingSafeEqual(Buffer.from(state), Buffer.from(cookieState))
  )
    return false;
  try {
    const supabase = await client();
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: token, type: 'email' });
    return !error && Boolean(data.session);
  } catch {
    return false;
  }
}

export async function confirmationResponse(
  request: Request,
  client: () => Promise<ConfirmationClient>,
  cookieState: string | undefined,
) {
  const confirmed = await confirmEmail(new URL(request.url).searchParams, client, cookieState);
  return new Response(null, {
    status: 303,
    headers: {
      Location: confirmed ? '/sign-in?confirmation=success' : '/sign-in?confirmation=failed',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
