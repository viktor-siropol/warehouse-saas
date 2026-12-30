import { describe, expect, it } from 'vitest';
import { maskedActor, jobFailure, jobView, exportAvailable } from './job-privacy.js';

describe('Report and job privacy', () => {
  it('projects only a masked identity', () => {
    const actor = { id: 'one', email: 'private', other: 'private' };
    expect(maskedActor(actor)).toEqual({ id: 'one', firstName: '***', lastName: '***', email: '***' });
  });
  it('keeps failure state without diagnostic text', () => {
    expect(jobFailure(null)).toBe(null);
    expect(jobFailure('private')).toBe('Job processing failed');
  });
  it('removes identifying file names without mutating jobs', () => {
    const row = { createdBy: { id: 'one', email: 'private' }, lastError: 'private', inputFileName: 'private.csv', totalRows: 2 };
    expect(JSON.stringify(jobView(row)).includes('private')).toBe(false);
    expect(jobView(row).totalRows).toBe(2);
    expect(row.inputFileName).toBe('private.csv');
  });
  it('permits only completed product exports', () => {
    expect(exportAvailable('PRODUCT_EXPORT', 'SUCCEEDED')).toBe(true);
    expect(exportAvailable('PRODUCT_IMPORT', 'SUCCEEDED')).toBe(false);
    expect(exportAvailable('PRODUCT_EXPORT', 'FAILED')).toBe(false);
    expect(exportAvailable('PRODUCT_EXPORT', 'PROCESSING')).toBe(false);
  });
});
