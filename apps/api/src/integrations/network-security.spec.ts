import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { AuthRateLimitGuard } from '../auth/guards/auth-rate-limit.guard.js';
import { approvedWebhookEndpoint } from './webhook.security.js';
import { selectAddress, sendWebhook } from './webhook.transport.js';

describe('Network security regression', () => {
  it('accepts only configured HTTPS hosts and rejects ambiguous destinations', () => {
    vi.stubEnv('WEBHOOK_ALLOWED_HOSTS', 'hooks.example.com');
    try {
      expect(approvedWebhookEndpoint('https://hooks.example.com/events')).toBe('https://hooks.example.com/events');
      for (const url of [
        'http://hooks.example.com/', 'https://other.example.com/', 'https://hooks.example.com:8443/',
        'https://hooks.example.com/?q=test', 'https://hooks.example.com/#fragment', 'https://127.0.0.1/',
      ]) expect(() => approvedWebhookEndpoint(url)).toThrow();
    } finally { vi.unstubAllEnvs(); }
  });

  it('rejects mixed, empty, excessive or non-IPv4 answers before dialing', () => {
    const allowed = '93.184.216.34';
    expect(selectAddress([allowed])).toBe(allowed);
    for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '192.168.10.10', '100.64.0.1']) {
      expect(() => selectAddress([allowed, ip])).toThrow();
    }
    expect(() => selectAddress([])).toThrow();
    expect(() => selectAddress(Array<string>(65).fill(allowed))).toThrow();
  });

  it('rejects transport header overrides before DNS', async () => {
    vi.stubEnv('WEBHOOK_ALLOWED_HOSTS', 'hooks.example.com');
    try {
      await expect(sendWebhook('https://hooks.example.com/events', Buffer.from('{}'), {
        Host: 'invalid.example',
      })).rejects.toThrow('Invalid delivery headers');
    } finally { vi.unstubAllEnvs(); }
  });

  it('returns 429 with Retry-After and isolates clients within one instance', async () => {
    const reflector = new Reflector();
    Object.defineProperty(reflector, 'getAllAndOverride', {
      value: () => ({ name: 'local-regression', limit: 1, durationSeconds: 30, keyBy: 'ip' }),
    });
    const guard = new AuthRateLimitGuard(reflector);
    const setHeader = vi.fn();
    const context = (ip: string) => ({
      getHandler: () => undefined, getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => ({ ip }), getResponse: () => ({ setHeader }) }),
    }) as unknown as ExecutionContext;
    const client = context('192.0.2.1');
    expect(await guard.canActivate(client)).toBe(true);
    await expect(guard.canActivate(client)).rejects.toMatchObject({ status: 429 });
    expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(setHeader).toHaveBeenCalledWith('Retry-After', expect.stringMatching(/^[1-9][0-9]*$/));
    expect(await guard.canActivate(context('192.0.2.2'))).toBe(true);
  });
});
