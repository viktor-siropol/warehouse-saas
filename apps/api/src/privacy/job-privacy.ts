export function maskedActor(actor: { id: string }) {
  return { id: actor.id, firstName: '***', lastName: '***', email: '***' };
}

export function jobFailure(value: string | null) {
  return value === null ? null : 'Job processing failed';
}

export function jobView<T extends { createdBy: { id: string }; lastError: string | null; inputFileName: string | null }>(row: T) {
  const { createdBy, lastError, inputFileName, ...fields } = row;
  return { ...fields, createdBy: maskedActor(createdBy), lastError: jobFailure(lastError),
    inputFileName: inputFileName === null ? null : 'products-import.csv' };
}

export function exportAvailable(type: string, status: string) {
  return type === 'PRODUCT_EXPORT' && status === 'SUCCEEDED';
}
