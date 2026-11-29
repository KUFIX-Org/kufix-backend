import 'dotenv/config';
import { once } from 'node:events';
import { EnvironmentValidationError, validateEnvironment } from './src/config/environment.js';
import { logError, logInfo, logger } from './src/lib/logger.js';

let pool;
let closeRateLimitStore;
let server;

try {
  const { port } = validateEnvironment();
  ({ pool } = await import('./src/db/index.js'));
  const rateLimitStore = await import('./src/middleware/rate-limit.js');
  await rateLimitStore.initializeRateLimitStore();
  closeRateLimitStore = rateLimitStore.closeRateLimitStore;
  const { initializeDatabase } = await import('./src/db/startup.js');
  await initializeDatabase();

  const { default: app } = await import('./src/app.js');
  server = app.listen(port);
  await once(server, 'listening');
  logInfo('server_started', { port });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      server.close(async (error) => {
        if (error) {
          logError('server_shutdown_failed', error);
          process.exitCode = 1;
        }
        try {
          await closeRateLimitStore();
          await pool.end();
          logInfo('server_stopped');
        } catch (shutdownError) {
          logError('server_shutdown_failed', shutdownError);
          process.exitCode = 1;
        }
      });
    });
  }
} catch (error) {
  if (error instanceof EnvironmentValidationError) {
    logger.fatal(
      { event: 'startup_failed', invalidVariables: error.variables },
      'environment validation failed'
    );
  } else {
    logError('server_startup_failed', error);
  }

  if (closeRateLimitStore) {
    try {
      await closeRateLimitStore();
    } catch (closeError) {
      logError('rate_limit_store_close_failed', closeError);
    }
  }

  if (pool) {
    try {
      await pool.end();
    } catch (closeError) {
      logError('database_pool_close_failed', closeError);
    }
  }

  process.exitCode = 1;
}
