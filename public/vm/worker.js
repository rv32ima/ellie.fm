/* Web Worker running go-riscv (RV64GC Linux 6.18) + RV64->WASM dynamic JIT in WebAssembly */
importScripts('/vm/wasm_exec.js');

let booted = false;
let paused = false;
let wakeTimer = null;
let yieldPending = false;
let lastStatTime = 0;
let lastInstret = 0;
let lastCpuTelTime = 0;
let lastCpuInstret = 0;
let lastCpuBlocks = 0;
let lastCpuFlushes = 0;
const cpuRegScratch = new Uint8Array(128);
let pendingDomSync = null;
let netPort = null;

const LAZY_ASSETS = {
  'badapple.bin': '/vm/assets/badapple.bin.zbin',
  'badapple.adpcm': '/vm/assets/badapple.adpcm.zbin',
  'doom1.wad': '/vm/assets/doom1.wad.zbin',
};
const loadedAssets = new Set();
const inflightAssets = new Map();

async function ensureLazyAsset(name) {
  if (loadedAssets.has(name)) return true;
  const url = LAZY_ASSETS[name];
  if (!url) throw new Error(`unknown asset: ${name}`);
  let p = inflightAssets.get(name);
  if (!p) {
    p = (async () => {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
      const gz = new Uint8Array(await resp.arrayBuffer());
      const raw = await gunzipBytes(gz);
      if (!self.rvPutAsset || !self.rvPutAsset(name, raw)) {
        throw new Error('rvPutAsset failed');
      }
      loadedAssets.add(name);
    })().finally(() => {
      inflightAssets.delete(name);
    });
    inflightAssets.set(name, p);
  }
  await p;
  return true;
}

function handleFetchAsset(clientID, name) {
  queueMicrotask(async () => {
    try {
      await ensureLazyAsset(name);
      if (booted && self.rvVDOMPushEvent) {
        self.rvVDOMPushEvent(
          clientID,
          JSON.stringify({ event: 'asset', name, ok: true, path: `/dom/assets/${name}` }) + '\n'
        );
        wakeNow();
      }
    } catch (err) {
      if (booted && self.rvVDOMPushEvent) {
        self.rvVDOMPushEvent(
          clientID,
          JSON.stringify({ event: 'asset', name, ok: false, error: String(err) }) + '\n'
        );
        wakeNow();
      }
    }
  });
}

// Sub-millisecond 0ms yield channel (avoids browser 4ms nested setTimeout clamp!)
const tickChannel = new MessageChannel();
tickChannel.port1.onmessage = () => {
  if (!yieldPending) return;
  yieldPending = false;
  tick();
};

function attachNetPort(port) {
  if (netPort) {
    try { netPort.close(); } catch {}
  }
  netPort = port || null;
  if (!netPort) return;
  netPort.onmessage = (ev) => {
    if (booted && self.rvNetPushFrame && ev.data) {
      self.rvNetPushFrame(ev.data);
      wakeNow();
    }
  };
}

