/* Opt-in Web Worker running Tailscale WireGuard/DERP userspace engine in WebAssembly.
 * Bridges raw L2 Ethernet frames directly to go-riscv's worker.js over a MessageChannel. */
importScripts('/vm/wasm_exec.js');

let bridge = null;
let netPort = null;
let wasmLoaded = false;
let autoLoginTriggered = false;
let txFrames = 0;
let rxFrames = 0;
let statsTimer = null;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchWithProgress(url, label) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const total = Number(res.headers.get('content-length') || 0);
  if (!res.body) {
    const buf = await res.arrayBuffer();
    self.postMessage({ type: 'progress', label, loaded: buf.byteLength, total: buf.byteLength });
    return new Uint8Array(buf);
  }
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    self.postMessage({ type: 'progress', label, loaded, total });
  }
  const out = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

async function gunzipBytes(bytes) {
  if (bytes.byteLength < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return bytes;
  }
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function attachNetPort(port) {
  if (netPort) {
    try { netPort.close(); } catch {}
  }
  netPort = port || null;
  if (!netPort) return;
  netPort.onmessage = (ev) => {
    if (bridge && ev.data) {
      txFrames++;
      bridge.pushEthTX(ev.data);
    }
  };
}

async function ensureWasmLoaded() {
  if (wasmLoaded && typeof self.newTSBridge === 'function') return;
  self.postMessage({ type: 'state', state: 'Loading' });
  const gz = await fetchWithProgress('/vm/ts-net.zbin', 'tailscale engine');
  self.postMessage({ type: 'progress', label: 'decompressing tailscale wasm', loaded: 1, total: 1 });
  const wasmBytes = await gunzipBytes(gz);

  const go = new self.Go();
  const inst = await WebAssembly.instantiate(wasmBytes, go.importObject);
  go.run(inst.instance).catch((e) => {
    self.postMessage({ type: 'error', message: `tailscale runtime exited: ${String(e)}` });
  });

  for (let i = 0; i < 200; i++) {
    if (typeof self.newTSBridge === 'function') break;
    await sleep(10);
  }
  if (typeof self.newTSBridge !== 'function') {
    throw new Error('ts-net.wasm did not register newTSBridge');
  }
  wasmLoaded = true;
}

async function startTailscale(cfg, initialState) {
  try {
    await ensureWasmLoaded();

    autoLoginTriggered = false;
    txFrames = 0;
    rxFrames = 0;

    const stateMap = Object.assign({}, initialState || {});
    const stateStorage = {
      getState: (key) => stateMap[key] || '',
      setState: (key, val) => {
        stateMap[key] = val;
        self.postMessage({ type: 'state_write', key, value: val });
      },
    };

    const hasAuthKey = !!(cfg.authKey && cfg.authKey.trim());
    const b = self.newTSBridge({
      hostname: cfg.hostname || 'catmod-riscv',
      controlURL: cfg.controlURL || 'https://controlplane.tailscale.com',
      authKey: cfg.authKey || '',
      stateStorage,
      onState: (state) => {
        self.postMessage({ type: 'state', state });
        if (state === 'NeedsLogin' && !hasAuthKey && !autoLoginTriggered) {
          autoLoginTriggered = true;
          b.login();
        }
      },
      onAuthURL: (url) => {
        self.postMessage({ type: 'auth_url', url });
      },
      onNetMap: (jsonStr) => {
        try {
          self.postMessage({ type: 'netmap', netmap: JSON.parse(jsonStr) });
        } catch {}
      },
      onError: (msg) => {
        self.postMessage({ type: 'error', message: String(msg) });
      },
      onLog: (line) => {
        self.postMessage({ type: 'log', line: String(line) });
      },
      onEthRX: (frame) => {
        rxFrames++;
        if (netPort) {
          netPort.postMessage(frame, [frame.buffer]);
        }
      },
    });

    if (b && b.error) {
      throw new Error(b.error);
    }
    bridge = b;
    bridge.start();

    if (statsTimer) clearInterval(statsTimer);
    statsTimer = setInterval(() => {
      self.postMessage({ type: 'stats', txFrames, rxFrames });
    }, 1000);
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e) });
  }
}

self.onerror = (ev) => {
  self.postMessage({ type: 'error', message: `ts-worker uncaught: ${ev.message || ev}` });
};

self.onmessage = (ev) => {
  const msg = ev.data;
  switch (msg.type) {
    case 'net_port':
      attachNetPort(msg.port || null);
      break;
    case 'connect':
      startTailscale(msg.config || {}, msg.initialState || {});
      break;
    case 'login':
      if (bridge) bridge.login();
      break;
    case 'logout':
      if (statsTimer) {
        clearInterval(statsTimer);
        statsTimer = null;
      }
      if (bridge) {
        bridge.logout();
        bridge = null;
      }
      self.postMessage({ type: 'state', state: 'Stopped' });
      break;
  }
};
