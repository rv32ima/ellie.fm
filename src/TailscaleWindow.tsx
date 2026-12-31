import { useState } from 'preact/hooks';
import { isSafeAuthUrl, isValidIPv4, sanitizeHostLabel } from './netSafety';
import type { VMState } from './TerminalWindow';
import './TailscaleWindow.css';

export interface TSPeer {
  name: string;
  ipv4: string;
  online: boolean;
}

export interface TSNetMap {
  selfName: string;
  selfIPv4: string;
  selfAddresses: string[];
  magicDNSSuffix: string;
  peers: TSPeer[];
}

export interface TSConnectConfig {
  hostname: string;
  controlURL: string;
  authKey: string;
}

export type TSState =
  | 'Off'
  | 'Loading'
  | 'NoState'
  | 'NeedsLogin'
  | 'NeedsMachineAuth'
  | 'Starting'
  | 'Running'
  | 'Stopped'
  | 'Error';

interface Props {
  vmState: VMState;
  tsState: TSState;
  progress: string;
  authURL: string;
  netmap: TSNetMap | null;
  error: string;
  txFrames: number;
  rxFrames: number;
  logs: string[];
  hasSavedSession: boolean;
  onConnect: (cfg: TSConnectConfig) => void;
  onDisconnect: () => void;
  onLogout: () => void;
  onRunCommand: (cmd: string) => void;
  onConfigureEth0: () => void;
}

