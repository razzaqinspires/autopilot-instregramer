import path from 'node:path';

const SOURCE_ROOTS = new Set(['src', 'plugins', 'python', 'scripts']);
const SOURCE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.py', '.sh', '.json']);
const DEPENDENCY_MANIFESTS = new Set([
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json'
]);

export function normalizeWatchPath(value) {
  return String(value || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isWatchableSourcePath(value) {
  const normalized = normalizeWatchPath(value);
  if (!normalized || normalized.startsWith('/') || normalized.split('/').includes('..')) return false;

  if (DEPENDENCY_MANIFESTS.has(normalized) || normalized === 'requirements.txt') return true;

  const segments = normalized.split('/');
  if (segments.length < 2 || !SOURCE_ROOTS.has(segments[0])) return false;
  if (segments.some(segment => !segment || segment.startsWith('.'))) return false;
  if (segments.some(segment => ['node_modules', '.git', '.venv', 'venv', 'session', 'data'].includes(segment))) return false;

  return SOURCE_EXTENSIONS.has(path.posix.extname(normalized).toLowerCase());
}

export function requiresDependencyRefresh(paths) {
  return [...paths].some(value => DEPENDENCY_MANIFESTS.has(normalizeWatchPath(value)));
}
