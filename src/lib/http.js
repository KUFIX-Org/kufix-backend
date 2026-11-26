export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function val(value) {
  return String(value ?? '').trim();
}

export function requireValidId(id, message = 'Invalid identifier') {
  if (!UUID.test(String(id || ''))) {
    const error = new Error(message);
    error.status = 400;
    throw error;
  }
  return String(id);
}

export function assert(condition, message, status = 400) {
  if (!condition) {
    const error = new Error(message);
    error.status = status;
    throw error;
  }
}
