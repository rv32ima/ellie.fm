export interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  theme?: 'light' | 'dark' | 'auto';
  appearance?: 'always' | 'execute' | 'interaction-only';
  execution?: 'render' | 'execute';
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: (errorCode?: string) => void;
}

export interface TurnstileApi {
  render(container: HTMLElement, options: TurnstileRenderOptions): string;
  execute(containerOrId: HTMLElement | string, options?: TurnstileRenderOptions): void;
  reset(widgetId?: string): void;
  remove(widgetId?: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loaderPromise: Promise<TurnstileApi> | null = null;

export function loadTurnstileScript(): Promise<TurnstileApi> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('turnstile requires a browser'));
  }
  if (window.turnstile) {
    return Promise.resolve(window.turnstile);
  }
  if (loaderPromise) {
    return loaderPromise;
  }

  loaderPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src^="${SCRIPT_SRC}"]`
    );

    if (existing && existing.dataset.turnstileLoading !== 'true') {
      existing.remove();
    }

    const active = document.querySelector<HTMLScriptElement>(
      `script[src^="${SCRIPT_SRC}"][data-turnstile-loading="true"]`
    );
    const script = active ?? document.createElement('script');

    const onReady = () => {
      delete script.dataset.turnstileLoading;
      if (window.turnstile) {
        resolve(window.turnstile);
      } else {
        script.remove();
        loaderPromise = null;
        reject(new Error('turnstile loaded without window.turnstile'));
      }
    };

    const onError = () => {
      delete script.dataset.turnstileLoading;
      script.remove();
      loaderPromise = null;
      reject(new Error('failed to load cloudflare turnstile'));
    };

    script.addEventListener('load', onReady, { once: true });
    script.addEventListener('error', onError, { once: true });

    if (!active) {
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.dataset.turnstileLoading = 'true';
      document.head.appendChild(script);
    }
  });

  return loaderPromise;
}

/**
 * Obtain a single-use Turnstile token programmatically (used when signing
 * from the in-browser Linux VM via `/dom/guestbook`).
 */
export async function requestTurnstileToken(
  siteKey: string,
  action = 'guestbook_vm',
  timeoutMs = 15_000
): Promise<string | null> {
  try {
    const ts = await loadTurnstileScript();
    const host = document.createElement('div');
    host.style.position = 'fixed';
    host.style.bottom = '8px';
    host.style.right = '8px';
    host.style.zIndex = '9999';
    document.body.appendChild(host);

    return await new Promise<string | null>((resolve) => {
      let widgetId: string | undefined;
      let done = false;
      const finish = (token: string | null) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        if (widgetId) {
          try {
            ts.remove(widgetId);
          } catch {
            // ignore cleanup errors
          }
        }
        host.remove();
        resolve(token);
      };

      const timer = window.setTimeout(() => finish(null), timeoutMs);

      try {
        widgetId = ts.render(host, {
          sitekey: siteKey,
          action,
          theme: 'dark',
          appearance: 'interaction-only',
          execution: 'execute',
          callback: (token) => finish(token),
          'expired-callback': () => finish(null),
          'error-callback': () => finish(null),
        });
        ts.execute(widgetId);
      } catch {
        finish(null);
      }
    });
  } catch {
    return null;
  }
}
