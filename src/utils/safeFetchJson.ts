/**
 * Safely parses a fetch Response as JSON without ever throwing
 * "Unexpected token '<', \"<html><hea\"... is not valid JSON"
 * when a reverse proxy, gateway timeout (504/502/503), or server restart returns HTML.
 */
export async function readJsonSafe<T = Record<string, unknown>>(
  res: Response,
  fallbackError = 'Request failed.'
): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${fallbackError} (HTTP ${res.status})`);
    }
    return {} as T;
  }

  try {
    const parsed = JSON.parse(trimmed) as T & { error?: string; message?: string };
    if (!res.ok) {
      const msg =
        (parsed && typeof parsed === 'object' && (parsed.error || parsed.message)) ||
        `${fallbackError} (HTTP ${res.status})`;
      throw new Error(String(msg));
    }
    return parsed;
  } catch (parseErr) {
    // Re-throw if we already constructed an API error above
    if (
      parseErr instanceof Error &&
      !(parseErr instanceof SyntaxError) &&
      !/Unexpected token|not valid JSON|JSON/i.test(parseErr.message)
    ) {
      throw parseErr;
    }

    const looksHtml =
      /^<!doctype\s+html|^<html|^<head|^<body/i.test(trimmed) ||
      (res.headers.get('content-type') || '').includes('text/html');

    if (looksHtml) {
      const titleMatch = trimmed.match(/<title[^>]*>([^<]+)<\/title>/i);
      const htmlTitle = titleMatch ? titleMatch[1].trim() : '';

      if (res.status === 504 || /504|gateway timeout/i.test(htmlTitle)) {
        throw new Error(
          'The request timed out at the server gateway (HTTP 504). Please retry — long audio/video tasks now run in the background.'
        );
      }
      if (res.status === 502 || res.status === 503 || /502|503|bad gateway|unavailable/i.test(htmlTitle)) {
        throw new Error(
          `The server is temporarily busy or restarting (HTTP ${res.status}). Please wait a few seconds and try again.`
        );
      }
      if (res.status === 413 || /413|too large/i.test(htmlTitle)) {
        throw new Error('The upload or payload exceeded the server size limit (HTTP 413).');
      }
      throw new Error(
        htmlTitle
          ? `${fallbackError} (${htmlTitle})`
          : `${fallbackError} (Server returned HTML instead of JSON, HTTP ${res.status}).`
      );
    }

    throw new Error(`${fallbackError} (HTTP ${res.status}: ${trimmed.slice(0, 140)})`);
  }
}

/**
 * Helper to fetch JSON and automatically poll async server tasks `{ asyncTaskId }`
 * via `/api/tasks/:taskId` so long-running Veo / Whisper / FFmpeg operations NEVER
 * hit a reverse-proxy 504 Gateway Timeout HTML page.
 */
export async function fetchJsonWithAsyncTask<T = Record<string, unknown>>(
  url: string,
  init: RequestInit,
  options?: {
    fallbackError?: string;
    pollIntervalMs?: number;
    maxWaitMs?: number;
    onProgress?: (detail: string) => void;
  }
): Promise<T> {
  const fallbackError = options?.fallbackError || 'Server request failed.';
  const pollIntervalMs = options?.pollIntervalMs ?? 2000;
  const maxWaitMs = options?.maxWaitMs ?? 360_000;

  const res = await fetch(url, init);
  const data = await readJsonSafe<T & { asyncTaskId?: string; detail?: string }>(
    res,
    fallbackError
  );

  if (!data || typeof data !== 'object' || !data.asyncTaskId) {
    return data as T;
  }

  const taskId = data.asyncTaskId;
  if (data.detail && options?.onProgress) {
    options.onProgress(data.detail);
  }

  const startedAt = Date.now();
  let transientErrors = 0;

  while (Date.now() - startedAt < maxWaitMs) {
    await new Promise((r) => setTimeout(r, pollIntervalMs));
    try {
      const pollRes = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`);
      const pollData = await readJsonSafe<{
        status: 'running' | 'done' | 'error';
        detail?: string;
        result?: T;
        error?: string;
      }>(pollRes, 'Failed to check background task status.');

      transientErrors = 0;

      if (pollData.detail && options?.onProgress) {
        options.onProgress(pollData.detail);
      }
      if (pollData.status === 'done') {
        return (pollData.result ?? ({} as T)) as T;
      }
      if (pollData.status === 'error') {
        throw new Error(pollData.error || fallbackError);
      }
    } catch (err) {
      // Stop immediately on real server task errors; tolerate brief gateway blips
      const msg = err instanceof Error ? err.message : String(err);
      if (!/temporarily busy|timed out|HTTP 502|HTTP 503|HTTP 504|Failed to fetch/i.test(msg)) {
        throw err;
      }
      transientErrors++;
      if (transientErrors >= 8) {
        throw err;
      }
    }
  }

  throw new Error('Background task timed out after waiting 6 minutes. Please try again.');
}
