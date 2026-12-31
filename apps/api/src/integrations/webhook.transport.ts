import { resolve4 } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIPv4 } from 'node:net';
import { approvedWebhookEndpoint } from './webhook.security.js';

export class DestinationRejected extends Error {}
const denied = new BlockList();
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24', '192.52.193.0/24',
  '192.88.99.0/24', '192.168.0.0/16', '192.175.48.0/24', '198.18.0.0/15',
  '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4', '168.63.129.16/32',
]) {
  const [addr, bits] = cidr.split('/');
  denied.addSubnet(addr, Number(bits), 'ipv4');
}

export function selectAddress(records: string[]): string {
  if (!records.length || records.length > 64 || records.some(ip => !isIPv4(ip) || denied.check(ip, 'ipv4'))) {
    throw new DestinationRejected('Destination not permitted');
  }
  return records[0];
}

export type WebhookPost = (endpoint: string, body: Buffer, headers: Record<string, string>) => Promise<number>;

export const sendWebhook: WebhookPost = async (endpoint, body, headers) => {
  const url = new URL(approvedWebhookEndpoint(endpoint));
  if (body.length > 65536) throw new DestinationRejected('Body too large');
  const permitted = new Set(['x-warehouse-timestamp', 'x-warehouse-delivery', 'x-warehouse-signature', 'idempotency-key']);
  const names = Object.keys(headers).map(name => name.toLowerCase());
  if (new Set(names).size !== names.length || names.some(name => !permitted.has(name)) ||
      Object.values(headers).some(value => typeof value !== 'string' || value.length > 1024 || /[\r\n]/.test(value))) {
    throw new DestinationRejected('Invalid delivery headers');
  }
  const signal = AbortSignal.timeout(6000);
  // One bounded A lookup. Connect directly to the vetted IP, retaining the TLS name.
  const ip = selectAddress(await Promise.race([
    resolve4(url.hostname + '.'),
    new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('Timeout')), { once: true })),
  ]));
  signal.throwIfAborted();
  return new Promise<number>((resolve, reject) => {
    const req = request({
      hostname: ip, family: 4, port: 443, servername: url.hostname, rejectUnauthorized: true, minVersion: 'TLSv1.2',
      agent: false, signal, method: 'POST', path: url.pathname, maxHeaderSize: 16384,
      headers: { ...headers, Host: url.hostname, 'Content-Type': 'application/json', 'Content-Length': body.length },
    }, res => {
      // Only status is needed. Never follow redirects or retain response content.
      res.on('error', reject);
      if (res.statusCode) resolve(res.statusCode);
      else reject(new Error('Missing status'));
      res.destroy();
    });
    req.on('error', reject);
    req.end(body);
  });
};
