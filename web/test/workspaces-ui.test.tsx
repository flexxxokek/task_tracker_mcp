// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TrackerApp } from '../src/tracker/TrackerApp';
import {
  createTestTracker,
  listen,
  type RunningServer,
  type TestTracker,
} from '../../server/test/helpers';

describe('TrackerApp workspaces UI (happy-dom)', () => {
  let ctx: TestTracker;
  let server: RunningServer;

  beforeEach(async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, String(value));
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
      clear: () => storage.clear(),
      key: (index: number) => [...storage.keys()][index] ?? null,
      get length() {
        return storage.size;
      },
    });
    vi.stubGlobal('EventSource', undefined);
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    ctx = await createTestTracker(
      {},
      {
        workspaces: [
          { id: 'alpha', name: 'Alpha' },
          { id: 'beta', name: 'Beta' },
        ],
      },
    );
    server = await listen(ctx.tracker);
  });

  afterEach(async () => {
    cleanup();
    vi.unstubAllGlobals();
    await server.close();
    await ctx.cleanup();
  });

  const runtime = (id: string) => ctx.tracker.workspaces.getRuntime(id);

  it('shows the workspace chooser first and opens the selected workspace', async () => {
    await runtime('beta').service.createTaskHuman({ title: 'Бета задача' });
    render(<TrackerApp apiBase={server.url} />);
    expect(await screen.findByText('Выберите workspace')).toBeTruthy();
    expect(screen.getByText('Все workspace')).toBeTruthy();
    expect(screen.queryByText('Недавние workspace')).toBeNull();
    expect(screen.getByLabelText('Открыть workspace Alpha')).toBeTruthy();
    expect(screen.getByLabelText('Открыть workspace Beta')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('Открыть workspace Beta'));
    await screen.findByText('Бета задача');
    expect(screen.queryByText('Выберите workspace')).toBeNull();
    expect(screen.getByTitle('Сменить workspace').textContent).toContain('Beta');
    expect(screen.getByLabelText('Todo')).toBeTruthy();

    const data = await ctx.tracker.workspaces.listWorkspaces();
    expect(data.active).toBe('beta');
    expect(data.lastWorkspace).toBe('beta');
    expect(data.recent).toEqual(['beta']);
  });

  it('shows recent history and auto-opens the previous workspace on the next launch', async () => {
    render(<TrackerApp apiBase={server.url} />);
    await screen.findByText('Выберите workspace');
    fireEvent.click(screen.getByLabelText('Открыть workspace Alpha'));
    await waitFor(() => expect(screen.queryByText('Выберите workspace')).toBeNull());
    expect(screen.getByTitle('Сменить workspace').textContent).toContain('Alpha');

    // back to chooser: Alpha is in the recent history, Beta among the rest
    fireEvent.click(screen.getByTitle('Сменить workspace'));
    await screen.findByText('Выберите workspace');
    expect(screen.getByText('Недавние workspace')).toBeTruthy();
    expect(screen.getByText('Остальные workspace')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Открыть workspace Beta'));
    await waitFor(() => expect(screen.queryByText('Выберите workspace')).toBeNull());
    expect(screen.getByTitle('Сменить workspace').textContent).toContain('Beta');
    expect((await ctx.tracker.workspaces.listWorkspaces()).recent).toEqual(['beta', 'alpha']);

    // "reload": previous workspace (beta) opens directly, without the chooser
    cleanup();
    render(<TrackerApp apiBase={server.url} />);
    await waitFor(() => expect(screen.getByTitle('Сменить workspace')).toBeTruthy());
    expect(screen.queryByText('Выберите workspace')).toBeNull();
    expect(screen.getByTitle('Сменить workspace').textContent).toContain('Beta');

    // turning the preference off keeps the chooser on the next launch
    fireEvent.click(screen.getByTitle('Сменить workspace'));
    await screen.findByText('Выберите workspace');
    const toggle = screen.getByLabelText(/Открывать последний workspace сразу при запуске/);
    fireEvent.click(toggle);
    cleanup();
    render(<TrackerApp apiBase={server.url} />);
    expect(await screen.findByText('Выберите workspace')).toBeTruthy();
    expect(screen.getByText('Недавние workspace')).toBeTruthy();
  });

  it('adds a workspace from the form and opens it', async () => {
    const newDir = path.join(ctx.dir, 'projects', 'gamma-folder');
    await fs.mkdir(newDir, { recursive: true });
    render(<TrackerApp apiBase={server.url} />);
    await screen.findByText('Выберите workspace');
    fireEvent.change(screen.getByLabelText('Путь к папке проекта'), {
      target: { value: newDir },
    });
    fireEvent.change(screen.getByLabelText('Название workspace'), {
      target: { value: 'Gamma' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));
    await waitFor(() =>
      expect(screen.getByTitle('Сменить workspace').textContent).toContain('Gamma'),
    );
    expect(await screen.findByLabelText('Todo')).toBeTruthy();
    const data = await ctx.tracker.workspaces.listWorkspaces();
    const gamma = data.workspaces.find((w) => w.name === 'Gamma');
    expect(gamma).toBeTruthy();
    expect(gamma?.projectDir).toBe(newDir);
    expect(data.active).toBe(gamma?.id);
    expect(data.recent[0]).toBe(gamma?.id);
    await expect(fs.access(path.join(newDir, 'tasks', 'items'))).resolves.toBeUndefined();
  });

  it('shows DeepSeek Harness workspaces as suggestions and adds one with a click', async () => {
    const dshDir = path.join(ctx.dir, 'projects', 'from-dsh-folder');
    await fs.mkdir(dshDir, { recursive: true });
    await fs.writeFile(
      ctx.config.dshWorkspacesFile,
      JSON.stringify({
        tables: { workspaces: { w1: { path: dshDir, title: 'From DSH' } } },
      }),
    );
    render(<TrackerApp apiBase={server.url} />);
    await screen.findByText('Выберите workspace');
    const suggestion = await screen.findByRole('button', { name: /From DSH/ });
    fireEvent.click(suggestion);
    await waitFor(() =>
      expect(screen.getByTitle('Сменить workspace').textContent).toContain('From DSH'),
    );
    const data = await ctx.tracker.workspaces.listWorkspaces();
    expect(data.workspaces.find((w) => w.name === 'From DSH')?.projectDir).toBe(dshDir);
    expect(data.active).toBe(data.workspaces.find((w) => w.name === 'From DSH')?.id);
  });

  it('removes a UI-added workspace from the list without deleting its files', async () => {
    const extraDir = path.join(ctx.dir, 'projects', 'extra-folder');
    await fs.mkdir(extraDir, { recursive: true });
    await ctx.tracker.workspaces.addWorkspace({ projectDir: extraDir, name: 'Extra' });
    render(<TrackerApp apiBase={server.url} />);
    await screen.findByText('Выберите workspace');
    expect(screen.getByLabelText('Открыть workspace Extra')).toBeTruthy();
    const card = screen.getByLabelText('Открыть workspace Extra');
    const removeButton = card.querySelector<HTMLButtonElement>('.tt-ws-remove');
    expect(removeButton).toBeTruthy();
    fireEvent.click(removeButton!);
    await waitFor(() => expect(screen.queryByLabelText('Открыть workspace Extra')).toBeNull());
    const data = await ctx.tracker.workspaces.listWorkspaces();
    expect(data.workspaces.map((w) => w.id)).toEqual(['alpha', 'beta']);
    await expect(fs.access(path.join(extraDir, 'tasks'))).resolves.toBeUndefined();
  });
});
