// Status: DRAFT

/** @param {string} path */
export function unsafeStagedPath(path) {
  const normalized = path.replaceAll('\\', '/');
  const parts = normalized.split('/');
  if (parts.some((part) => /^\.env(?:\..+)?$/i.test(part) && part !== '.env.example')) {
    return 'environment file';
  }
  if (parts.some((part) => /^(?:artifacts|captures|screenshots|traces|videos|\.diagnostics|\.playwright-mcp|\.auth)$/i.test(part))) {
    return 'browser artifact';
  }
  if (/\.csv$/i.test(normalized) || parts.includes('.DS_Store')) {
    return 'local data file';
  }
  return null;
}
