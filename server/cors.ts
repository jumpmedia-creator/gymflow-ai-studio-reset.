import type { NextFunction, Request, Response } from 'express';

export const DEFAULT_PRODUCTION_ALLOWED_ORIGINS = [
  'https://gymflow-saas-prod.web.app',
  'https://gymflow-saas-prod.firebaseapp.com',
] as const;

const DEFAULT_DEV_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
] as const;

const ALLOWED_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS';
const ALLOWED_HEADERS = 'Authorization, Content-Type, Accept, X-Requested-With';
const EXPOSED_HEADERS = 'Content-Disposition';

function isLocalHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

export function normalizeAllowedOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '*') return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password) return null;
  if (parsed.protocol === 'https:') {
    return parsed.origin;
  }
  if (parsed.protocol === 'http:' && isLocalHostname(parsed.hostname)) {
    return parsed.origin;
  }
  return null;
}

export function buildAllowedOrigins(options?: {
  appUrl?: string;
  corsAllowedOriginsEnv?: string;
  nodeEnv?: string;
  extraOrigins?: string[];
}): Set<string> {
  const allowed = new Set<string>(DEFAULT_PRODUCTION_ALLOWED_ORIGINS);
  const nodeEnv = options?.nodeEnv ?? process.env.NODE_ENV;

  if (nodeEnv !== 'production') {
    for (const origin of DEFAULT_DEV_ALLOWED_ORIGINS) {
      allowed.add(origin);
    }
  }

  const appUrl = options?.appUrl ?? process.env.APP_URL ?? '';
  if (appUrl) {
    const normalized = normalizeAllowedOrigin(appUrl);
    if (normalized) allowed.add(normalized);
  }

  const rawEnv =
    options?.corsAllowedOriginsEnv ?? process.env.CORS_ALLOWED_ORIGINS ?? '';
  if (rawEnv) {
    for (const part of rawEnv.split(/[,\s;]+/)) {
      const normalized = normalizeAllowedOrigin(part);
      if (normalized) allowed.add(normalized);
    }
  }

  if (options?.extraOrigins) {
    for (const origin of options.extraOrigins) {
      const normalized = normalizeAllowedOrigin(origin);
      if (normalized) allowed.add(normalized);
    }
  }

  return allowed;
}

export function appendVaryHeader(res: Response, value: string): void {
  const existing = res.getHeader('Vary');
  if (!existing) {
    res.setHeader('Vary', value);
    return;
  }
  const existingStr = Array.isArray(existing)
    ? existing.join(', ')
    : String(existing);
  const parts = existingStr
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (!parts.includes(value.toLowerCase())) {
    res.setHeader('Vary', `${existingStr}, ${value}`);
  }
}

export function createCorsMiddleware(options?: {
  appUrl?: string;
  corsAllowedOriginsEnv?: string;
  nodeEnv?: string;
  extraOrigins?: string[];
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const originHeader = req.headers.origin;
    if (typeof originHeader !== 'string' || !originHeader.trim()) {
      next();
      return;
    }

    const requestOrigin = originHeader.trim();
    const allowedOrigins = buildAllowedOrigins(options);
    const isAllowed = allowedOrigins.has(requestOrigin);

    appendVaryHeader(res, 'Origin');

    if (!isAllowed) {
      if (req.method === 'OPTIONS') {
        res.status(403).json({
          error: 'Origin not allowed by CORS policy.',
          code: 'CORS_ORIGIN_DENIED',
        });
        return;
      }
      next();
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Expose-Headers', EXPOSED_HEADERS);

    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS);
      res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
      res.setHeader('Access-Control-Max-Age', '600');
      res.status(204).end();
      return;
    }

    next();
  };
}
