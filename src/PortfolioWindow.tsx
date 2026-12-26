interface ProjectItem {
  name: string;
  stack: string;
  metric?: string;
  href?: string;
  summary: string;
}

const WORK_PROJECTS: ProjectItem[] = [
  {
    name: 'distributed cellular rtb ad bidder',
    stack: 'rust (pingora) · zig · linux',
    metric: '64 cells · ~100k qps/cell',
    summary:
      'leading the rearchitecture of a high-frequency, low-latency real-time bidding stack into a cellular sharded data plane: a Pingora (Rust) router fronting a custom Zig load balancer and Zig RTB ad bidder. designed for ~100k QPS per cell across up to 64 cells (~6.4M QPS ceiling), vs a ~100k QPS ceiling on the legacy stack.',
  },
  {
    name: 'geneve traffic mirroring & replay daemon',
    stack: 'go · geneve · linux networking',
    metric: '10k+ qps',
    summary:
      'built a Go traffic-mirroring daemon ingesting GENEVE-encapsulated production bidstreams and replaying 10k+ QPS onto shadow and test RTB bidders, paired with a 30-minute healthy bake deploy gate for live tail-latency validation before rollout.',
  },
  {
    name: 'nixos low-latency serving migration',
    stack: 'nixos · linux · hydra · tracy',
    metric: 'p99 75-100ms -> 20ms',
    summary:
      'migrated a 100k+ QPS Zig ad bidder from Kubernetes onto declarative NixOS nodes across two regions, cutting p99 bidding latency from 75-100ms down to 20ms, and rolled out Nix across 200+ machines, Nix-built containers, Hydra deploys, and Tracy profiling.',
  },
  {
    name: 'anycast reverse proxy & wireguard mesh',
    stack: 'nixos · wireguard · go · nats',
    metric: '12 us pops',
    summary:
      'built and operated an Anycast reverse proxy across a dozen US PoPs on NixOS alongside a Go + NATS WireGuard mesh control plane, private cloud microVM infrastructure, DPU networking R&D, and remote-cached Bazel CI (<2 min no-op builds).',
  },
  {
    name: 'real-time game telemetry & k8s backend',
    stack: 'clickhouse · victoriametrics · k8s',
    metric: '113.4k peak ccu',
    summary:
      'built real-time player analytics on ClickHouse and VictoriaMetrics ingesting from 38k+ game servers (5M active time series, 129B data points) alongside a Kubernetes backend serving 17.9k req/s peak across 113.4k concurrent players.',
  },
  {
    name: 'zero-alloc parsers & embedded yocto linux',
    stack: 'systems · ion / msgpack · yocto',
    summary:
      'hand-wrote a zero-allocation Amazon Ion & MessagePack parser with arbitrary-precision arithmetic, and built a custom Yocto Linux distribution for the NVIDIA Jetson Nano SBC.',
  },
];

