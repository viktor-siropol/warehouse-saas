import { describe, expect, it } from 'vitest';
import { storedAuditMetadata, auditSummary, httpFields, publicFailure, diagnosticId } from './safe-observability.js';

describe('Safe diagnostics and audit projections', () => {
  it('uses the route template only', () => {
    const req = { method: 'GET', route: { path: '/organizations/:organizationId/customers' },
      requestId: 'private', path: '/private', headers: { authorization: 'private' }, user: { id: 'private' } };
    expect(httpFields(req)).toEqual({ method: 'GET', path: req.route.path, requestId: diagnosticId(req) });
  });
  it('drops unmatched URLs and custom methods', () => {
    const req = { method: 'private', route: { path: '/foo?token=private' } };
    expect(httpFields(req).path).toBe('[unmatched]');
    expect(httpFields(req).method).toBe('OTHER');
  });
  it('separates correlation ids for independent requests', () => {
    const req = {};
    expect(diagnosticId(req)).toBe(diagnosticId(req));
    expect(diagnosticId(req) === diagnosticId({})).toBe(false);
  });
  it('hides exception data on server errors', () => {
    expect(publicFailure(500, { message: 'private', stack: 'private' }).message).toBe('Internal server error');
    expect(publicFailure(503, 'private').message).toBe('Service Unavailable');
  });
  it('keeps validation response shape without field names or values', () => {
    expect(publicFailure(400, { message: ['private'] }).message).toEqual(['Invalid request data']);
  });
  it('does not echo unmatched URLs or conflicts', () => {
    expect(publicFailure(404, 'Cannot GET /private').message).toBe('Not Found');
    expect(publicFailure(409, { message: 'private' }).message).toBe('Conflict');
  });
  it('preserves approved nested quantities but drops free text', () => {
    expect(auditSummary({ note: 'private', items: [{ quantity: '2.125', phone: 'private' }] }))
      .toEqual({ items: [{ quantity: '2.125' }] });
  });
  it('checks values even inside permitted fields', () => {
    expect(auditSummary({ productId: 'private', status: 'private', quantity: 'private',
      scopes: ['inventory:read', 'private'], secret: 'private' })).toEqual({ scopes: ['inventory:read'] });
  });
  it('preserves typed ledger fields without publishing history reasons', () => {
    const id = '00000000-0000-4000-8000-000000000022';
    const receipt = { operationId: id, purchaseReceiptId: null, stockMovementId: id };
    expect(storedAuditMetadata('PRODUCT_SERIAL_RECEIVED', { ...receipt, note: 'private' })).toEqual(receipt);
    expect(storedAuditMetadata('PRODUCT_LOT_RECEIVED', { purchaseReceiptId: id })).toEqual({ purchaseReceiptId: id });
    expect(storedAuditMetadata('PRODUCT_SERIAL_TRANSFERRED', { destinationStockMovementId: id }))
      .toEqual({ destinationStockMovementId: id });
    expect(storedAuditMetadata('STOCKTAKE_STARTED', { movementCount: 0 })).toEqual({ movementCount: 0 });
    expect(storedAuditMetadata('STOCKTAKE_STARTED', { movementCount: -1, operationId: 'private' })).toEqual({});
    const recall = storedAuditMetadata('PRODUCT_LOT_RECALLED', { reason: 'internal', token: 'private' });
    expect(recall).toEqual({ reason: 'internal' });
    expect(auditSummary(recall)).toEqual({});
    expect(storedAuditMetadata('SALES_ORDER_CREATED', { reason: 'private', movementCount: 1 })).toEqual({});
  });
  it('keeps identifiers, status and counts', () => {
    const data = { productId: '00000000-0000-4000-8000-000000000022', status: 'RECEIVED', serialCount: 3 };
    expect(auditSummary(data)).toEqual(data);
  });
  it('rejects unknown structures and handles null', () => {
    expect(auditSummary(null)).toEqual({});
    expect(auditSummary({ payload: { email: 'private' }, passwordHash: 'private', debug: true })).toEqual({});
  });
});
