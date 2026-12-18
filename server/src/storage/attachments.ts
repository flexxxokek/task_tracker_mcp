import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Attachment } from '@task-tracker/shared';
import { TrackerError } from '../errors.js';

const MIME_BY_EXT: Record<string, { mime: string; kind: Attachment['kind'] }> = {
  '.png': { mime: 'image/png', kind: 'image' },
  '.jpg': { mime: 'image/jpeg', kind: 'image' },
  '.jpeg': { mime: 'image/jpeg', kind: 'image' },
  '.gif': { mime: 'image/gif', kind: 'image' },
  '.webp': { mime: 'image/webp', kind: 'image' },
  '.txt': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.md': { mime: 'text/markdown; charset=utf-8', kind: 'text' },
  '.log': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.csv': { mime: 'text/csv; charset=utf-8', kind: 'text' },
  '.json': { mime: 'application/json; charset=utf-8', kind: 'json' },
  '.pdf': { mime: 'application/pdf', kind: 'pdf' },
};

export const ALLOWED_ATTACHMENT_EXTENSIONS = Object.keys(MIME_BY_EXT);

export function classifyAttachmentName(
  fileName: string,
): { mime: string; kind: Attachment['kind'] } | null {
  const ext = path.extname(fileName).toLowerCase();
  return MIME_BY_EXT[ext] ?? null;
}

export function sanitizeAttachmentName(fileName: string): string {
  const forbidden = '\\/:*?"<>|';
  const base = path
    .basename(fileName)
    .split('')
    .map((ch) => {
      const code = ch.charCodeAt(0);
      if (code < 32 || forbidden.includes(ch)) return '_';
      return ch;
    })
    .join('')
    .trim();
  const ext = path.extname(base).toLowerCase();
  let stem = base.slice(0, base.length - ext.length).replace(/^\.+/, '') || 'file';
  stem = stem.slice(0, 80);
  return `${stem}${ext}`;
}

export function attachmentDir(tasksDir: string, id: number): string {
  return path.join(tasksDir, 'attachments', String(id));
}

export function attachmentRelativePath(id: number, name: string): string {
  return `attachments/${id}/${name}`;
}

function stripTrailingSep(p: string): string {
  return p.length > 1 && (p.endsWith(path.sep) || p.endsWith('/')) ? p.slice(0, -1) : p;
}

/** Resolve a path and ensure the real file stays inside `rootDir`. */
export function resolveWithin(rootDir: string, candidate: string): string {
  const rootReal = stripTrailingSep(fs.realpathSync(rootDir));
  const resolved = path.isAbsolute(candidate) ? candidate : path.resolve(rootDir, candidate);
  let candidateReal: string;
  try {
    candidateReal = fs.realpathSync(resolved);
  } catch {
    throw new TrackerError('ATTACH_NOT_FOUND', `Файл не найден: ${candidate}`, 404);
  }
  const rel = path.relative(rootReal, candidateReal);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new TrackerError(
      'ATTACH_OUTSIDE_PROJECT',
      `Путь должен находиться внутри PROJECT_DIR: ${candidate}`,
      403,
    );
  }
  return candidateReal;
}

function isInside(parentReal: string, candidateReal: string): boolean {
  const rel = path.relative(parentReal, candidateReal);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Validate that a source path is a regular file inside the project and not
 * inside the tracker's tasks directory (so private tasks cannot be laundered
 * through attachments).
 */
export function resolveAttachmentSource(
  projectDir: string,
  tasksDir: string,
  sourcePath: string,
): string {
  const real = resolveWithin(projectDir, sourcePath);
  const stat = fs.statSync(real);
  if (!stat.isFile()) {
    throw new TrackerError('ATTACH_NOT_FOUND', `Не является файлом: ${sourcePath}`, 400);
  }
  let tasksReal: string | null = null;
  try {
    tasksReal = stripTrailingSep(fs.realpathSync(tasksDir));
  } catch {
    tasksReal = null;
  }
  if (tasksReal && isInside(tasksReal, real)) {
    throw new TrackerError(
      'ATTACH_OUTSIDE_PROJECT',
      'Нельзя прикреплять файлы из папки задач трекера',
      403,
    );
  }
  return real;
}

