export const TRACKER_CSS = `
.tt-root {
  --tt-bg: #f3f5f7;
  --tt-surface: #ffffff;
  --tt-surface-2: #eceff2;
  --tt-surface-3: #e2e6ea;
  --tt-border: #d3dae1;
  --tt-border-strong: #b8c2cc;
  --tt-text: #1c2128;
  --tt-muted: #5c6773;
  --tt-accent: #2f6fed;
  --tt-accent-contrast: #ffffff;
  --tt-danger: #cf222e;
  --tt-success: #1a7f37;
  --tt-warn: #9a6700;
  --tt-idle: #6b7280;
  --tt-crit: #cf222e;
  --tt-high: #bc4c00;
  --tt-normal: #2f6fed;
  --tt-low: #6b7280;
  --tt-shadow: 0 1px 2px rgba(16, 24, 40, 0.06), 0 1px 3px rgba(16, 24, 40, 0.08);
  --tt-shadow-lg: 0 12px 40px rgba(16, 24, 40, 0.22);
  --tt-radius: 10px;
  --tt-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--tt-bg);
  color: var(--tt-text);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 14px;
  line-height: 1.45;
  color-scheme: light;
  position: relative;
  isolation: isolate;
}
.tt-root[data-theme="dark"] {
  --tt-bg: #12161b;
  --tt-surface: #1a2027;
  --tt-surface-2: #20272f;
  --tt-surface-3: #2a323c;
  --tt-border: #2e3843;
  --tt-border-strong: #3d4a58;
  --tt-text: #e6edf3;
  --tt-muted: #98a4b1;
  --tt-accent: #6ea8fe;
  --tt-accent-contrast: #0b1220;
  --tt-danger: #ff7b72;
  --tt-success: #3fb950;
  --tt-warn: #d29922;
  --tt-idle: #8b949e;
  --tt-crit: #ff7b72;
  --tt-high: #e3a14a;
  --tt-normal: #6ea8fe;
  --tt-low: #8b949e;
  --tt-shadow: 0 1px 2px rgba(0, 0, 0, 0.3);
  --tt-shadow-lg: 0 12px 40px rgba(0, 0, 0, 0.55);
  color-scheme: dark;
}
.tt-root.tt-embedded {
  --tt-bg: var(--dsw-alias-bg-base, #f3f5f7);
  --tt-surface: var(--dsw-alias-bg-layer-1, #ffffff);
  --tt-surface-2: var(--dsw-alias-bg-layer-2, #eef1f4);
  --tt-surface-3: var(--dsw-alias-bg-layer-2, #e2e6ea);
  --tt-border: var(--dsw-alias-border-l1, #d3dae1);
  --tt-border-strong: var(--dsw-alias-border-l2, #b8c2cc);
  --tt-text: var(--dsw-alias-label-primary, #1c2128);
  --tt-muted: var(--dsw-alias-label-secondary, #5c6773);
  --tt-accent: var(--dsw-alias-brand-primary, #2f6fed);
  --tt-danger: var(--dsw-alias-state-error-primary, #cf222e);
  --tt-success: var(--dsw-alias-state-success-primary, #1a7f37);
  --tt-warn: var(--dsw-alias-state-warn-primary, #9a6700);
  --tt-idle: var(--dsw-alias-state-idle-primary, #6b7280);
  --tt-crit: var(--dsw-alias-state-error-primary, #cf222e);
  --tt-high: var(--dsw-alias-state-warn-primary, #bc4c00);
  --tt-normal: var(--dsw-alias-brand-primary, #2f6fed);
  --tt-low: var(--dsw-alias-state-idle-primary, #6b7280);
  /* Host dark themes may map brand-primary to a near-white color, so text on
     accent-filled controls follows the host base background instead of a fixed white. */
  --tt-accent-contrast: var(--dsw-alias-bg-base, #ffffff);
  --tt-shadow: 0 1px 2px rgba(16, 24, 40, 0.06), 0 1px 3px rgba(16, 24, 40, 0.08);
  --tt-shadow-lg: 0 12px 40px rgba(16, 24, 40, 0.22);
  --tt-overlay-bg: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1, #ffffff));
  color-scheme: inherit;
  font-family: inherit;
  font-size: 13px;
}
.tt-root *, .tt-root *::before, .tt-root *::after { box-sizing: border-box; }
/* Zero-specificity resets: component classes below must be able to override them. */
:where(.tt-root) :where(button, input, textarea, select) { font: inherit; color: inherit; }
:where(.tt-root) a { color: var(--tt-accent); }
.tt-root ::-webkit-scrollbar { width: 10px; height: 10px; }
.tt-root ::-webkit-scrollbar-thumb { background: var(--tt-border-strong); border-radius: 6px; border: 2px solid transparent; background-clip: content-box; }
.tt-root ::-webkit-scrollbar-track { background: transparent; }

/* top bar */
.tt-topbar { display: flex; align-items: center; gap: 14px; padding: 10px 16px; border-bottom: 1px solid var(--tt-border); background: var(--tt-surface); flex-wrap: wrap; }
.tt-brand { display: flex; align-items: center; gap: 8px; font-weight: 650; font-size: 15px; letter-spacing: -0.01em; white-space: nowrap; }
.tt-brand-mark { width: 26px; height: 26px; border-radius: 8px; background: var(--tt-accent); color: var(--tt-accent-contrast); display: inline-flex; align-items: center; justify-content: center; }
.tt-tabs { display: flex; gap: 2px; background: var(--tt-surface-2); padding: 3px; border-radius: 9px; }
.tt-tab { border: 0; background: transparent; padding: 5px 12px; border-radius: 7px; cursor: pointer; color: var(--tt-muted); font-weight: 500; display: inline-flex; align-items: center; gap: 6px; }
.tt-tab:hover { color: var(--tt-text); }
.tt-tab-active { background: var(--tt-surface); color: var(--tt-text); box-shadow: var(--tt-shadow); }
.tt-topbar-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; flex-wrap: wrap; }
.tt-live { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--tt-muted); }
.tt-live-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--tt-idle); }
.tt-live-on .tt-live-dot { background: var(--tt-success); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tt-success) 20%, transparent); }
.tt-live-off .tt-live-dot { background: var(--tt-danger); }

/* controls */
.tt-btn { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--tt-border); background: var(--tt-surface); color: var(--tt-text); padding: 6px 11px; border-radius: 8px; cursor: pointer; font-weight: 500; white-space: nowrap; transition: background 0.12s, border-color 0.12s; }
.tt-btn:hover:not(:disabled) { border-color: var(--tt-border-strong); background: var(--tt-surface-2); }
.tt-btn:disabled { opacity: 0.5; cursor: default; }
.tt-btn-primary { background: var(--tt-accent); border-color: var(--tt-accent); color: var(--tt-accent-contrast); }
.tt-btn-primary:hover:not(:disabled) { background: color-mix(in srgb, var(--tt-accent) 86%, black); border-color: var(--tt-accent); }
.tt-btn-danger { color: var(--tt-danger); border-color: color-mix(in srgb, var(--tt-danger) 40%, var(--tt-border)); }
.tt-btn-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--tt-danger) 10%, transparent); border-color: var(--tt-danger); }
.tt-btn-ghost { border-color: transparent; background: transparent; }
.tt-btn-ghost:hover:not(:disabled) { background: var(--tt-surface-2); border-color: transparent; }
.tt-btn-sm { padding: 4px 8px; font-size: 12px; border-radius: 7px; }
.tt-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 0; background: transparent; border-radius: 7px; cursor: pointer; color: var(--tt-muted); }
.tt-icon-btn:hover { background: var(--tt-surface-2); color: var(--tt-text); }
.tt-input, .tt-select, .tt-textarea { width: 100%; border: 1px solid var(--tt-border); background: var(--tt-surface); border-radius: 8px; padding: 6px 9px; outline: none; }
.tt-input:focus, .tt-select:focus, .tt-textarea:focus { border-color: var(--tt-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tt-accent) 18%, transparent); }
.tt-select { cursor: pointer; }
.tt-textarea { resize: vertical; min-height: 70px; font-family: inherit; }
.tt-input-sm { padding: 4px 7px; font-size: 12px; }

/* filters row */
.tt-filters { display: flex; align-items: center; gap: 8px; padding: 8px 16px; border-bottom: 1px solid var(--tt-border); background: var(--tt-surface); flex-wrap: wrap; }
.tt-search { position: relative; flex: 0 1 260px; min-width: 160px; }
.tt-search input { padding-left: 28px; }
.tt-search-icon { position: absolute; left: 8px; top: 50%; transform: translateY(-50%); color: var(--tt-muted); display: inline-flex; pointer-events: none; }
.tt-filters .tt-select { width: auto; min-width: 130px; }
.tt-filter-count { color: var(--tt-muted); font-size: 12px; margin-left: auto; white-space: nowrap; }

/* workspace / board */
.tt-workspace { display: flex; flex: 1; min-height: 0; overflow: hidden; }
.tt-board-view { flex: 1; min-width: 0; min-height: 0; display: flex; overflow: hidden; }
.tt-tools-view { flex: 1; min-width: 0; min-height: 0; display: flex; overflow: hidden; }
.tt-main { flex: 1; min-width: 0; min-height: 0; padding: 12px 16px 14px; display: flex; flex-direction: column; gap: 10px; overflow: hidden; }
.tt-board { flex: 1; min-height: 0; display: flex; gap: 12px; overflow-x: auto; overflow-y: hidden; align-items: stretch; padding-bottom: 2px; }
.tt-column { flex: 0 0 248px; width: 248px; min-width: 248px; display: flex; flex-direction: column; background: var(--tt-surface-2); border: 1px solid transparent; border-radius: 12px; min-height: 0; max-height: 100%; }
.tt-column-over { border-color: color-mix(in srgb, var(--tt-accent) 55%, transparent); background: color-mix(in srgb, var(--tt-accent) 6%, var(--tt-surface-2)); }
.tt-column-collapsed { flex: 0 0 54px; width: 54px; min-width: 54px; }
.tt-column-head { display: flex; align-items: center; gap: 7px; padding: 9px 11px 7px; }
.tt-column-title { font-weight: 650; font-size: 13px; letter-spacing: 0.01em; }
.tt-column-count { font-size: 11.5px; color: var(--tt-muted); background: var(--tt-surface-3); border-radius: 999px; padding: 1px 7px; font-weight: 600; }
.tt-badge-warn { background: var(--tt-danger); color: #fff; }
.tt-collapse-btn { margin-left: auto; border: 0; background: transparent; cursor: pointer; color: var(--tt-muted); display: inline-flex; padding: 2px; border-radius: 5px; }
.tt-collapse-btn:hover { background: var(--tt-surface-3); color: var(--tt-text); }
.tt-column-body { flex: 1; min-height: 0; overflow-y: auto; padding: 2px 8px 8px; display: flex; flex-direction: column; gap: 7px; }
.tt-column-empty { color: var(--tt-muted); font-size: 12px; padding: 8px 4px; text-align: center; }
.tt-column-collapsed .tt-column-head { flex-direction: column; padding: 9px 4px; gap: 8px; }
.tt-column-collapsed .tt-column-title { writing-mode: vertical-rl; transform: rotate(180deg); font-size: 12px; }
.tt-column-collapsed .tt-column-count { padding: 1px 5px; }
.tt-quick-add { margin-top: 2px; }
.tt-quick-add input { width: 100%; border: 1px dashed var(--tt-border-strong); background: transparent; border-radius: 8px; padding: 6px 8px; font-size: 12.5px; }
.tt-quick-add input:focus { border-style: solid; border-color: var(--tt-accent); background: var(--tt-surface); outline: none; }
.tt-quick-add button { display: flex; width: 100%; align-items: center; gap: 5px; border: 1px dashed var(--tt-border-strong); background: transparent; color: var(--tt-muted); border-radius: 8px; padding: 6px 8px; cursor: pointer; font-size: 12.5px; }
.tt-quick-add button:hover { color: var(--tt-text); border-color: var(--tt-accent); background: var(--tt-surface); }

/* cards */
.tt-card { position: relative; background: var(--tt-surface); border: 1px solid var(--tt-border); border-radius: 9px; padding: 9px 10px 8px 12px; box-shadow: var(--tt-shadow); cursor: grab; display: flex; flex-direction: column; gap: 6px; touch-action: none; }
.tt-card:hover { border-color: var(--tt-border-strong); }
.tt-card:focus-visible { outline: 2px solid var(--tt-accent); outline-offset: 1px; }
.tt-card::before { content: ""; position: absolute; left: 0; top: 8px; bottom: 8px; width: 3px; border-radius: 3px; background: var(--tt-priority-color, var(--tt-normal)); }
.tt-priority-critical { --tt-priority-color: var(--tt-crit); }
.tt-priority-high { --tt-priority-color: var(--tt-high); }
.tt-priority-normal { --tt-priority-color: var(--tt-normal); }
.tt-priority-low { --tt-priority-color: var(--tt-low); }
.tt-card-dragging { opacity: 0.35; }
.tt-card-select { position: absolute; top: 8px; right: 8px; width: 14px; height: 14px; margin: 0; accent-color: var(--tt-accent); cursor: pointer; z-index: 2; opacity: 0.55; }
.tt-card:hover .tt-card-select, .tt-card-select:checked, .tt-card-select:focus-visible { opacity: 1; }
.tt-card-title { padding-right: 16px; }
.tt-card-overlay { box-shadow: var(--tt-shadow-lg); transform: rotate(1.5deg); cursor: grabbing; }
.tt-card-title { font-weight: 600; font-size: 13.5px; line-height: 1.35; overflow-wrap: anywhere; }
.tt-card-tags { display: flex; flex-wrap: wrap; gap: 4px; }
.tt-tag { display: inline-flex; align-items: center; background: color-mix(in srgb, var(--tt-accent) 12%, transparent); color: var(--tt-accent); border-radius: 999px; padding: 1px 7px; font-size: 11px; font-weight: 500; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tt-tag-gray { background: var(--tt-surface-3); color: var(--tt-muted); }
.tt-card-meta { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; color: var(--tt-muted); font-size: 11.5px; }
.tt-meta-item { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
.tt-ai-on { color: var(--tt-accent); }
.tt-ai-off { color: var(--tt-warn); }
.tt-agent-mark { color: var(--tt-accent); }
.tt-warn-icon { color: var(--tt-danger); }
.tt-progress-done { color: var(--tt-success); }

/* "now" panel */
.tt-now { width: 300px; flex: 0 0 300px; border-left: 1px solid var(--tt-border); background: var(--tt-surface); display: flex; flex-direction: column; min-height: 0; }
.tt-now-head { display: flex; align-items: center; gap: 8px; padding: 11px 14px 8px; font-weight: 650; font-size: 13.5px; }
.tt-now-head .tt-icon-btn { margin-left: auto; }
.tt-now-body { overflow-y: auto; padding: 0 14px 14px; display: flex; flex-direction: column; gap: 12px; }
.tt-now-section-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--tt-muted); font-weight: 650; margin-bottom: 5px; }
.tt-now-task { border: 1px solid var(--tt-border); border-radius: 9px; padding: 9px 10px; background: var(--tt-surface-2); display: flex; flex-direction: column; gap: 5px; cursor: pointer; }
.tt-now-task:hover { border-color: var(--tt-accent); }
.tt-now-empty { color: var(--tt-muted); font-size: 12.5px; padding: 8px; border: 1px dashed var(--tt-border); border-radius: 9px; }
.tt-feed-item { border-bottom: 1px solid var(--tt-border); padding: 7px 0; display: flex; flex-direction: column; gap: 3px; }
.tt-feed-item:last-child { border-bottom: 0; }
.tt-feed-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 11px; color: var(--tt-muted); }
.tt-feed-task { color: var(--tt-accent); cursor: pointer; font-weight: 600; background: transparent; border: 0; padding: 0; }
.tt-feed-text { font-size: 12.5px; white-space: pre-wrap; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }

/* modal */
.tt-overlay { position: fixed; inset: 0; background: rgba(10, 15, 25, 0.5); z-index: 1000; display: flex; align-items: center; justify-content: center; padding: 20px; }
.tt-modal { background: var(--tt-surface); border: 1px solid var(--tt-border); border-radius: 14px; box-shadow: var(--tt-shadow-lg); width: min(760px, 96vw); max-height: 92vh; display: flex; flex-direction: column; overflow: hidden; }
.tt-modal-wide { width: min(980px, 96vw); }
.tt-modal-head { display: flex; align-items: flex-start; gap: 10px; padding: 14px 16px 10px; border-bottom: 1px solid var(--tt-border); }
.tt-modal-title-wrap { flex: 1; min-width: 0; }
.tt-modal-title { font-weight: 650; font-size: 15px; }
.tt-modal-subtitle { color: var(--tt-muted); font-size: 12px; margin-top: 2px; }
.tt-modal-body { overflow-y: auto; padding: 14px 16px; display: flex; flex-direction: column; gap: 14px; }
.tt-modal-foot { padding: 10px 16px; border-top: 1px solid var(--tt-border); display: flex; align-items: center; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }

/* task modal */
.tt-task-head { display: flex; align-items: flex-start; gap: 8px; }
.tt-task-id { font-family: var(--tt-mono); font-size: 12px; color: var(--tt-muted); background: var(--tt-surface-2); border-radius: 6px; padding: 3px 6px; margin-top: 3px; white-space: nowrap; }
.tt-task-title-input { flex: 1; font-size: 16px; font-weight: 650; padding: 6px 9px; }
.tt-field-row { display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-end; }
.tt-field { display: flex; flex-direction: column; gap: 4px; min-width: 140px; flex: 1; }
.tt-field > label, .tt-field-label { font-size: 11.5px; color: var(--tt-muted); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
.tt-field-grow { flex: 2 1 260px; }
.tt-field-inline { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tt-field-hint { font-size: 12px; color: var(--tt-muted); }
.tt-section { border-top: 1px solid var(--tt-border); padding-top: 12px; display: flex; flex-direction: column; gap: 8px; }
.tt-section:first-child { border-top: 0; padding-top: 0; }
.tt-section-title { font-weight: 650; font-size: 13px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tt-section-title .tt-btn { margin-left: auto; }
.tt-preview-toggle { display: inline-flex; gap: 2px; background: var(--tt-surface-2); border-radius: 7px; padding: 2px; }
.tt-preview-toggle button { border: 0; background: transparent; padding: 2px 8px; border-radius: 5px; cursor: pointer; font-size: 12px; color: var(--tt-muted); }
.tt-preview-toggle button.tt-active { background: var(--tt-surface); color: var(--tt-text); box-shadow: var(--tt-shadow); }
.tt-switch { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; border: 1px solid var(--tt-border); border-radius: 9px; padding: 5px 9px; background: var(--tt-surface); user-select: none; }
.tt-switch-track { width: 32px; height: 18px; border-radius: 999px; background: var(--tt-border-strong); position: relative; transition: background 0.15s; flex: 0 0 auto; }
.tt-switch-track::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform 0.15s; box-shadow: 0 1px 2px rgba(0,0,0,0.25); }
.tt-switch-on .tt-switch-track { background: var(--tt-accent); }
.tt-switch-on .tt-switch-track::after { transform: translateX(14px); }
.tt-draft-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tt-dirty-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--tt-warn); display: inline-block; margin-right: 5px; }
.tt-banner { border-radius: 9px; padding: 8px 10px; font-size: 12.5px; display: flex; gap: 7px; align-items: flex-start; }
.tt-banner-error { background: color-mix(in srgb, var(--tt-danger) 10%, transparent); border: 1px solid color-mix(in srgb, var(--tt-danger) 35%, transparent); color: var(--tt-danger); }
.tt-banner-warn { background: color-mix(in srgb, var(--tt-warn) 12%, transparent); border: 1px solid color-mix(in srgb, var(--tt-warn) 35%, transparent); color: var(--tt-warn); }
.tt-banner-info { background: color-mix(in srgb, var(--tt-accent) 9%, transparent); border: 1px solid color-mix(in srgb, var(--tt-accent) 30%, transparent); }
.tt-banner ul { margin: 4px 0 0; padding-left: 18px; }

.tt-criteria { display: flex; flex-direction: column; gap: 5px; }
.tt-criterion { display: flex; align-items: center; gap: 7px; }
.tt-criterion input[type="checkbox"] { width: 15px; height: 15px; accent-color: var(--tt-accent); flex: 0 0 auto; cursor: pointer; }
.tt-criterion-text { flex: 1; border: 1px solid transparent; background: transparent; border-radius: 6px; padding: 4px 6px; }
.tt-criterion-text:hover { border-color: var(--tt-border); }
.tt-criterion-text:focus { border-color: var(--tt-accent); background: var(--tt-surface); outline: none; }
.tt-criterion-checked .tt-criterion-text { color: var(--tt-muted); text-decoration: line-through; }
.tt-criterion-add { display: flex; gap: 6px; }
.tt-criterion-add input { flex: 1; }

.tt-hints { display: flex; flex-direction: column; gap: 5px; }
.tt-hint-row { display: grid; grid-template-columns: minmax(110px, 1.1fr) minmax(130px, 1fr) minmax(150px, 1.6fr); gap: 7px; align-items: center; padding: 5px 0; border-bottom: 1px dashed var(--tt-border); }
.tt-hint-row:last-child { border-bottom: 0; }
.tt-hint-name { font-weight: 600; font-size: 12.5px; overflow-wrap: anywhere; }
.tt-hint-sub { font-size: 11px; color: var(--tt-muted); font-weight: 400; display: block; }
.tt-hint-required { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; color: var(--tt-muted); white-space: nowrap; }
.tt-hint-current { font-size: 11.5px; color: var(--tt-muted); }
.tt-hint-mode-cell { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

.tt-journal { display: flex; flex-direction: column; gap: 8px; }
.tt-journal-entry { border: 1px solid var(--tt-border); border-radius: 9px; padding: 8px 10px; background: var(--tt-surface); }
.tt-journal-entry-agent { border-left: 3px solid var(--tt-accent); }
.tt-journal-entry-human { border-left: 3px solid var(--tt-success); }
.tt-journal-entry-feedback { border-left: 3px solid var(--tt-warn); background: color-mix(in srgb, var(--tt-warn) 7%, var(--tt-surface)); }
.tt-journal-entry-answer { border-left: 3px solid var(--tt-success); background: color-mix(in srgb, var(--tt-success) 7%, var(--tt-surface)); }
.tt-journal-entry-question { border-left: 3px solid var(--tt-danger); background: color-mix(in srgb, var(--tt-danger) 6%, var(--tt-surface)); }
.tt-journal-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 11.5px; color: var(--tt-muted); margin-bottom: 4px; }
.tt-journal-delete { margin-left: auto; border: none; background: transparent; color: var(--tt-muted); cursor: pointer; padding: 2px 4px; border-radius: 5px; display: inline-flex; align-items: center; }
.tt-journal-delete:hover:not(:disabled) { color: var(--tt-danger); background: color-mix(in srgb, var(--tt-danger) 10%, transparent); }
.tt-journal-delete:disabled { opacity: 0.45; cursor: default; }
.tt-journal-type { border-radius: 5px; padding: 0 5px; background: var(--tt-surface-2); font-weight: 600; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.03em; }
.tt-journal-tools { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.tt-journal-tool { background: color-mix(in srgb, var(--tt-accent) 13%, transparent); color: var(--tt-accent); border-radius: 5px; padding: 0 5px; font-size: 10.5px; font-weight: 600; }
.tt-journal-text { font-size: 13px; overflow-wrap: anywhere; }
.tt-journal-form { display: flex; flex-direction: column; gap: 6px; border: 1px solid var(--tt-border); border-radius: 9px; padding: 9px; background: var(--tt-surface-2); }
.tt-journal-form-row { display: flex; gap: 7px; align-items: center; flex-wrap: wrap; }
.tt-journal-form-row .tt-select { width: auto; }

.tt-attachments { display: flex; flex-wrap: wrap; gap: 8px; }
.tt-attachment-thumb { border: 1px solid var(--tt-border); border-radius: 8px; padding: 0; background: var(--tt-surface-2); cursor: pointer; overflow: hidden; width: 108px; display: flex; flex-direction: column; }
.tt-attachment-thumb img { width: 108px; height: 78px; object-fit: cover; display: block; }
.tt-attachment-thumb span { font-size: 10.5px; color: var(--tt-muted); padding: 3px 5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tt-attachment-file { display: inline-flex; align-items: center; gap: 5px; border: 1px solid var(--tt-border); border-radius: 8px; padding: 5px 8px; text-decoration: none; color: var(--tt-text); font-size: 12px; background: var(--tt-surface); max-width: 100%; }
.tt-attachment-file:hover { border-color: var(--tt-accent); }
.tt-upload { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; color: var(--tt-muted); }
.tt-upload input[type="file"] { max-width: 220px; font-size: 12px; }
.tt-action-panel { border: 1px solid color-mix(in srgb, var(--tt-accent) 35%, var(--tt-border)); background: color-mix(in srgb, var(--tt-accent) 6%, var(--tt-surface)); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
.tt-action-panel-warn { border-color: color-mix(in srgb, var(--tt-danger) 35%, var(--tt-border)); background: color-mix(in srgb, var(--tt-danger) 6%, var(--tt-surface)); }
.tt-action-panel-muted { border-color: var(--tt-border); background: var(--tt-surface-2); }
.tt-handoff-overlay { z-index: 1050; background: rgba(10, 15, 25, 0.35); }
.tt-handoff-modal { width: min(660px, 96vw); max-height: 92vh; }
.tt-handoff-modal .tt-modal-body { gap: 10px; }
.tt-handoff-template { min-height: 120px; font-family: var(--tt-mono); font-size: 12.5px; }
.tt-handoff-preview { white-space: pre-wrap; overflow-wrap: anywhere; background: var(--tt-surface-2); border: 1px solid var(--tt-border); border-radius: 8px; padding: 9px 11px; font-size: 13px; max-height: 150px; overflow-y: auto; }
.tt-handoff-hint { flex: 1 1 260px; }
.tt-action-row { display: flex; gap: 7px; flex-wrap: wrap; align-items: center; }
.tt-action-row .tt-textarea { flex: 1 1 240px; min-height: 54px; }

/* lightbox */
.tt-lightbox-overlay { background: rgba(5, 8, 14, 0.86); z-index: 1100; }
.tt-lightbox { position: relative; max-width: 94vw; max-height: 92vh; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.tt-lightbox img { max-width: 94vw; max-height: 84vh; border-radius: 10px; box-shadow: var(--tt-shadow-lg); background: #fff; }
.tt-lightbox-caption { color: #e6edf3; font-size: 13px; }
.tt-lightbox-close { position: absolute; top: -38px; right: -6px; color: #fff; }
.tt-lightbox-close:hover { background: rgba(255, 255, 255, 0.15); color: #fff; }

/* toasts */
.tt-toasts { position: fixed; right: 16px; bottom: 16px; z-index: 1200; display: flex; flex-direction: column; gap: 7px; max-width: min(420px, 92vw); }
.tt-toast { display: flex; align-items: flex-start; gap: 8px; padding: 9px 11px; border-radius: 9px; background: var(--tt-surface); border: 1px solid var(--tt-border); box-shadow: var(--tt-shadow-lg); font-size: 13px; }
.tt-toast-error { border-color: var(--tt-danger); color: var(--tt-danger); }
.tt-toast-success { border-color: var(--tt-success); }
.tt-toast span { flex: 1; }
.tt-toast-x { border: 0; background: transparent; cursor: pointer; color: inherit; font-size: 16px; line-height: 1; opacity: 0.7; }
.tt-toast-x:hover { opacity: 1; }

/* misc */
.tt-muted { color: var(--tt-muted); }
.tt-small { font-size: 12px; }
.tt-mono { font-family: var(--tt-mono); }
.tt-empty { padding: 24px 12px; text-align: center; color: var(--tt-muted); }
.tt-error-card { border: 1px solid color-mix(in srgb, var(--tt-danger) 40%, transparent); background: color-mix(in srgb, var(--tt-danger) 7%, var(--tt-surface)); border-radius: 9px; padding: 8px 10px; display: flex; gap: 8px; align-items: flex-start; font-size: 12.5px; }
.tt-error-card-title { font-weight: 600; color: var(--tt-danger); }
.tt-error-list { display: flex; flex-direction: column; gap: 4px; }

/* markdown */
.tt-markdown { overflow-wrap: anywhere; }
.tt-markdown > :first-child { margin-top: 0; }
.tt-markdown > :last-child { margin-bottom: 0; }
.tt-markdown h1, .tt-markdown h2, .tt-markdown h3, .tt-markdown h4 { margin: 0.9em 0 0.4em; line-height: 1.3; font-weight: 650; }
.tt-markdown h1 { font-size: 1.35em; }
.tt-markdown h2 { font-size: 1.2em; }
.tt-markdown h3 { font-size: 1.08em; }
.tt-markdown p { margin: 0.45em 0; }
.tt-markdown ul, .tt-markdown ol { margin: 0.4em 0; padding-left: 1.4em; }
.tt-markdown code { font-family: var(--tt-mono); font-size: 0.9em; background: var(--tt-surface-2); padding: 0.1em 0.35em; border-radius: 4px; }
.tt-markdown pre { background: var(--tt-surface-2); border: 1px solid var(--tt-border); border-radius: 8px; padding: 9px 11px; overflow-x: auto; }
.tt-markdown pre code { background: transparent; padding: 0; font-size: 12px; }
.tt-markdown blockquote { margin: 0.5em 0; padding: 0.2em 0.9em; border-left: 3px solid var(--tt-border-strong); color: var(--tt-muted); }
.tt-markdown table { border-collapse: collapse; margin: 0.5em 0; display: block; overflow-x: auto; }
.tt-markdown th, .tt-markdown td { border: 1px solid var(--tt-border); padding: 4px 8px; text-align: left; }
.tt-markdown img { max-width: 100%; border-radius: 6px; }
.tt-markdown input[type="checkbox"] { margin-right: 4px; }

/* tools page */
.tt-page { flex: 1; min-height: 0; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
.tt-page-inner { width: min(1040px, 100%); margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
.tt-panel { background: var(--tt-surface); border: 1px solid var(--tt-border); border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.tt-panel-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.tt-panel-title { font-weight: 650; font-size: 15px; }
.tt-panel-sub { color: var(--tt-muted); font-size: 12.5px; }
.tt-pill { display: inline-flex; align-items: center; gap: 4px; border-radius: 999px; padding: 2px 8px; font-size: 11.5px; font-weight: 600; background: var(--tt-surface-2); color: var(--tt-muted); }
.tt-pill-ok { background: color-mix(in srgb, var(--tt-success) 14%, transparent); color: var(--tt-success); }
.tt-pill-stale { background: color-mix(in srgb, var(--tt-warn) 16%, transparent); color: var(--tt-warn); }
.tt-pill-error { background: color-mix(in srgb, var(--tt-danger) 14%, transparent); color: var(--tt-danger); }
.tt-pill-accent { background: color-mix(in srgb, var(--tt-accent) 14%, transparent); color: var(--tt-accent); }
.tt-tool-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 9px; }
.tt-tool-item { border: 1px solid var(--tt-border); border-radius: 9px; padding: 9px 10px; display: flex; flex-direction: column; gap: 4px; background: var(--tt-surface-2); }
.tt-tool-item-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.tt-tool-item-name { font-weight: 650; font-size: 13px; }
.tt-tool-item-tools { display: flex; flex-wrap: wrap; gap: 4px; }
.tt-kv { display: flex; gap: 6px; flex-wrap: wrap; font-size: 12.5px; color: var(--tt-muted); }
.tt-kv b { color: var(--tt-text); font-weight: 600; }
.tt-row-config { display: grid; grid-template-columns: minmax(140px, 1fr) 150px minmax(180px, 1.6fr); gap: 8px; align-items: center; padding: 7px 0; border-bottom: 1px dashed var(--tt-border); }
.tt-row-config:last-child { border-bottom: 0; }
.tt-tag-rule { display: flex; gap: 7px; align-items: center; margin-bottom: 6px; }
.tt-tag-rule .tt-input:first-child { flex: 0 0 160px; }
.tt-tag-rule .tt-input:last-of-type { flex: 1; }
.tt-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.tt-table th, .tt-table td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--tt-border); vertical-align: top; }
.tt-table th { color: var(--tt-muted); font-weight: 600; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.03em; }
.tt-save-bar { position: sticky; bottom: 0; z-index: 5; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; background: var(--tt-surface); border: 1px solid var(--tt-border); border-radius: 10px; padding: 9px 12px; box-shadow: var(--tt-shadow-lg); }
.tt-heading { font-weight: 650; font-size: 13.5px; }
.tt-conn-error { margin: auto; max-width: 560px; text-align: center; padding: 28px; display: flex; flex-direction: column; gap: 12px; align-items: center; background: var(--tt-surface); border: 1px solid var(--tt-border); border-radius: 14px; margin-top: 8vh; }
.tt-conn-error .tt-input { max-width: 320px; text-align: center; }

/* workspace switcher + chooser page */
.tt-workspace-switch { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--tt-border); background: var(--tt-surface-2); color: var(--tt-text); border-radius: 8px; padding: 4px 9px; cursor: pointer; font-weight: 600; font-size: 13px; max-width: 220px; }
.tt-workspace-switch:hover { border-color: var(--tt-accent); background: var(--tt-surface); }
.tt-workspace-switch-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tt-chooser { width: min(980px, 100%); margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.tt-chooser-head { display: flex; flex-direction: column; gap: 4px; }
.tt-chooser-title { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.01em; }
.tt-chooser-sub { margin: 0; font-size: 13px; max-width: 720px; }
.tt-chooser-section { display: flex; flex-direction: column; gap: 8px; }
.tt-chooser-section-title { display: flex; align-items: center; gap: 6px; font-weight: 650; font-size: 12px; color: var(--tt-muted); text-transform: uppercase; letter-spacing: 0.05em; }
.tt-ws-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 10px; }
.tt-ws-card { border: 1px solid var(--tt-border); background: var(--tt-surface); border-radius: 12px; padding: 11px 12px; display: flex; flex-direction: column; gap: 6px; cursor: pointer; box-shadow: var(--tt-shadow); transition: border-color 0.12s, box-shadow 0.12s; }
.tt-ws-card:hover { border-color: var(--tt-accent); box-shadow: var(--tt-shadow-lg); }
.tt-ws-card:focus-visible { outline: 2px solid var(--tt-accent); outline-offset: 1px; }
.tt-ws-card-active { border-color: color-mix(in srgb, var(--tt-accent) 45%, var(--tt-border)); }
.tt-ws-card-busy { opacity: 0.6; cursor: progress; }
.tt-ws-card-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.tt-ws-icon { display: inline-flex; color: var(--tt-accent); }
.tt-ws-name { font-weight: 650; font-size: 14px; overflow-wrap: anywhere; }
.tt-ws-id { font-family: var(--tt-mono); font-size: 11px; color: var(--tt-muted); background: var(--tt-surface-2); border-radius: 5px; padding: 0 5px; }
.tt-ws-remove { margin-left: auto; }
.tt-ws-path { font-family: var(--tt-mono); font-size: 11.5px; color: var(--tt-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tt-ws-meta { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.tt-ws-last { margin-left: auto; font-size: 11px; color: var(--tt-muted); white-space: nowrap; }
.tt-ws-add-panel { gap: 8px; }
.tt-ws-add { display: flex; gap: 7px; flex-wrap: wrap; align-items: center; }
.tt-ws-add .tt-input:first-child { flex: 1 1 320px; }
.tt-ws-add-name { flex: 0 1 220px; }
.tt-ws-suggestions { display: flex; flex-direction: column; gap: 6px; margin-top: 2px; }
.tt-ws-suggestion-list { display: flex; flex-wrap: wrap; gap: 6px; }
.tt-ws-suggestion { display: inline-flex; align-items: center; gap: 5px; border: 1px dashed var(--tt-border-strong); background: transparent; border-radius: 8px; padding: 4px 8px; cursor: pointer; color: var(--tt-text); max-width: 100%; }
.tt-ws-suggestion:hover:not(:disabled) { border-color: var(--tt-accent); background: var(--tt-surface-2); }
.tt-ws-suggestion:disabled { opacity: 0.5; cursor: default; }
.tt-ws-suggestion-title { font-weight: 600; font-size: 12px; }
.tt-ws-suggestion-path { font-family: var(--tt-mono); font-size: 11px; color: var(--tt-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 240px; }
.tt-ws-auto-open { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 12.5px; color: var(--tt-text); cursor: pointer; padding: 2px 0 14px; }
.tt-ws-auto-open input { accent-color: var(--tt-accent); width: 15px; height: 15px; }

/* responsive */
@media (max-width: 1180px) {
  .tt-now { width: 270px; flex-basis: 270px; }
}
@media (max-width: 1020px) {
  .tt-now { position: absolute; right: 0; top: 0; bottom: 0; z-index: 30; width: 320px; max-width: 88vw; box-shadow: var(--tt-shadow-lg); border-left: 1px solid var(--tt-border); }
  .tt-workspace { position: relative; }
}
@media (max-width: 760px) {
  .tt-topbar { padding: 8px 10px; gap: 8px; }
  .tt-filters { padding: 8px 10px; }
  .tt-main { padding: 10px; }
  .tt-column { flex-basis: 270px; width: 270px; min-width: 270px; }
  .tt-hint-row { grid-template-columns: 1fr; }
  .tt-row-config { grid-template-columns: 1fr; }
  .tt-modal-body { padding: 12px; }
}
`;
