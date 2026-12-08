import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { sameOrigin } from '@/lib/workflows/http';

vi.mock('server-only', () => ({}));

describe('same-origin checks with NextRequest loopback normalization', () => {
  const request = (url: string, origin: string, host: string) =>
    new NextRequest(url, { headers: { origin, host } });

  it('accepts the real IPv4 host after Next normalizes the request URL', () => {
    const input = request('http://127.0.0.1:3214/api', 'http://127.0.0.1:3214', '127.0.0.1:3214');
    expect(new URL(input.url).hostname).toBe('localhost');
    expect(sameOrigin(input)).toBe(true);
  });
  it('does not treat localhost and IPv4 as the same browser origin', () => {
    expect(
      sameOrigin(request('http://127.0.0.1:3214/api', 'http://localhost:3214', '127.0.0.1:3214')),
    ).toBe(false);
    expect(
      sameOrigin(request('http://localhost:3214/api', 'http://127.0.0.1:3214', 'localhost:3214')),
    ).toBe(false);
  });
  it('keeps IPv6 and other IPv4 loopback addresses distinct', () => {
    const ipv6 = request('http://[::1]:3214/api', 'http://[::1]:3214', '[::1]:3214');
    expect(new URL(ipv6.url).hostname).toBe('localhost');
    expect(sameOrigin(ipv6)).toBe(true);
    expect(
      sameOrigin(request('http://[::1]:3214/api', 'http://localhost:3214', '[::1]:3214')),
    ).toBe(false);
    expect(
      sameOrigin(request('http://127.0.0.2:3214/api', 'http://127.0.0.2:3214', '127.0.0.2:3214')),
    ).toBe(true);
    expect(
      sameOrigin(request('http://127.0.0.2:3214/api', 'http://127.0.0.1:3214', '127.0.0.2:3214')),
    ).toBe(false);
  });
  it('rejects a different port, scheme, host or missing origin', () => {
    expect(
      sameOrigin(request('http://127.0.0.1:3214/api', 'http://127.0.0.1:3215', '127.0.0.1:3214')),
    ).toBe(false);
    expect(
      sameOrigin(request('http://127.0.0.1:3214/api', 'https://127.0.0.1:3214', '127.0.0.1:3214')),
    ).toBe(false);
    expect(
      sameOrigin(request('http://127.0.0.1:3214/api', 'https://evil.invalid', '127.0.0.1:3214')),
    ).toBe(false);
    expect(
      sameOrigin(
        new NextRequest('http://127.0.0.1:3214/api', { headers: { host: '127.0.0.1:3214' } }),
      ),
    ).toBe(false);
  });
  it('preserves ordinary same-origin checks', () => {
    expect(
      sameOrigin(request('https://app.example/api', 'https://app.example', 'app.example')),
    ).toBe(true);
    expect(
      sameOrigin(request('https://app.example/api', 'https://evil.invalid', 'app.example')),
    ).toBe(false);
  });
});
