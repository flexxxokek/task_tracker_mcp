import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, ConfigError } from '../src/config.js';

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-config-'));
}

describe('loadConfig', () => {
  it('uses defaults when no file and no env are present', () => {
    const dir = tempDir();
    const cfg = loadConfig({ rootDir: dir, env: {}, cwd: dir });
    expect(cfg.host).toBe('127.0.0.1');
    expect(cfg.port).toBe(4317);
    expect(cfg.snapshotMaxAgeHours).toBe(30);
    expect(cfg.similarityThreshold).toBe(0.6);
    expect(cfg.itemsPrivateMode).toBe(false);
    expect(cfg.maxAttachmentBytes).toBe(10 * 1024 * 1024);
    expect(cfg.projectDir).toBe(path.join(dir, 'example'));
    expect(cfg.tasksDir).toBe(path.join(dir, 'example', 'tasks'));
    expect(cfg.agentToken).toBeNull();
  });

  it('reads tracker.config.json and resolves paths relative to it', () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'tracker.config.json'),
      JSON.stringify({
        PROJECT_DIR: './game',
        TASKS_DIR: './game/custom-tasks',
        PORT: 5000,
        ITEMS_PRIVATE_MODE: true,
        AGENT_TOKEN: 'secret',
        ALLOWED_ORIGINS: ['http://example.test'],
      }),
    );
    const cfg = loadConfig({ rootDir: dir, env: {}, cwd: dir });
    expect(cfg.projectDir).toBe(path.join(dir, 'game'));
    expect(cfg.tasksDir).toBe(path.join(dir, 'game', 'custom-tasks'));
    expect(cfg.port).toBe(5000);
    expect(cfg.itemsPrivateMode).toBe(true);
    expect(cfg.agentToken).toBe('secret');
    expect(cfg.allowedOrigins).toEqual(['http://example.test']);
  });

  it('lets environment variables override the file', () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'tracker.config.json'),
      JSON.stringify({ PROJECT_DIR: './from-file', PORT: 5000 }),
    );
    const cfg = loadConfig({
      rootDir: dir,
      env: {
        PROJECT_DIR: path.join(dir, 'from-env'),
        PORT: '6123',
        HOST: '127.0.0.1',
        SNAPSHOT_MAX_AGE_HOURS: '12',
        SIMILARITY_THRESHOLD: '0.75',
        ITEMS_PRIVATE_MODE: 'true',
        MAX_ATTACHMENT_MB: '2',
        AGENT_TOKEN: 'tok',
        ALLOWED_ORIGINS: 'http://a.test,http://b.test',
      },
      cwd: dir,
    });
    expect(cfg.projectDir).toBe(path.join(dir, 'from-env'));
    expect(cfg.tasksDir).toBe(path.join(dir, 'from-env', 'tasks'));
    expect(cfg.port).toBe(6123);
    expect(cfg.snapshotMaxAgeHours).toBe(12);
    expect(cfg.similarityThreshold).toBe(0.75);
    expect(cfg.itemsPrivateMode).toBe(true);
    expect(cfg.maxAttachmentBytes).toBe(2 * 1024 * 1024);
    expect(cfg.agentToken).toBe('tok');
    expect(cfg.allowedOrigins).toEqual(['http://a.test', 'http://b.test']);
  });

  it('uses TASKS_DIR relative to config dir when set in file', () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'tracker.config.json'),
      JSON.stringify({ PROJECT_DIR: './game', TASKS_DIR: './shared-tasks' }),
    );
    const cfg = loadConfig({ rootDir: dir, env: {}, cwd: dir });
    expect(cfg.tasksDir).toBe(path.join(dir, 'shared-tasks'));
  });

  it('rejects invalid values with clear errors', () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'tracker.config.json'),
      JSON.stringify({ SIMILARITY_THRESHOLD: 2 }),
    );
    expect(() => loadConfig({ rootDir: dir, env: {}, cwd: dir })).toThrow(ConfigError);
    fs.writeFileSync(path.join(dir, 'tracker.config.json'), '{ not json');
    expect(() => loadConfig({ rootDir: dir, env: {}, cwd: dir })).toThrow(ConfigError);
  });
});
