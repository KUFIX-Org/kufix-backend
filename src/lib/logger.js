import { randomUUID } from 'node:crypto';
import pino from 'pino';
import pinoHttp from 'pino-http';

const redactedPaths = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["set-cookie"]',
  'req.body.accountNumber',
  'req.body.currentPassword',
  'req.body.document',
  'req.body.email',
  'req.body.newPassword',
  'req.body.password',
  'req.body.phone',
  'req.body.secret',
  'req.body.token',
];

function safeErrorType(error) {
  const name = error && typeof error.name === 'string' ? error.name : 'Error';
  return /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name) ? name : 'Error';
}

function routeTemplate(route) {
  return typeof route === 'string' ? route : 'unmatched';
}

export function createLogger({
  destination = process.stdout,
  level = process.env.LOG_LEVEL || 'info',
  pretty = process.env.NODE_ENV === 'development',
} = {}) {
  return pino(
    {
      level,
      base: { service: 'kufix-backend' },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: {
        level(label) {
          return { level: label };
        },
      },
      redact: { paths: redactedPaths, censor: '[REDACTED]' },
      ...(pretty
        ? {
            transport: {
              target: 'pino-pretty',
              options: {
                colorize: Boolean(process.stdout.isTTY),
                ignore: 'pid,hostname,service,method,route,status,durationMs,errorType,requestId',
                singleLine: true,
                translateTime: 'SYS:standard',
              },
            },
          }
        : {}),
    },
    destination
  );
}

export const logger = createLogger();

export function createRequestLogger(instance = logger) {
  return pinoHttp({
    logger: instance,
    quietReqLogger: true,
    quietResLogger: true,
    customAttributeKeys: { reqId: 'requestId' },
    autoLogging: {
      ignore: (req) => req.method === 'OPTIONS',
    },
    customLogLevel(_req, res, error) {
      if (error || res.statusCode >= 500) return 'error';
      if (![401, 403, 404].includes(res.statusCode) && res.statusCode >= 400) return 'warn';
      return 'info';
    },
    customSuccessObject(req, res, { responseTime }) {
      return {
        method: req.method,
        route: routeTemplate(req.route?.path),
        status: res.statusCode,
        durationMs: responseTime,
      };
    },
    customSuccessMessage(req, res, responseTime) {
      return `${req.method} ${routeTemplate(req.route?.path)} ${res.statusCode} (${responseTime}ms)`;
    },
    customErrorObject(req, res, error, { responseTime }) {
      return {
        method: req.method,
        route: routeTemplate(req.route?.path),
        status: res.statusCode,
        durationMs: responseTime,
        errorType: safeErrorType(error),
      };
    },
    customErrorMessage(req, res, error, responseTime) {
      return `${req.method} ${routeTemplate(req.route?.path)} ${res.statusCode} (${responseTime}ms) ${safeErrorType(error)}`;
    },
    genReqId(_req, res) {
      const requestId = randomUUID();
      res.locals.requestId = requestId;
      res.setHeader('X-Request-Id', requestId);
      return requestId;
    },
    serializers: {
      err: (error) => ({ type: safeErrorType(error) }),
      req: (req) => ({ method: req.method }),
      res: (res) => ({ statusCode: res.statusCode }),
    },
  });
}

export const requestLogger = createRequestLogger();

export function logInfo(event, { count, port } = {}, target = logger) {
  const fields = { event };
  if (Number.isSafeInteger(count)) fields.count = count;
  if (Number.isSafeInteger(port)) fields.port = port;
  target.info(fields, event.replaceAll('_', ' '));
}

export function logError(event, error, requestId, target = logger) {
  target.error(
    { event, errorType: safeErrorType(error), ...(requestId ? { requestId } : {}) },
    event.replaceAll('_', ' ')
  );
}