function createRVJIT(mem) {
  let xPtr = 0, pcPtr = 0, ramPtr = 0, ramSize = 0;
  let itlbPtr = 0, rtlbPtr = 0, wtlbPtr = 0;
  let u32 = new Uint32Array(mem.buffer);
  const blocksById = [];
  const blockByPhys = new Map();

  return {
    configure(_x, _pc, _ram, _ramSize, _itlb, _rtlb, _wtlb) {
      xPtr = _x >>> 0;
      pcPtr = _pc >>> 0;
      ramPtr = _ram >>> 0;
      ramSize = _ramSize >>> 0;
      itlbPtr = _itlb >>> 0;
      rtlbPtr = _rtlb >>> 0;
      wtlbPtr = _wtlb >>> 0;
    },
    flush() {
      blocksById.length = 0;
      blockByPhys.clear();
    },
    flushUser() {
      for (const [phys, entry] of blockByPhys) {
        if ((entry.vpHi & 0x80000000) === 0) {
          blockByPhys.delete(phys);
        }
      }
      for (let i = 0; i < blocksById.length; i++) {
        const entry = blocksById[i];
        if (entry && (entry.vpHi & 0x80000000) === 0) {
          blocksById[i] = null;
        }
      }
    },
    compile(bytes, physPC, vpLo, vpHi) {
      try {
        const mod = new WebAssembly.Module(bytes);
        const inst = new WebAssembly.Instance(mod, { env: { mem } });
        const id = blocksById.length;
        const entry = { fn: inst.exports.run, vpLo: vpLo >>> 0, vpHi: vpHi >>> 0 };
        blocksById.push(entry);
        blockByPhys.set(physPC, entry);
        return id;
      } catch {
        return -1;
      }
    },
    // Executes starting JIT block and chains directly into subsequent compiled WASM blocks
    // across pages via Go's shared ITLB in WebAssembly.Memory without crossing back into Go!
    runChain(id, dLo, dHi, eLo, eHi, budget) {
      let entry = blocksById[id];
      if (!entry) return 0;
      let total = 0;
      const d0 = dLo | 0, d1 = dHi | 0;
      const e0 = eLo >>> 0, e1 = eHi >>> 0;
      const bareExec = (e0 === 0 && e1 === 0);

      for (;;) {
        const rem = budget - total;
        if (rem <= 0) break;
        let n = 0;
        try {
          n = entry.fn(xPtr, pcPtr, ramPtr, ramSize, rtlbPtr, wtlbPtr, d0, d1, rem) | 0;
        } catch (e) {
          // Graceful fallback if browser WASM runtime traps or hits code-space limit
          blocksById.length = 0;
          blockByPhys.clear();
          if (self.rvSetJIT) self.rvSetJIT(false);
          self.postMessage({ type: 'serial', text: `\r\n[jit] caught ${e}, falling back to interpreter\r\n` });
          break;
        }
        if (n <= 0) break;
        total += n;
        if (total >= budget) break;

        if (u32.buffer !== mem.buffer) {
          u32 = new Uint32Array(mem.buffer);
        }
        const pcIdx = pcPtr >>> 2;
        const pcLo = u32[pcIdx];
        const pcHi = u32[pcIdx + 1];
        const vpLo = (pcLo & ~0xfff) >>> 0;
        const vpHi = pcHi >>> 0;

        let physPC;
        if (bareExec) {
          physPC = pcHi * 4294967296 + pcLo;
        } else {
          const vpnLo = ((pcLo >>> 12) | (pcHi << 20)) >>> 0;
          const vpnHi = (pcHi >>> 12) >>> 0;
          const tlbIdx = (itlbPtr + ((vpnLo & 4095) * 24)) >>> 2;
          if (
            u32[tlbIdx + 4] !== e0 ||
            u32[tlbIdx + 5] !== e1 ||
            u32[tlbIdx] !== vpnLo ||
            u32[tlbIdx + 1] !== vpnHi
          ) {
            break;
          }
          const pfnLo = u32[tlbIdx + 2];
          const pfnHi = u32[tlbIdx + 3];
          physPC = pfnHi * 4294967296 + ((pfnLo | (pcLo & 0xfff)) >>> 0);
        }

        const next = blockByPhys.get(physPC);
        if (!next || next.vpLo !== vpLo || next.vpHi !== vpHi) {
          break;
        }
        entry = next;
      }
      return total;
    },
  };
}

