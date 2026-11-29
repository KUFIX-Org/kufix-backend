const CLOUDINARY_VARIABLES = [
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
];

export class EnvironmentValidationError extends Error {
  constructor(variables) {
    super(`Invalid environment configuration: ${variables.join(', ')}`);
    this.name = 'EnvironmentValidationError';
    this.variables = variables;
  }
}

function isValidDatabaseUrl(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol);
  } catch {
    return false;
  }
}

function isValidRedisUrl(value) {
  try {
    const url = new URL(value);
    return ['redis:', 'rediss:'].includes(url.protocol) && Boolean(url.hostname);
  } catch {
    return false;
  }
}

function isValidOriginList(value) {
  const origins = value.split(',').map((origin) => origin.trim());
  if (!origins.length || origins.some((origin) => !origin)) return false;

  return origins.every((origin) => {
    try {
      const url = new URL(origin);
      return (
        ['http:', 'https:'].includes(url.protocol) &&
        url.hostname &&
        url.pathname === '/' &&
        !url.search &&
        !url.hash
      );
    } catch {
      return false;
    }
  });
}

export function validateEnvironment(env = process.env) {
  const invalidVariables = new Set();
  const hasValue = (name) => typeof env[name] === 'string' && env[name].trim().length > 0;
  const sessionSecret = String(env.SESSION_SECRET || '').trim();

  if (!hasValue('DATABASE_URL') || !isValidDatabaseUrl(env.DATABASE_URL.trim())) {
    invalidVariables.add('DATABASE_URL');
  }

  if (
    sessionSecret.length < 32 ||
    sessionSecret === 'replace-with-a-long-random-secret'
  ) {
    invalidVariables.add('SESSION_SECRET');
  }

  for (const name of CLOUDINARY_VARIABLES) {
    if (!hasValue(name)) invalidVariables.add(name);
  }

  if (hasValue('REDIS_URL') && !isValidRedisUrl(env.REDIS_URL.trim())) {
    invalidVariables.add('REDIS_URL');
  }

  if (env.NODE_ENV === 'production') {
    if (!hasValue('PAYSTACK_SECRET_KEY')) invalidVariables.add('PAYSTACK_SECRET_KEY');
    if (!hasValue('REDIS_URL')) invalidVariables.add('REDIS_URL');
    for (const name of ['FRONTEND_ORIGIN', 'BACKEND_ORIGIN']) {
      if (!hasValue(name) || !isValidOriginList(env[name])) invalidVariables.add(name);
    }
  }

  const port = env.PORT === undefined || env.PORT === '' ? 4000 : Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    invalidVariables.add('PORT');
  }

  let trustProxyHops = 0;
  if (env.TRUST_PROXY_HOPS !== undefined && env.TRUST_PROXY_HOPS !== '') {
    if (!/^\d+$/.test(env.TRUST_PROXY_HOPS)) {
      invalidVariables.add('TRUST_PROXY_HOPS');
    } else {
      trustProxyHops = Number(env.TRUST_PROXY_HOPS);
      if (!Number.isSafeInteger(trustProxyHops) || trustProxyHops > 10) {
        invalidVariables.add('TRUST_PROXY_HOPS');
      }
    }
  }

  if (invalidVariables.size) {
    throw new EnvironmentValidationError([...invalidVariables]);
  }

  return { port, trustProxyHops };
}
