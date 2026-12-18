import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { loadConfig, isLoopbackHost, ConfigError } from './config.js';
import { createLogger } from './logger.js';
import { createTrackerApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(here, '..', '..');

async function main(): Promise<void> {
  const config = loadConfig({ rootDir });
  const logger = createLogger(config.logLevel);
  if (!isLoopbackHost(config.host)) {
    logger.warn('HOST не является loopback-адресом: доступ к трекеру возможен из сети', {
      host: config.host,
    });
  }
  const tracker = createTrackerApp({ config, logger });
  await tracker.start();

  const server = serve(
    {
      fetch: tracker.app.fetch,
      hostname: config.host,
      port: config.port,
    },
    (info) => {
      const host = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;
      logger.info(`Task Tracker запущен: http://${host}:${info.port}`);
      logger.info(`MCP endpoint: http://${host}:${info.port}/mcp`);
      logger.info(
        `Workspace по умолчанию: ${config.defaultWorkspace} · всего workspace: ${config.workspaces.length}`,
      );
      for (const workspace of config.workspaces) {
        logger.info(
          `  workspace «${workspace.id}»: ${workspace.projectDir} → ${workspace.tasksDir}`,
        );
      }
      if (config.itemsPrivateMode) logger.info('Режим items-private включён');
      if (config.agentToken) logger.info('Для /mcp требуется Bearer-токен');
    },
  );

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Получен ${signal}, остановка...`);
    server.close();
    void tracker
      .stop()
      .catch((error: unknown) => logger.error('shutdown error', { error: String(error) }))
      .finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    console.error(`Ошибка конфигурации: ${error.message}`);
  } else {
    console.error(error);
  }
  process.exit(1);
});