export function TailscaleWindow({
  vmState,
  tsState,
  progress,
  authURL,
  netmap,
  error,
  txFrames,
  rxFrames,
  logs,
  hasSavedSession,
  onConnect,
  onDisconnect,
  onLogout,
  onRunCommand,
  onConfigureEth0,
}: Props) {
  const [hostname, setHostname] = useState('catmod-riscv');
  const [controlURL, setControlURL] = useState('https://controlplane.tailscale.com');
  const [authKey, setAuthKey] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [peerFilter, setPeerFilter] = useState<'online' | 'all'>('online');
  const [copiedSSH, setCopiedSSH] = useState(false);

  const isActive =
    tsState === 'Loading' ||
    tsState === 'NoState' ||
    tsState === 'NeedsLogin' ||
    tsState === 'NeedsMachineAuth' ||
    tsState === 'Starting' ||
    tsState === 'Running';

  const handleSubmit = (e: Event) => {
    e.preventDefault();
    onConnect({
      hostname: hostname.trim() || 'catmod-riscv',
      controlURL: controlURL.trim() || 'https://controlplane.tailscale.com',
      authKey: authKey.trim(),
    });
  };

  const onlinePeers = (netmap?.peers || []).filter((p) => p.online);
  const offlinePeers = (netmap?.peers || []).filter((p) => !p.online);
  const visiblePeers =
    peerFilter === 'online' && onlinePeers.length > 0
      ? onlinePeers
      : [...onlinePeers, ...offlinePeers];

  const shortHost = sanitizeHostLabel((netmap?.selfName || hostname).split('.')[0]);
  const sshCmd = `ssh -o StrictHostKeyChecking=no ${shortHost}`;
  const safeAuthURL = isSafeAuthUrl(authURL) ? authURL : '';
  const safeSelfIPv4 =
    netmap && isValidIPv4(netmap.selfIPv4) ? netmap.selfIPv4 : '';

  return (
    <div className="ts-wrap">
      <div className="ts-head">
        <span className="ts-status">
          <span
            className={`ts-dot ${
              tsState === 'Running'
                ? 'ts-dot-on'
                : isActive
                  ? 'ts-dot-busy'
                  : 'ts-dot-off'
            }`}
          />
          {tsState === 'Running' && safeSelfIPv4 ? (
            <>
              <code>{safeSelfIPv4}</code>
              <span className="ts-status-muted">· {shortHost}</span>
            </>
          ) : (
            <span className={isActive ? '' : 'ts-status-muted'}>
              {tsState === 'Off' ? 'disconnected' : tsState.toLowerCase()}
            </span>
          )}
        </span>
        <div className="ts-head-actions">
          <button type="button" className="ts-link" onClick={() => setShowLogs((v) => !v)}>
            {showLogs ? 'hide logs' : 'logs'}
          </button>
          {isActive && (
            <>
              <button type="button" className="ts-link" onClick={onDisconnect}>
                disconnect
              </button>
              <button type="button" className="ts-link ts-link-danger" onClick={onLogout}>
                logout
              </button>
            </>
          )}
        </div>
      </div>

      {error && <div className="ts-notice ts-notice-err">{error}</div>}

      {tsState === 'Loading' && (
        <div className="ts-notice">{progress || 'loading tailscale (~6.7 mb)...'}</div>
      )}

      {safeAuthURL && tsState !== 'Running' && (
        <div className="ts-notice ts-notice-auth">
          <div className="ts-auth-row">
            <a
              href={safeAuthURL}
              target="_blank"
              rel="noreferrer"
              className="chip-btn chip-primary ts-auth-link"
            >
              authorize node -&gt;
            </a>
            <code className="ts-auth-url">{safeAuthURL}</code>
          </div>
          <div className="ts-hint">eth0 configures automatically once approved</div>
        </div>
      )}

      {!isActive && (
        <form className="ts-form" onSubmit={handleSubmit}>
          <label className="ts-field">
            <span>hostname</span>
            <input
              type="text"
              className="term-input"
              value={hostname}
              onInput={(e) => setHostname((e.target as HTMLInputElement).value)}
              placeholder="catmod-riscv"
            />
          </label>

          <div>
            <button
              type="button"
              className="ts-link"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              {showAdvanced ? '− hide control url / authkey' : '+ headscale / authkey'}
            </button>
          </div>

          {showAdvanced && (
            <div className="ts-adv">
              <label className="ts-field">
                <span>control url</span>
                <input
                  type="text"
                  className="term-input"
                  value={controlURL}
                  onInput={(e) => setControlURL((e.target as HTMLInputElement).value)}
                  placeholder="https://controlplane.tailscale.com"
                />
              </label>
              <label className="ts-field">
                <span>auth key</span>
                <input
                  type="password"
                  className="term-input"
                  value={authKey}
                  onInput={(e) => setAuthKey((e.target as HTMLInputElement).value)}
                  placeholder="tskey-auth-..."
                />
              </label>
            </div>
          )}

          <div className="launcher-row">
            <button type="submit" className="chip-btn chip-primary">
              {hasSavedSession
                ? (vmState === 'off' ? 'boot + resume' : 'resume')
                : (vmState === 'off' ? 'boot + connect' : 'connect')}
            </button>
            {hasSavedSession && (
              <button type="button" className="chip-btn chip-danger" onClick={onLogout}>
                forget session
              </button>
            )}
          </div>
          <div className="ts-hint">
            {hasSavedSession
              ? 'saved session in localStorage · resumes without re-auth'
              : 'opt-in · bridges eth0 over DERP (~6.7 mb)'}
          </div>
        </form>
      )}

      {tsState === 'Running' && netmap && (
        <div className="ts-connected">
          <div className="ts-kv">
            <span className="ts-kv-k">fqdn</span>
            <code className="ts-kv-v" title={netmap.selfName || hostname}>
              {netmap.selfName || hostname}
            </code>

            <span className="ts-kv-k">ssh</span>
            <div className="ts-ssh-row">
              <code className="ts-kv-v ts-kv-ssh">{sshCmd}</code>
              <button
                type="button"
                className="ts-link"
                onClick={() => {
                  navigator.clipboard?.writeText(sshCmd).catch(() => {});
                  setCopiedSSH(true);
                  setTimeout(() => setCopiedSSH(false), 1400);
                }}
              >
                {copiedSSH ? 'copied' : 'copy'}
              </button>
            </div>

            <span className="ts-kv-k">eth0</span>
            <code className="ts-kv-v">
              tx {txFrames} · rx {rxFrames}
            </code>
          </div>

          <div className="ts-cmds">
            <button type="button" className="chip-btn" onClick={onConfigureEth0}>
              ts-up
            </button>
            <button
              type="button"
              className="chip-btn"
              onClick={() => onRunCommand('ip addr show eth0\n')}
            >
              ip addr
            </button>
            <button
              type="button"
              className="chip-btn"
              onClick={() => onRunCommand('ping -c 3 100.100.100.100\n')}
            >
              ping .100
            </button>
            <button
              type="button"
              className="chip-btn chip-primary"
              disabled={!safeSelfIPv4}
              onClick={() => {
                if (!safeSelfIPv4) return;
                onRunCommand(
                  `httpd -p 8080 -h /dom && echo "http://${safeSelfIPv4}:8080/"\n`
                );
              }}
            >
              serve /dom :8080
            </button>
          </div>

          <div className="ts-peers-wrap">
            <div className="ts-peers-hdr">
              <span>peers</span>
              <div className="ts-tabs">
                <button
                  type="button"
                  className={`ts-tab ${peerFilter === 'online' ? 'ts-tab-active' : ''}`}
                  onClick={() => setPeerFilter('online')}
                >
                  online ({onlinePeers.length})
                </button>
                <button
                  type="button"
                  className={`ts-tab ${peerFilter === 'all' ? 'ts-tab-active' : ''}`}
                  onClick={() => setPeerFilter('all')}
                >
                  all ({(netmap.peers || []).length})
                </button>
              </div>
            </div>

            <div className="ts-peers-list">
              {visiblePeers.length === 0 ? (
                <div className="ts-hint">no peers</div>
              ) : (
                visiblePeers.map((p) => {
                  const safePeerIPv4 = isValidIPv4(p.ipv4) ? p.ipv4 : '';
                  return (
                    <div
                      key={p.ipv4}
                      className={`ts-peer-row ${p.online ? '' : 'ts-peer-row-off'}`}
                    >
                      <span className={`ts-dot ${p.online ? 'ts-dot-on' : 'ts-dot-off'}`} />
                      <span className="ts-peer-name" title={p.name}>
                        {p.name.split('.')[0]}
                      </span>
                      <code className="ts-peer-ip">{p.ipv4}</code>
                      <button
                        type="button"
                        className="ts-link"
                        disabled={!safePeerIPv4}
                        onClick={() => {
                          if (!safePeerIPv4) return;
                          onRunCommand(`ping -c 3 ${safePeerIPv4}\n`);
                        }}
                      >
                        ping
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {showLogs && (
        <pre className="ts-log-box">
          {logs.length ? logs.join('\n') : '(no logs)'}
        </pre>
      )}
    </div>
  );
}
