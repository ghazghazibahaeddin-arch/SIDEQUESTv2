export interface SafeJsonResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T | null;
  isHtml: boolean;
  error: string | null;
}

/**
 * Safely reads a Fetch Response as JSON without throwing
 * `SyntaxError: Unexpected token '<', "<!doctype "... is not valid JSON`
 * if an upstream proxy, cold-start server, or error boundary returns HTML.
 */
export async function safeReadJson<T = Record<string, unknown>>(
  res: Response
): Promise<SafeJsonResult<T>> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  let raw = '';
  try {
    raw = await res.text();
  } catch {
    return {
      ok: false,
      status: res.status,
      data: null,
      isHtml: false,
      error: `Unable to read response body (HTTP ${res.status}).`,
    };
  }

  const trimmed = raw.trim();
  const looksHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html');

  if (!trimmed) {
    return {
      ok: res.ok,
      status: res.status,
      data: null,
      isHtml: false,
      error: res.ok ? null : `Server returned an empty response (HTTP ${res.status}).`,
    };
  }

  if (looksHtml) {
    return {
      ok: false,
      status: res.status,
      data: null,
      isHtml: true,
      error: `Server returned HTML instead of JSON (HTTP ${res.status}). The server may still be starting — please retry in a moment.`,
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T;
    const errMsg =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as Record<string, unknown>).error === 'string'
        ? ((parsed as Record<string, unknown>).error as string)
        : null;
    return {
      ok: res.ok,
      status: res.status,
      data: parsed,
      isHtml: false,
      error: errMsg,
    };
  } catch {
    return {
      ok: false,
      status: res.status,
      data: null,
      isHtml: false,
      error: `Invalid JSON payload received from server (HTTP ${res.status}).`,
    };
  }
}
