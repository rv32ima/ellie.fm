import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { playSoftClick as playClick } from './sfx';
import { loadTurnstileScript } from './turnstile';

export interface GuestbookEntry {
  id: string;
  name: string;
  site?: string;
  message: string;
  createdAt: number;
}

function fmtDate(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '----.--.--';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

function shortHost(site: string): string {
  try {
    const u = new URL(site);
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    return `${u.hostname}${path}`.slice(0, 38);
  } catch {
    return site.slice(0, 38);
  }
}

export function formatGuestbookText(entries: GuestbookEntry[]): string {
  const header = `# catmod.ing guestbook.txt (${entries.length} entries)\n# sign from linux: echo "name: message" > /dom/guestbook\n\n`;
  if (entries.length === 0) return `${header}(no entries yet)\n`;
  return (
    header +
    entries
      .map((e) => {
        const site = e.site ? ` (${shortHost(e.site)})` : '';
        const body = e.message.replace(/\n+/g, ' / ');
        return `[${fmtDate(e.createdAt)}] <${e.name}>${site}: ${body}`;
      })
      .join('\n') +
    '\n'
  );
}

export function GuestbookWindow({
  refreshKey = 0,
  onEntriesChange,
}: {
  refreshKey?: number;
  onEntriesChange?: (entries: GuestbookEntry[]) => void;
} = {}) {
  const [entries, setEntries] = useState<GuestbookEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [site, setSite] = useState('');
  const [message, setMessage] = useState('');
  const [hp, setHp] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string | null>(
    (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || null
  );
  const [turnstileReady, setTurnstileReady] = useState(false);
  const [turnstileLoadErr, setTurnstileLoadErr] = useState(false);
  const [turnstileRetryKey, setTurnstileRetryKey] = useState(0);
  const turnstileRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);
  const turnstileTokenRef = useRef<string | null>(null);

  const fetchEntries = useCallback(async () => {
    setLoading(true);
    setLoadErr(null);
    try {
      const res = await fetch('/api/guestbook', { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as {
        entries?: GuestbookEntry[];
        turnstileSiteKey?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setLoadErr(data.error || `http ${res.status}`);
      } else {
        if ('turnstileSiteKey' in data) {
          setTurnstileSiteKey(data.turnstileSiteKey || null);
        }
        if (Array.isArray(data.entries)) {
          setEntries(data.entries);
          onEntriesChange?.(data.entries);
        }
      }
    } catch {
      setLoadErr('could not reach /api/guestbook');
    } finally {
      setLoading(false);
    }
  }, [onEntriesChange]);

  useEffect(() => {
    void fetchEntries();
  }, [fetchEntries, refreshKey]);

  useEffect(() => {
    if (!turnstileSiteKey || !turnstileRef.current) return;
    let cancelled = false;
    setTurnstileLoadErr(false);
    setTurnstileReady(false);
    turnstileTokenRef.current = null;

    void loadTurnstileScript()
      .then((ts) => {
        if (cancelled || !turnstileRef.current) return;
        turnstileWidgetIdRef.current = ts.render(turnstileRef.current, {
          sitekey: turnstileSiteKey,
          action: 'guestbook',
          theme: 'dark',
          appearance: 'interaction-only',
          callback: (token) => {
            if (cancelled) return;
            turnstileTokenRef.current = token;
            setTurnstileReady(true);
            setTurnstileLoadErr(false);
          },
          'expired-callback': () => {
            if (cancelled) return;
            turnstileTokenRef.current = null;
            setTurnstileReady(false);
          },
          'error-callback': () => {
            if (cancelled) return;
            turnstileTokenRef.current = null;
            setTurnstileReady(false);
            setTurnstileLoadErr(true);
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          setTurnstileLoadErr(true);
        }
      });

    return () => {
      cancelled = true;
      turnstileTokenRef.current = null;
      if (turnstileWidgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // ignore cleanup errors
        }
      }
      turnstileWidgetIdRef.current = null;
    };
  }, [turnstileSiteKey, turnstileRetryKey]);

  const onSubmit = async (e: Event) => {
    e.preventDefault();
    if (submitting) return;
    const trimmedName = name.trim();
    const trimmedMsg = message.trim();
    if (!trimmedName || !trimmedMsg) {
      setStatus({ kind: 'err', text: 'name and message are required' });
      return;
    }

    if (turnstileSiteKey && !turnstileTokenRef.current) {
      if (turnstileLoadErr) {
        setTurnstileLoadErr(false);
        if (turnstileWidgetIdRef.current && window.turnstile) {
          try {
            window.turnstile.reset(turnstileWidgetIdRef.current);
          } catch {
            setTurnstileRetryKey((k) => k + 1);
          }
        } else {
          setTurnstileRetryKey((k) => k + 1);
        }
        setStatus({
          kind: 'err',
          text: 'retrying human check... (allow challenges.cloudflare.com if blocked)',
        });
      } else {
        setStatus({
          kind: 'err',
          text: 'waiting on human check... try again in a sec :3',
        });
      }
      return;
    }

    playClick();
    setSubmitting(true);
    setStatus(null);
    const turnstileToken = turnstileTokenRef.current || undefined;
    try {
      const res = await fetch('/api/guestbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          site: site.trim() || undefined,
          message: trimmedMsg,
          hp,
          ...(turnstileToken ? { turnstileToken } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        pending?: boolean;
        entries?: GuestbookEntry[];
        error?: string;
      };
      if (!res.ok) {
        setStatus({ kind: 'err', text: data.error || `http ${res.status}` });
      } else {
        if (Array.isArray(data.entries)) {
          setEntries(data.entries);
          onEntriesChange?.(data.entries);
        }
        setMessage('');
        setStatus({
          kind: 'ok',
          text: data.pending
            ? 'signed! held for a quick review before showing up :3'
            : 'signed! thanks for visiting :3',
        });
      }
    } catch {
      setStatus({ kind: 'err', text: 'network error while signing' });
    } finally {
      setSubmitting(false);
      if (turnstileSiteKey && turnstileWidgetIdRef.current && window.turnstile) {
        turnstileTokenRef.current = null;
        setTurnstileReady(false);
        try {
          window.turnstile.reset(turnstileWidgetIdRef.current);
        } catch {
          // ignore reset errors
        }
      }
    }
  };

  return (
    <div className="gb-root">
      <div className="gb-head">
        <span>leave a note in guestbook.txt :3 plain text, no account needed.</span>
        <div className="gb-head-right">
          <span className="gb-count">{entries.length} signed</span>
          <button
            type="button"
            className="proj-inline-btn"
            onClick={() => {
              playClick();
              void fetchEntries();
            }}
          >
            [refresh]
          </button>
        </div>
      </div>

      <form className="gb-form" onSubmit={onSubmit}>
        <div className="gb-row">
          <input
            type="text"
            className="gb-input"
            placeholder="name *"
            value={name}
            maxLength={24}
            required
            onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)}
          />
          <input
            type="text"
            className="gb-input"
            placeholder="website (optional)"
            value={site}
            maxLength={80}
            onInput={(e) => setSite((e.currentTarget as HTMLInputElement).value)}
          />
        </div>
        <input
          type="text"
          className="gb-hp"
          name="homepage_confirm"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          value={hp}
          onInput={(e) => setHp((e.currentTarget as HTMLInputElement).value)}
        />
        <textarea
          className="gb-textarea"
          rows={2}
          placeholder="write something nice (or unhinged)..."
          value={message}
          maxLength={280}
          required
          onInput={(e) => setMessage((e.currentTarget as HTMLTextAreaElement).value)}
        />
        <div className="gb-form-foot">
          <span className="gb-meta">
            {status ? (
              <span className={status.kind === 'err' ? 'gb-err' : 'gb-ok'}>{status.text}</span>
            ) : (
              `${message.length}/280${turnstileSiteKey && !turnstileReady && !turnstileLoadErr ? ' · checking...' : ''}`
            )}
          </span>
          <button type="submit" className="chip-btn chip-primary" disabled={submitting}>
            {submitting ? 'signing...' : 'sign'}
          </button>
        </div>
        {turnstileSiteKey && (
          <div className="gb-turnstile-wrap">
            <div className="gb-turnstile" ref={turnstileRef} />
            <div className="gb-privacy">
              spam protection via cloudflare turnstile (
              <a
                href="https://www.cloudflare.com/turnstile-privacy-policy/"
                target="_blank"
                rel="noopener noreferrer"
              >
                privacy policy
              </a>
              )
            </div>
          </div>
        )}
      </form>

      <div className="section-title" style={{ marginBottom: 0 }}>
        ── [ entries ]
      </div>

      <div className="gb-list">
        {loading && entries.length === 0 ? (
          <div className="gb-empty">loading guestbook.txt...</div>
        ) : loadErr && entries.length === 0 ? (
          <div className="gb-empty gb-err">{loadErr}</div>
        ) : entries.length === 0 ? (
          <div className="gb-empty">no entries yet — be the first :3</div>
        ) : (
          entries.map((entry) => (
            <article key={entry.id} className="gb-entry">
              <div className="gb-entry-head">
                <div className="gb-who">
                  <span className="gb-name">{entry.name}</span>
                  {entry.site && (
                    <a
                      href={entry.site}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="gb-site"
                    >
                      {shortHost(entry.site)}
                    </a>
                  )}
                </div>
                <span className="gb-date">{fmtDate(entry.createdAt)}</span>
              </div>
              <p className="gb-msg">{entry.message}</p>
            </article>
          ))
        )}
      </div>
    </div>
  );
}
