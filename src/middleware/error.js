import { logError } from '../lib/logger.js';

export function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

export function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function notFound(message = 'Not found') {
  return httpError(404, message);
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    logError('request_failed_after_headers', error, res.locals.requestId);
    return res.destroy();
  }
  const status = Number(error?.status) || 500;
  if (status >= 500) logError('request_failed', error, res.locals.requestId);
  return res.status(status).json({
    error: status >= 500 ? 'Internal server error' : error.message,
  });
}
