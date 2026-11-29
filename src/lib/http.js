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

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MAX_OFFSET = 100_000;

function positiveInteger(value, name, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw httpError(400, `${name} must be a positive integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw httpError(400, `${name} is outside the supported range`);
  }
  return parsed;
}

export function parsePagination(query = {}, { defaultLimit = DEFAULT_PAGE_SIZE } = {}) {
  const page = positiveInteger(query.page, 'page', 1);
  const limit = positiveInteger(query.limit, 'limit', defaultLimit);
  assert(limit <= MAX_PAGE_SIZE, `limit cannot exceed ${MAX_PAGE_SIZE}`);
  const offset = (page - 1) * limit;
  assert(offset <= MAX_OFFSET, 'page is outside the supported range');
  return { page, limit, offset };
}

export async function paginate(query, { page, limit, offset }) {
  const rows = await query.limit(limit + 1).offset(offset);
  return {
    items: rows.slice(0, limit),
    pagination: { page, limit, hasNextPage: rows.length > limit },
  };
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}
