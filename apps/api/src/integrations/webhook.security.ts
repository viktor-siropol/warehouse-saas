import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';

export function approvedWebhookEndpoint(raw: string): string {
  const invalid = () => new BadRequestException('Expected an approved HTTPS webhook endpoint');
  if (raw.length > 2048 || !/^https:\/\/[a-z0-9.-]+(\/[^?#]*)?$/i.test(raw) ||
    /[\s\\]/.test(raw) || Array.from(raw).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) throw invalid();
  let url: URL;
  try { url = new URL(raw); } catch { throw invalid(); }
  const host = url.hostname;
  if (url.protocol !== 'https:' || isIP(host) || !host.includes('.') || host.length > 253 ||
      host.split('.').some(s => !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) ||
      /\.(localhost|local|internal|home|lan|arpa)$/.test(host) || url.href.length > 2048) throw invalid();
  const allow = (process.env.WEBHOOK_ALLOWED_HOSTS ?? '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  if (!allow.length) throw new ServiceUnavailableException('Webhook hosts are not configured');
  if (!allow.includes(host)) throw invalid();
  return url.href;
}

function master() {
  const value = process.env.WEBHOOK_SIGNING_KEY_V1;
  if (!value || !/^[a-f0-9]{64}$/i.test(value)) throw new ServiceUnavailableException('Webhook signing is not configured');
  return Buffer.from(value, 'hex');
}

function derive(org: string, id: string, nonce: string): string {
  return 'whsec_' + createHmac('sha256', master())
    .update(['warehouse.webhook.v1', org.toLowerCase(), id.toLowerCase(), nonce].join(':')).digest('base64url');
}

export function createWebhookSecret(org: string, id: string) {
  const nonce = randomBytes(32).toString('hex');
  const signingSecret = derive(org, id, nonce);
  const check = createHmac('sha256', signingSecret).update('warehouse.key.check.v1').digest('hex');
  return { signingSecret, signingSecretRef: 'v1:' + nonce + ':' + check };
}

export function signWebhook(sub: { id: string; organizationId: string; signingSecretRef: string },
  deliveryId: string, body: Buffer, time = Math.floor(Date.now() / 1000)) {
  const parts = /^v1:([a-f0-9]{64}):([a-f0-9]{64})$/.exec(sub.signingSecretRef);
  if (!parts || !/^[a-f0-9-]{36}$/i.test(deliveryId) || !Number.isSafeInteger(time) || time < 1) {
    throw new Error('Invalid webhook signing context');
  }
  const secret = derive(sub.organizationId, sub.id, parts[1]);
  const check = createHmac('sha256', secret).update('warehouse.key.check.v1').digest();
  if (!timingSafeEqual(check, Buffer.from(parts[2], 'hex'))) throw new Error('Webhook signing key mismatch');
  const signature = createHmac('sha256', secret).update(time + '.' + deliveryId + '.').update(body).digest('hex');
  return { 'X-Warehouse-Timestamp': String(time), 'X-Warehouse-Delivery': deliveryId,
    'X-Warehouse-Signature': 'v1=' + signature };
}
