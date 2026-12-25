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
      'built a Go traffic-mirroring daemon that ingests GENEVE-encapsulated production traffic and replays 10k+ QPS onto shadow and test RTB bidders, enabling realistic load and tail-latency validation against live bidstreams before rollout.',
  },
  {
    name: 'nixos low-latency serving migration',
    stack: 'nixos · linux · flakes',
    metric: 'p99 75-100ms -> 20ms',
    summary:
      'migrated production RTB serving nodes onto declarative, stripped-down NixOS images with deterministic builds and tuned runtime/kernel configuration, cutting p99 bidding latency from 75-100ms down to 20ms.',
  },
];

const PERSONAL_PROJECTS: ProjectItem[] = [
  {
    name: 'go-riscv & catmod.ing',
    stack: 'go · rv64gc · wasm · c',
    metric: '~50 mips jit',
    href: 'https://github.com/rv32ima/go-riscv',
    summary:
      'RV64GC Linux 6.18 emulator compiled to WebAssembly with a dynamic RV64-to-WASM basic-block JIT, virtio-fs (/dom), virtio-net (in-browser Tailscale node), and a custom virtio-dom (/dev/dom0) protocol driving Preact VDOM, binary framebuffers, WebGL2 shaders, and WebAudio directly from guest C binaries.',
  },
  {
    name: 't4t.net (AS215360)',
    stack: 'bgp · nixos · networking',
    href: 'https://t4t.net',
    summary:
      'experimental autonomous network and self-hosted infrastructure built for trans people, managed declaratively with NixOS.',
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