function hashFile(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

interface CaptionMap {
  [name: string]: string;
}

function captionsPath(tasksDir: string, id: number): string {
  return path.join(attachmentDir(tasksDir, id), '.captions.json');
}

function readCaptions(tasksDir: string, id: number): CaptionMap {
  try {
    const raw = JSON.parse(fs.readFileSync(captionsPath(tasksDir, id), 'utf8')) as unknown;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const out: CaptionMap = {};
      for (const [key, value] of Object.entries(raw)) {
        if (typeof value === 'string') out[key] = value;
      }
      return out;
    }
  } catch {
    // no captions yet
  }
  return {};
}

function writeCaptions(tasksDir: string, id: number, captions: CaptionMap): void {
  const file = captionsPath(tasksDir, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(captions, null, 2)}\n`, 'utf8');
}

function setCaption(tasksDir: string, id: number, name: string, caption: string): void {
  const captions = readCaptions(tasksDir, id);
  captions[name] = caption;
  writeCaptions(tasksDir, id, captions);
}

function chooseName(
  tasksDir: string,
  id: number,
  wantedName: string,
  contentHash: string,
): { name: string; reused: boolean } {
  const dir = attachmentDir(tasksDir, id);
  const ext = path.extname(wantedName);
  const stem = wantedName.slice(0, wantedName.length - ext.length);
  for (let i = 1; i < 1000; i += 1) {
    const candidate = i === 1 ? wantedName : `${stem}-${i}${ext}`;
    const full = path.join(dir, candidate);
    if (!fs.existsSync(full)) return { name: candidate, reused: false };
    if (hashFile(full) === contentHash) return { name: candidate, reused: true };
  }
  const fallback = `${stem}-${Date.now()}${ext}`;
  return { name: fallback, reused: false };
}

export interface AddAttachmentResult {
  attachment: Attachment;
  /** Absolute path of the stored file. */
  filePath: string;
  reused: boolean;
}

/** Copy one file into `<tasksDir>/attachments/<id>/`. */
export async function addAttachmentFromPath(
  tasksDir: string,
  id: number,
  sourcePath: string,
  caption?: string,
): Promise<AddAttachmentResult> {
  const baseName = sanitizeAttachmentName(path.basename(sourcePath));
  const type = classifyAttachmentName(baseName);
  if (!type) {
    throw new TrackerError(
      'ATTACH_TYPE_NOT_ALLOWED',
      `Недопустимый тип вложения «${path.extname(baseName) || baseName}». Разрешены: изображения (png, jpg, jpeg, gif, webp), текст (txt, md, log, csv), json, pdf.`,
      415,
    );
  }
  const dir = attachmentDir(tasksDir, id);
  await fsp.mkdir(dir, { recursive: true });
  const contentHash = hashFile(sourcePath);
  const { name, reused } = chooseName(tasksDir, id, baseName, contentHash);
  const dest = path.join(dir, name);
  if (!reused) {
    await fsp.copyFile(sourcePath, dest);
  }
  const finalName = name;
  if (caption !== undefined && caption.trim() !== '') {
    setCaption(tasksDir, id, finalName, caption.trim());
  }
  const stat = await fsp.stat(dest);
  const attachment: Attachment = {
    name: finalName,
    path: attachmentRelativePath(id, finalName),
    size: stat.size,
    mime: type.mime,
    kind: type.kind,
    ...(caption !== undefined && caption.trim() !== '' ? { caption: caption.trim() } : {}),
  };
  return { attachment, filePath: dest, reused };
}

/** Store an uploaded buffer into `<tasksDir>/attachments/<id>/`. */
export async function addAttachmentFromBuffer(
  tasksDir: string,
  id: number,
  originalName: string,
  data: Buffer,
  caption?: string,
): Promise<AddAttachmentResult> {
  const baseName = sanitizeAttachmentName(originalName);
  const type = classifyAttachmentName(baseName);
  if (!type) {
    throw new TrackerError(
      'ATTACH_TYPE_NOT_ALLOWED',
      `Недопустимый тип вложения «${path.extname(baseName) || baseName}». Разрешены: изображения (png, jpg, jpeg, gif, webp), текст (txt, md, log, csv), json, pdf.`,
      415,
    );
  }
  const dir = attachmentDir(tasksDir, id);
  await fsp.mkdir(dir, { recursive: true });
  const contentHash = crypto.createHash('sha256').update(data).digest('hex');
  const { name, reused } = chooseName(tasksDir, id, baseName, contentHash);
  const dest = path.join(dir, name);
  if (!reused) await fsp.writeFile(dest, data);
  if (caption !== undefined && caption.trim() !== '') {
    setCaption(tasksDir, id, name, caption.trim());
  }
  const attachment: Attachment = {
    name,
    path: attachmentRelativePath(id, name),
    size: data.length,
    mime: type.mime,
    kind: type.kind,
    ...(caption !== undefined && caption.trim() !== '' ? { caption: caption.trim() } : {}),
  };
  return { attachment, filePath: dest, reused };
}

/** List attachments of a task from disk. */
export function listAttachments(tasksDir: string, id: number): Attachment[] {
  const dir = attachmentDir(tasksDir, id);
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const captions = readCaptions(tasksDir, id);
  const out: Attachment[] = [];
  for (const name of names.sort((a, b) => a.localeCompare(b))) {
    if (name.startsWith('.')) continue;
    const type = classifyAttachmentName(name);
    if (!type) continue;
    const full = path.join(dir, name);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    const caption = captions[name];
    out.push({
      name,
      path: attachmentRelativePath(id, name),
      size: stat.size,
      mime: type.mime,
      kind: type.kind,
      ...(caption ? { caption } : {}),
    });
  }
  return out;
}

/** Resolve a stored attachment by name, refusing traversal. */
export function getAttachmentFile(
  tasksDir: string,
  id: number,
  name: string,
): { filePath: string; attachment: Attachment } {
  const dir = attachmentDir(tasksDir, id);
  const safeName = sanitizeAttachmentName(name);
  if (safeName !== name) {
    throw new TrackerError('ATTACH_NOT_FOUND', 'Вложение не найдено', 404);
  }
  const type = classifyAttachmentName(name);
  if (!type) throw new TrackerError('ATTACH_NOT_FOUND', 'Вложение не найдено', 404);
  const filePath = path.join(dir, name);
  let real: string;
  let dirReal: string;
  try {
    dirReal = fs.realpathSync(dir);
    real = fs.realpathSync(filePath);
  } catch {
    throw new TrackerError('ATTACH_NOT_FOUND', 'Вложение не найдено', 404);
  }
  if (!isInside(dirReal, real)) {
    throw new TrackerError('ATTACH_NOT_FOUND', 'Вложение не найдено', 404);
  }
  const stat = fs.statSync(real);
  const captions = readCaptions(tasksDir, id);
  return {
    filePath: real,
    attachment: {
      name,
      path: attachmentRelativePath(id, name),
      size: stat.size,
      mime: type.mime,
      kind: type.kind,
      ...(captions[name] ? { caption: captions[name] } : {}),
    },
  };
}

/** Check that a path returned by `attach` exists and belongs to the task. */
export function normalizeAttachmentReference(tasksDir: string, id: number, ref: string): string {
  const cleaned = ref.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const prefix = `attachments/${id}/`;
  let name: string;
  if (cleaned.startsWith(prefix)) {
    name = cleaned.slice(prefix.length);
  } else if (!cleaned.includes('/')) {
    name = cleaned;
  } else {
    throw new TrackerError(
      'VALIDATION_ERROR',
      `Путь вложения должен относиться к этой задаче (attachments/${id}/...): ${ref}`,
      400,
    );
  }
  if (name.includes('/') || name.includes('\\') || name.includes('..') || name.startsWith('.')) {
    throw new TrackerError('VALIDATION_ERROR', `Некорректный путь вложения: ${ref}`, 400);
  }
  const type = classifyAttachmentName(name);
  const full = path.join(attachmentDir(tasksDir, id), name);
  if (!type || !fs.existsSync(full)) {
    throw new TrackerError('VALIDATION_ERROR', `Вложение не найдено: ${ref}`, 400);
  }
  return attachmentRelativePath(id, name);
}

/** Remove all attachments of a deleted task. */
export async function removeAttachmentsDir(tasksDir: string, id: number): Promise<void> {
  await fsp.rm(attachmentDir(tasksDir, id), { recursive: true, force: true });
}
