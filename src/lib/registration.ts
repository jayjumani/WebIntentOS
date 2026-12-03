import { z } from 'zod';

const registrationSchema = z
  .object({
    email: z.string().trim().pipe(z.email().max(254)),
    password: z
      .string()
      .min(8)
      .refine((value) => new TextEncoder().encode(value).length <= 72),
    confirmPassword: z.string(),
  })
  .refine((value) => value.password === value.confirmPassword);

export type RegistrationState = { status: 'idle' | 'invalid' | 'unavailable' | 'check_email' };

export async function registerAccount(
  form: { email: unknown; password: unknown; confirmPassword: unknown },
  dependencies: {
    ready: () => Promise<boolean>;
    signUp: (credentials: { email: string; password: string }) => Promise<boolean>;
  },
): Promise<RegistrationState> {
  const parsed = registrationSchema.safeParse(form);
  if (!parsed.success) return { status: 'invalid' };
  try {
    if (!(await dependencies.ready())) {
      console.warn('Registration readiness unavailable.');
      return { status: 'unavailable' };
    }
  } catch {
    console.warn('Registration readiness unavailable.');
    return { status: 'unavailable' };
  }
  try {
    const { email, password } = parsed.data;
    if (!(await dependencies.signUp({ email, password })))
      console.warn('Registration attempt could not be confirmed.');
  } catch {
    console.warn('Registration attempt could not be confirmed.');
  }
  // Provider errors, duplicate responses and uncertain outcomes have the same public result.
  return { status: 'check_email' };
}
