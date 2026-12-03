import { describe, expect, it } from 'vitest';
import { parseSupabaseConfig } from '../../src/lib/validation/supabase-env';

describe('public Supabase configuration', () => {
  it('allows an unconfigured workspace without pretending it is connected', () => {
    expect(parseSupabaseConfig().status).toBe('not_configured');
  });
  it('accepts a valid public configuration', () => {
    expect(
      parseSupabaseConfig('https://example.supabase.co', 'sb_publishable_example').status,
    ).toBe('configured');
  });
  it('rejects incomplete, insecure, malformed and secret configuration', () => {
    expect(parseSupabaseConfig('https://example.supabase.co').status).toBe('invalid');
    expect(parseSupabaseConfig('http://example.com', 'sb_publishable_example').status).toBe(
      'invalid',
    );
    expect(parseSupabaseConfig('not-a-url', 'sb_publishable_example').status).toBe('invalid');
    expect(parseSupabaseConfig('https://example.supabase.co', 'sb_secret_example').status).toBe(
      'invalid',
    );
  });
  it('supports a local Supabase URL', () => {
    expect(parseSupabaseConfig('http://127.0.0.1:54321', 'sb_publishable_example').status).toBe(
      'configured',
    );
  });
});
