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

describe('loadConfig workspaces', () => {
  it('builds a single legacy workspace when WORKSPACES is absent', () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'tracker.config.json'),
      JSON.stringify({ PROJECT_DIR: './game', TASKS_DIR: './custom-tasks' }),
    );
    const cfg = loadConfig({ rootDir: dir, env: {}, cwd: dir });
    expect(cfg.workspaces).toEqual([
      {
        id: 'default',
        name: 'game',
        projectDir: path.join(dir, 'game'),
        tasksDir: path.join(dir, 'custom-tasks'),
        itemsPrivateMode: false,
      },
    ]);
    expect(cfg.defaultWorkspace).toBe('default');
    expect(cfg.projectDir).toBe(path.join(dir, 'game'));
    expect(cfg.tasksDir).toBe(path.join(dir, 'custom-tasks'));
    expect(cfg.stateFile).toBe(path.join(dir, '.task-tracker-state.json'));
  });

  it('parses WORKSPACES with derived/unique ids, per-workspace settings and default workspace', () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, 'tracker.config.json'),
      JSON.stringify({
        WORKSPACES: [
          { projectDir: './godot-game', name: 'Godot Game' },
          {
            id: 'tracker',
            name: 'Tracker',
            projectDir: './tracker',
            tasksDir: './tracker/custom',
            itemsPrivateMode: true,
          },
          { projectDir: './other', name: 'Godot Game' },
        ],
        DEFAULT_WORKSPACE: 'tracker',
        ITEMS_PRIVATE_MODE: false,
      }),
    );
    const cfg = loadConfig({ rootDir: dir, env: {}, cwd: dir });
    expect(cfg.workspaces.map((w) => w.id)).toEqual(['godot-game', 'tracker', 'godot-game-2']);
    expect(cfg.workspaces[0]).toMatchObject({
      name: 'Godot Game',
      projectDir: path.join(dir, 'godot-game'),
      tasksDir: path.join(dir, 'godot-game', 'tasks'),
      itemsPrivateMode: false,
    });
    expect(cfg.workspaces[1]).toMatchObject({
      tasksDir: path.join(dir, 'tracker', 'custom'),
      itemsPrivateMode: true,
    });
    expect(cfg.defaultWorkspace).toBe('tracker');
    expect(cfg.projectDir).toBe(path.join(dir, 'tracker'));
    expect(cfg.tasksDir).toBe(path.join(dir, 'tracker', 'custom'));
    expect(cfg.itemsPrivateMode).toBe(true);
  });

  it('rejects malformed WORKSPACES and unknown DEFAULT_WORKSPACE', () => {
    const dir = tempDir();
    const write = (config: unknown): void => {
      fs.writeFileSync(path.join(dir, 'tracker.config.json'), JSON.stringify(config));
    };
    write({ WORKSPACES: [] });
    expect(() => loadConfig({ rootDir: dir, env: {}, cwd: dir })).toThrow(ConfigError);
    write({ WORKSPACES: [{ name: 'No path' }] });
    expect(() => loadConfig({ rootDir: dir, env: {}, cwd: dir })).toThrow(ConfigError);
    write({ WORKSPACES: [{ id: 'bad id!', projectDir: './x' }] });
    expect(() => loadConfig({ rootDir: dir, env: {}, cwd: dir })).toThrow(/id workspace/);
    write({
      WORKSPACES: [
        { id: 'a', projectDir: './a' },
        { id: 'a', projectDir: './b' },
      ],
    });
    expect(() => loadConfig({ rootDir: dir, env: {}, cwd: dir })).toThrow(/Повторяющийся id/);
    write({ WORKSPACES: [{ id: 'a', projectDir: './a' }], DEFAULT_WORKSPACE: 'nope' });
    expect(() => loadConfig({ rootDir: dir, env: {}, cwd: dir })).toThrow(/DEFAULT_WORKSPACE/);
  });

  it('accepts WORKSPACES from an environment variable as JSON', () => {
    const dir = tempDir();
    const cfg = loadConfig({
      rootDir: dir,
      env: {
        WORKSPACES: JSON.stringify([
          { id: 'one', projectDir: path.join(dir, 'one') },
          { projectDir: path.join(dir, 'two'), name: 'Two' },
        ]),
      },
      cwd: dir,
    });
    expect(cfg.workspaces.map((w) => w.id)).toEqual(['one', 'two']);
  });
});
