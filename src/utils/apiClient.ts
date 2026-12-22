// In-memory session token management (never persisted to localStorage or sessionStorage)
let inMemoryBearerToken: string | null = null;
let firebaseIdTokenProvider: (() => Promise<string | null>) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryBearerToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryBearerToken;
}

export function registerFirebaseIdTokenProvider(
  provider: (() => Promise<string | null>) | null
): void {
  firebaseIdTokenProvider = provider;
}

export function normalizeApiBaseUrl(raw?: string | null): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      'Invalid VITE_API_BASE_URL: expected an absolute http:// or https:// origin.'
    );
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(
      'Invalid VITE_API_BASE_URL: only http:// and https:// protocols are permitted.'
    );
  }
  if (parsed.username || parsed.password) {
    throw new Error(
      'Invalid VITE_API_BASE_URL: credentials must not be included in the API URL.'
    );
  }
  if (parsed.search || parsed.hash) {
    throw new Error(
      'Invalid VITE_API_BASE_URL: query strings and fragments are not permitted.'
    );
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

function readConfiguredApiBaseUrl(): string {
  try {
    const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
    return metaEnv?.VITE_API_BASE_URL ?? '';
  } catch {
    return '';
  }
}

export function getApiBaseUrl(): string {
  return normalizeApiBaseUrl(readConfiguredApiBaseUrl());
}

export function resolveApiUrl(path: string, baseUrlOverride?: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const baseUrl =
    baseUrlOverride !== undefined
      ? normalizeApiBaseUrl(baseUrlOverride)
      : getApiBaseUrl();
  if (!baseUrl) {
    return normalizedPath;
  }
  return `${baseUrl}${normalizedPath}`;
}

export function getRequestCredentials(
  requestUrl: string,
  currentOrigin?: string
): RequestCredentials {
  if (!/^https?:\/\//i.test(requestUrl)) {
    return 'same-origin';
  }
  const pageOrigin =
    currentOrigin ??
    (typeof window !== 'undefined' && window.location
      ? window.location.origin
      : undefined);
  if (!pageOrigin) {
    return 'same-origin';
  }
  try {
    return new URL(requestUrl).origin === pageOrigin ? 'same-origin' : 'include';
  } catch {
    return 'same-origin';
  }
}

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown> | null;
  code?: string;

  constructor(
    message: string,
    status: number,
    data: Record<string, unknown> | null = null,
    code?: string
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
    this.code =
      code ??
      (data && typeof data.code === 'string' ? data.code : undefined);
  }
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.headers ?? {}),
  };

  if (!headers.Authorization) {
    let bearer = inMemoryBearerToken;
    if (firebaseIdTokenProvider) {
      try {
        const freshFirebaseToken = await firebaseIdTokenProvider();
        if (freshFirebaseToken) {
          bearer = freshFirebaseToken;
        }
      } catch {
        // Fall back to existing in-memory session token if Firebase token refresh fails
      }
    }
    if (bearer) {
      headers.Authorization = `Bearer ${bearer}`;
    }
  }

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response: Response;
  const method = options.method ?? 'GET';
  const requestUrl = resolveApiUrl(path);
  try {
    response = await fetch(requestUrl, {
      method,
      credentials: getRequestCredentials(requestUrl),
      ...(method === 'GET' ? { cache: 'no-store' as RequestCache } : {}),
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch (err) {
    const isAbort =
      err instanceof Error && err.name === 'AbortError';
    throw new ApiError(
      isAbort
        ? 'The request timed out. Please check your connection and try again.'
        : 'Unable to reach the server. Please check your network connection and try again.',
      0,
      null,
      isAbort ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR'
    );
  }

  const text = await response.text();
  let parsed: Record<string, unknown> | null = null;
  let parseFailed = false;
  if (text.trim().length > 0) {
    try {
      const candidate: unknown = JSON.parse(text);
      parsed =
        candidate !== null && typeof candidate === 'object'
          ? (candidate as Record<string, unknown>)
          : null;
      if (parsed === null) {
        parseFailed = true;
      }
    } catch {
      parsed = null;
      parseFailed = true;
    }
  }

  if (!response.ok) {
    const serverCode =
      parsed && typeof parsed.code === 'string' ? parsed.code : undefined;
    const message =
      (parsed && typeof parsed.error === 'string' && parsed.error) ||
      (parsed && typeof parsed.message === 'string' && parsed.message) ||
      (response.status >= 500
        ? `Authentication service is temporarily unavailable (${response.status}). Please try again.`
        : `Request failed (${response.status}).`);
    throw new ApiError(message, response.status, parsed, serverCode);
  }

  if (response.status !== 204 && (parseFailed || parsed === null)) {
    throw new ApiError(
      'The authentication service returned an unexpected response. Please ensure the application server is running and try again.',
      response.status,
      null,
      'INVALID_JSON_RESPONSE'
    );
  }

  return parsed as T;
}

export async function apiDownloadCsv(path: string, filename: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (inMemoryBearerToken) {
    headers.Authorization = `Bearer ${inMemoryBearerToken}`;
  }
  const requestUrl = resolveApiUrl(path);
  const response = await fetch(requestUrl, {
    credentials: getRequestCredentials(requestUrl),
    headers,
  });
  if (!response.ok) {
    throw new ApiError('Unable to export CSV file.', response.status);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