const PERSONAL_PROJECTS: ProjectItem[] = [
  {
    name: 't4t.net (AS395388)',
    stack: 'bgp · bird · nixos · mellanox spectrum · cloud-hypervisor · openbao',
    metric: 'ipv4 /24 · ipv6 /48',
    href: 'https://t4t.net',
    summary:
      'got fed up with being a customer of an ISP, so i built one: an experimental autonomous system for trans people, colocated at KOMO Plaza in Seattle. announces an IPv4 /24 and IPv6 /48 via BIRD over redundant transit (RFC 5549, Routinator RPKI) across an impermanent-ZFS NixOS fleet including a Mellanox Spectrum SN2410 switch-router on a custom kernel, iPXE netboot, and Hydra/zoomies auto-deploys. runs declarative cloud-hypervisor cattle microVMs with hardware-offloaded 2x25G active-active Intel E810 SR-IOV VF-LAG and zero-touch Tailscale + X.509/SSH cert enrollment (custom Go certd against AWS KMS-backed step-ca + declarative tailscale-acl-sync), zero-ciphertext public GitOps via OpenTofu-managed OpenBao (mTLS FQDN-scoped policies, offline-safe templates, Tailscale OIDC), SSH-jailed restic backups, and a VictoriaLogs SIEM.',
  },
  {
    name: 'go-riscv & catmod.ing',
    stack: 'go · rv64gc · wasm · c',
    metric: '~50 mips jit',
    href: 'https://github.com/rv32ima/go-riscv',
    summary:
      'RV64GC Linux 6.18 emulator compiled to WebAssembly with a dynamic RV64-to-WASM basic-block JIT, virtio-fs (/dom), virtio-net (in-browser Tailscale node), and a custom virtio-dom (/dev/dom0) protocol driving Preact VDOM, binary framebuffers, WebGL2 shaders, and WebAudio directly from guest C binaries.',
  },
  {
    name: 'nocturne',
    stack: 'rust · pytorch · embedded linux · uart / hdlc · i2c · nix',
    metric: '4.3 mb static · local autopilot + 1d-tcn',
    href: 'https://github.com/rv32ima/nocturne',
    summary:
      'offline-first Rust daemon, OLED bedside UI, and self-hosted ML companion replacing Eight Sleep’s cloud & Autopilot subscription stack on jailbroken Pod 4 hubs (~4.3 MB static aarch64-musl binary, 1-3 MB RSS). speaks directly to the Frozen/Sensor MCUs over UART (HDLC + CRC16-CCITT) and I2C, extracts live BCG heart rate/HRV, breathing rate, and 6-zone capacitance presence, runs deterministic bedtime-relative local Autopilot + thermal wake alarms + Home Assistant MQTT, and pairs over a 50 Hz raw WebSocket + TTL-bounded nudge API with an online Bayesian Ridge thermal learner and a ~40k-param PyTorch causal 1D-TCN sleep stager (<1 ms CPU inference).',
  },
  {
    name: '/dev/hack core infrastructure',
    stack: 'k8s · fluxcd · rook-ceph · cnpg · terranix · go',
    metric: 'ex-maintainer · seattle',
    href: 'https://devhack.net',
    summary:
      'former core infrastructure maintainer for /dev/hack, a Seattle hackerspace: rolled out FluxCD GitOps, Rook-Ceph storage, CloudNativePG PostgreSQL migrations, step-ca PKI, revived VictoriaMetrics monitoring, declarative Terranix/OpenTofu RouterOS config, and a Go Firefox Marionette kiosk daemon (rotating Grafana dashboards, quote-speaking Browser Ponies, and a live JS /eval endpoint) on a flake-managed NixOS + Sway hub kiosk.',
  },
  {
    name: 'dma.space infrastructure',
    stack: 'nixos · arm64 · microvm · sr-iov · zfs · lanzaboote',
    metric: '128-core ampere altra · ex-maintainer',
    href: 'https://dma.space',
    summary:
      'former infrastructure maintainer for dma.space: built a declarative NixOS MicroVM platform centered on a 128-core / 128GB RAM Ampere Altra ARM64 host serving the majority of the space, with 32-VF SR-IOV NIC passthrough (VLAN tagging, static MACs, spoof checking), automatic per-VM ZFS dataset provisioning, host-shared systemd journals, Lanzaboote Secure Boot + comin GitOps (including patching Lanzaboote for comin interop), systemd-initrd SSH LUKS unlock, and SOPS secrets.',
  },
  {
    name: 'vex-v5-research',
    stack: 'reverse engineering · hardware · linux',
    summary:
      'deep hardware and firmware reverse engineering of the Vex V5 controller (with a Saleae logic analyzer) to figure out how to boot Linux on it.',
  },
];

function ProjectList({ items }: { items: ProjectItem[] }) {
  return (
    <div className="proj-list">
      {items.map((p) => (
        <article key={p.name} className="proj-card">
          <div className="proj-head">
            <div className="proj-title-row">
              {p.href ? (
                <a href={p.href} target="_blank" rel="noreferrer" className="proj-name">
                  {p.name}
                </a>
              ) : (
                <span className="proj-name">{p.name}</span>
              )}
              {p.metric && <span className="proj-metric">{p.metric}</span>}
            </div>
            <div className="proj-stack">{p.stack}</div>
          </div>
          <p className="proj-summary">{p.summary}</p>
        </article>
      ))}
    </div>
  );
}

export function PortfolioWindow({ onOpenPay }: { onOpenPay: () => void }) {
  return (
    <div className="proj-root">
      <div className="proj-intro">
        selected production systems and personal infrastructure work. production projects are
        described at the architectural level.{' '}
        <button type="button" className="proj-inline-btn" onClick={onOpenPay}>
          pay history -&gt;
        </button>
      </div>

      <div className="section">
        <div className="section-title">── [ production systems ]</div>
        <ProjectList items={WORK_PROJECTS} />
      </div>

      <div className="section" style={{ marginBottom: 0 }}>
        <div className="section-title">── [ open source &amp; personal ]</div>
        <ProjectList items={PERSONAL_PROJECTS} />
      </div>
    </div>
  );
}