async function fetchWithProgress(url, label) {
  let res;
  try {
    res = await fetch(url);
  } catch (e) {
    throw new Error(`fetch ${url} failed: ${e}`);
  }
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

function maybeEmitStats(now, forceIdle) {
  if (!self.rvStats) return;
  if (!forceIdle && now - lastStatTime < 400) return;
  const st = self.rvStats();
  if (!st) return;
  const dt = (now - lastStatTime) / 1000;
  const dInsns = Math.max(0, st.instret - lastInstret);
  const mips = forceIdle ? 0 : (dt > 0 ? dInsns / dt / 1e6 : 0);
  const jitPct = st.instret > 0 ? (100 * st.jitInsns) / st.instret : 0;
  lastStatTime = now;
  lastInstret = st.instret;
  self.postMessage({
    type: 'stats',
    compiledBlocks: st.compiledBlocks,
    jitPct,
    mips,
    jitEnabled: st.jitEnabled,
  });
}

function maybeEmitCpuTel(now, forceIdle) {
  if (!self.rvCpuSnapshot) return;
  if (!forceIdle && now - lastCpuTelTime < 33) return;
  const snap = self.rvCpuSnapshot(cpuRegScratch);
  if (!snap) return;
  const dt = lastCpuTelTime > 0 ? (now - lastCpuTelTime) / 1000 : 0.033;
  const dInsns = Math.max(0, snap.instret - lastCpuInstret);
  const mips = forceIdle ? 0 : (dt > 0 ? dInsns / dt / 1e6 : 0);
  const jitDelta =
    Math.max(0, snap.compiledBlocks - lastCpuBlocks) +
    Math.max(0, snap.flushes - lastCpuFlushes) * 4;
  lastCpuTelTime = now;
  lastCpuInstret = snap.instret;
  lastCpuBlocks = snap.compiledBlocks;
  lastCpuFlushes = snap.flushes;
  const regsCopy = cpuRegScratch.slice();
  self.postMessage(
    {
      type: 'cpu',
      alive: true,
      regs: regsCopy,
      mips,
      priv: snap.priv,
      wfi: !!snap.wfi || !!forceIdle,
      pcLo: snap.pcLo,
      pcHi: snap.pcHi,
      jitDelta,
    },
    [regsCopy.buffer]
  );
}

function scheduleTick(delayMs) {
  if (wakeTimer !== null) {
    clearTimeout(wakeTimer);
    wakeTimer = null;
  }
  if (!booted || paused) {
    yieldPending = false;
    return;
  }
  if (delayMs <= 0) {
    if (!yieldPending) {
      yieldPending = true;
      tickChannel.port2.postMessage(0);
    }
    return;
  }
  yieldPending = false;
  wakeTimer = setTimeout(() => {
    wakeTimer = null;
    tick();
  }, delayMs);
}

function wakeNow() {
  if (!booted || paused) return;
  yieldPending = false;
  if (wakeTimer !== null) {
    clearTimeout(wakeTimer);
    wakeTimer = null;
  }
  tick();
}

function tick() {
  if (!booted || paused) {
    return;
  }

  try {
    const t0 = performance.now();
    let status = 0;
    while (performance.now() - t0 < 12) {
      status = self.rvStep(32768);
      if (status !== 0) break;
    }

    if (status === 2) {
      booted = false;
      if (wakeTimer !== null) {
        clearTimeout(wakeTimer);
        wakeTimer = null;
      }
      self.postMessage({ type: 'cpu', alive: false, mips: 0, priv: 0, wfi: true, pcLo: 0, pcHi: 0, jitDelta: 0 });
      self.postMessage({ type: 'status', state: 'halted' });
      return;
    }

    if (status === 1) {
      // Guest is in WFI: sleep until the exact CLINT/Sstc timer deadline (0% idle CPU!)
      const sleepMs = self.rvNextWakeupMs ? self.rvNextWakeupMs() : 50;
      const now = performance.now();
      if (sleepMs >= 50) {
        maybeEmitStats(now, true);
        maybeEmitCpuTel(now, true);
      } else {
        maybeEmitStats(now, false);
        maybeEmitCpuTel(now, false);
      }
      scheduleTick(sleepMs);
      return;
    }

    const now = performance.now();
    maybeEmitStats(now, false);
    maybeEmitCpuTel(now, false);
    scheduleTick(0);
  } catch (e) {
    booted = false;
    if (wakeTimer !== null) {
      clearTimeout(wakeTimer);
      wakeTimer = null;
    }
    self.postMessage({ type: 'error', message: `worker tick error: ${String(e)}` });
  }
}

async function startVM() {
  try {
    self.postMessage({ type: 'status', state: 'loading' });

    const go = new self.Go();
    const [wasmBytes, bios, kernelGz, initrdGz] = await Promise.all([
      fetchWithProgress('/vm/go-riscv.wasm', 'go-riscv.wasm'),
      fetchWithProgress('/vm/fw_dynamic.bin', 'opensbi'),
      fetchWithProgress('/vm/linux.zbin', 'linux 6.18'),
      fetchWithProgress('/vm/initramfs.zbin', 'initramfs'),
    ]);

    self.postMessage({ type: 'progress', label: 'decompressing linux + rootfs', loaded: 1, total: 1 });
    const [kernel, initrd] = await Promise.all([
      gunzipBytes(kernelGz),
      gunzipBytes(initrdGz),
    ]);

    const inst = await WebAssembly.instantiate(wasmBytes, go.importObject);
    self.__rvJIT = createRVJIT(inst.instance.exports.mem);
    go.run(inst.instance);

    const err = self.rvBoot(
      bios,
      kernel,
      initrd,
      (text) => self.postMessage({ type: 'serial', text }),
      (line) => self.postMessage({ type: 'dom', line }),
      128
    );
    if (err) {
      throw new Error(err);
    }

    if (pendingDomSync && self.rvSyncDOM) {
      self.rvSyncDOM(pendingDomSync);
    }

    if (self.rvSetNetTX) {
      self.rvSetNetTX((frame) => {
        if (!netPort) return;
        netPort.postMessage(frame, [frame.buffer]);
      });
    }

    if (self.rvSetVDOMTX) {
      self.rvSetVDOMTX((clientID, msgType, data) => {
        if (msgType === 2 && data instanceof Uint8Array) {
          self.postMessage({ type: 'vdom_bin', clientID, buf: data.buffer }, [data.buffer]);
          return;
        }
        if (msgType === 0 && typeof data === 'string' && data.includes('"fetch_asset"')) {
          const lines = data.split('\n');
          const passthrough = [];
          for (const raw of lines) {
            const trimmed = raw.trim();
            if (!trimmed) continue;
            if (trimmed.includes('"fetch_asset"')) {
              try {
                const parsed = JSON.parse(trimmed);
                if (parsed && parsed.op === 'fetch_asset' && typeof parsed.name === 'string') {
                  handleFetchAsset(clientID, parsed.name);
                  continue;
                }
              } catch {}
            }
            passthrough.push(trimmed);
          }
          if (passthrough.length > 0) {
            self.postMessage({ type: 'vdom_tx', clientID, msgType, text: passthrough.join('\n') + '\n' });
          }
          return;
        }
        self.postMessage({ type: 'vdom_tx', clientID, msgType, text: data });
      });
    }

    booted = true;
    paused = false;
    lastStatTime = performance.now();
    lastInstret = 0;
    self.postMessage({ type: 'status', state: 'running' });
    tick();
  } catch (e) {
    self.postMessage({ type: 'error', message: String(e) });
  }
}

self.onerror = (ev) => {
  self.postMessage({ type: 'error', message: `worker uncaught: ${ev.message || ev}` });
};

self.onmessage = (ev) => {
  try {
    const msg = ev.data;
    switch (msg.type) {
      case 'boot':
        startVM();
        break;
      case 'input':
        if (booted && self.rvSendInput) {
          self.rvSendInput(msg.text);
          wakeNow();
        }
        break;
      case 'pause':
        paused = !!msg.paused;
        self.postMessage({ type: 'status', state: paused ? 'paused' : (booted ? 'running' : 'off') });
        if (paused) {
          yieldPending = false;
          if (wakeTimer !== null) {
            clearTimeout(wakeTimer);
            wakeTimer = null;
          }
        } else {
          wakeNow();
        }
        break;
      case 'jit':
        if (booted && self.rvSetJIT) {
          self.rvSetJIT(!!msg.enabled);
          lastStatTime = 0;
          maybeEmitStats(performance.now(), false);
        }
        break;
      case 'dom_in':
        if (booted && self.rvSendDOM) {
          self.rvSendDOM(msg.line);
          wakeNow();
        }
        break;
      case 'dom_sync':
        pendingDomSync = JSON.stringify(msg.payload);
        if (booted && self.rvSyncDOM) {
          self.rvSyncDOM(pendingDomSync);
        }
        break;
      case 'net_port':
        attachNetPort(msg.port || null);
        break;
      case 'vdom_event':
        if (booted && self.rvVDOMPushEvent) {
          self.rvVDOMPushEvent(msg.clientID || 0, String(msg.text || ''));
          wakeNow();
        }
        break;
    }
  } catch (e) {
    self.postMessage({ type: 'error', message: `worker msg error: ${String(e)}` });
  }
};
