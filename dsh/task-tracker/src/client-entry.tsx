/**
 * DeepSeek Harness Client plugin for the Task Tracker.
 *
 * - Registers a global left-sidebar page (slot `main`, key `task-tracker`)
 *   that renders the same React board as the standalone tracker, styled with
 *   the host's `--dsw-alias-*` theme tokens.
 * - Talks to the local tracker server over HTTP + SSE (CORS is allowed for
 *   loopback origins by the server).
 * - Provides an "open in browser tab" action through DSH's built-in
 *   right-sidebar Browser (Electron webview on Desktop).
 *
 * This file is bundled into `client.js` by scripts/build-dsh.mjs.
 */
import * as React from 'react';
import { TrackerApp } from '../../../web/src/tracker/TrackerApp';
import type { HandoffRequest } from '../../../web/src/tracker/data';

const NS = 'task-tracker';
const BASE_URL_KEY = 'tt-dsh-base-url';
const DEFAULT_BASE_URL = 'http://127.0.0.1:4317';

const dictionaries: Record<string, Record<string, string>> = {
  en: {
    panel: 'Task tracker',
  },
  ru: {
    panel: 'Трекер задач',
  },
};

function readSavedBase(): string {
  try {
    const value = localStorage.getItem(BASE_URL_KEY);
    if (value) return normalizeBase(value);
  } catch {
    // storage can be unavailable in sandboxed frames
  }
  return DEFAULT_BASE_URL;
}

function normalizeBase(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_BASE_URL;
  if (!/^https?:\/\//i.test(trimmed)) return `http://${trimmed}`;
  return trimmed;
}

interface TrackerPageProps {
  openBrowserTab?: (url: string) => boolean;
  handToAgent?: (request: HandoffRequest) => Promise<void>;
  t?: (key: string) => string;
}

function TrackerPage(props: TrackerPageProps): React.ReactElement {
  const [base, setBase] = React.useState<string>(readSavedBase);

  const changeBase = (next: string): void => {
    const clean = normalizeBase(next);
    try {
      localStorage.setItem(BASE_URL_KEY, clean);
    } catch {
      // ignore storage failures
    }
    setBase(clean);
  };

  const openInBrowser = (): void => {
    const url = base || DEFAULT_BASE_URL;
    let opened = false;
    try {
      opened = props.openBrowserTab ? props.openBrowserTab(url) : false;
    } catch {
      opened = false;
    }
    if (!opened) {
      try {
        window.open(url, '_blank', 'noopener,noreferrer');
      } catch {
        // last resort: navigate the page itself
        window.location.href = url;
      }
    }
  };

  return (
    <div
      className="tt-dsh-page"
      style={{ display: 'flex', height: '100%', minHeight: 0, flex: 1, overflow: 'hidden' }}
    >
      <TrackerApp
        apiBase={base}
        embedded
        onOpenInBrowser={openInBrowser}
        onChangeApiBase={changeBase}
        onHandToAgent={props.handToAgent}
      />
    </div>
  );
}

function TrackerPanelIcon({ size }: { size?: number }): React.ReactElement {
  const edge = size ?? 18;
  return (
    <svg
      width={edge}
      height={edge}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ display: 'block' }}
    >
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M9 4v16M15 4v16" />
      <path d="M5 8h2M11 8h2M17 11h2" />
    </svg>
  );
}

function findSidebarRight(ctx: Record<string, any>): any {
  try {
    if (typeof ctx.get === 'function') {
      const service = ctx.get('sidebarRight');
      if (service) return service;
    }
  } catch {
    // fall through
  }
  try {
    return ctx.sidebarRight;
  } catch {
    return undefined;
  }
}

export const inject = ['slots', 'locale', 'sidebarRight', 'uiWorkspace', 'workspaces'];

export function apply(ctx: Record<string, any>): void {
  ctx.effect(
    () =>
      ctx.locale.register(NS, {
        en: dictionaries.en,
        ru: dictionaries.ru,
        zh: dictionaries.en,
        ja: dictionaries.en,
        es: dictionaries.en,
        fr: dictionaries.en,
        de: dictionaries.en,
        pt: dictionaries.en,
      }),
    'task-tracker: dictionaries',
  );
  const t = ctx.locale.bind(NS);

  const openBrowserTab = (url: string): boolean => {
    let sidebarRight: any;
    try {
      sidebarRight = ctx.sidebarRight ?? findSidebarRight(ctx);
    } catch {
      sidebarRight = findSidebarRight(ctx);
    }
    if (sidebarRight && typeof sidebarRight.openTab === 'function') {
      try {
        sidebarRight.openTab('browser', { params: { url } });
        return true;
      } catch {
        return false;
      }
    }
    return false;
  };

  const normalizeFsPath = (value: string): string => value.replace(/\\/g, '/').replace(/\/+$/, '');

  const findDshWorkspace = (projectDir: string): any => {
    try {
      const snapshot = ctx.workspaces?.list?.getSnapshot?.();
      const items: any[] = Array.isArray(snapshot?.items) ? snapshot.items : [];
      const target = normalizeFsPath(projectDir);
      return items.find(
        (item) => typeof item?.path === 'string' && normalizeFsPath(item.path) === target,
      );
    } catch {
      return undefined;
    }
  };

  /**
   * Hand a concrete task to DeepSeek Harness: find (or register) the harness
   * workspace matching the tracker workspace folder, open a new session there
   * and prefill its composer with the handoff prompt. The user still sends it.
   */
  const handToAgent = async (request: HandoffRequest): Promise<void> => {
    const uiWorkspace = ctx.uiWorkspace;
    const workspaces = ctx.workspaces;
    if (!uiWorkspace || typeof uiWorkspace.startSession !== 'function') {
      throw new Error(
        'DeepSeek Harness: сервис uiWorkspace недоступен — не удалось открыть новую сессию.',
      );
    }
    let dshWorkspace = findDshWorkspace(request.workspace.projectDir);
    if (!dshWorkspace) {
      if (!workspaces || typeof workspaces.create !== 'function') {
        throw new Error(
          `DeepSeek Harness: не удалось найти workspace для папки ${request.workspace.projectDir}.`,
        );
      }
      try {
        dshWorkspace = await workspaces.create({ path: request.workspace.projectDir });
      } catch (error) {
        throw new Error(
          `Не удалось создать workspace DeepSeek Harness для папки ${request.workspace.projectDir}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    const options: Record<string, unknown> = {
      prompt: request.prompt,
      whenDraftExists: 'replace',
    };
    const preset = request.agentPreset?.trim();
    if (preset) options.agentPreset = preset;
    try {
      uiWorkspace.startSession(dshWorkspace.workspaceId, options);
    } catch (error) {
      throw new Error(
        `Не удалось открыть новую сессию DeepSeek Harness: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  };

  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: 'task-tracker',
        locale: NS,
        inject: () => ({ openBrowserTab, handToAgent }),
      },
      TrackerPage,
    ),
  );

  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: 'task-tracker',
        order: 30,
        locale: NS,
        label: () => t('panel'),
      },
      TrackerPanelIcon,
    ),
  );
}
