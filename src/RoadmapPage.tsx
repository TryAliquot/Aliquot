import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Circle, CircleDashed, GitBranch, Hammer, Lock } from "lucide-react";
import { Footer, Nav } from "./Marketing";
import { phases, type PhaseStatus } from "./content";
import { Label } from "./ui";

const STATUS: Record<PhaseStatus, { label: string; icon: typeof Check }> = {
  shipped: { label: "Shipped", icon: Check },
  building: { label: "Building now", icon: Hammer },
  next: { label: "Up next", icon: ArrowRight },
  planned: { label: "Planned", icon: CircleDashed },
  conditional: { label: "Conditional", icon: GitBranch },
};
type Filter = "all" | "done" | "open";

const fromHash = () => {
  const m = /^#phase-(\d\d)$/.exec(location.hash);
  const i = m ? phases.findIndex((p) => p.n === m[1]) : -1;
  return i >= 0 ? i : Math.max(0, phases.findIndex((p) => p.status === "building"));
};

export function RoadmapPage() {
  const [active, setActive] = useState(fromHash);
  const [filter, setFilter] = useState<Filter>("all");
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const panel = useRef<HTMLDivElement>(null);

  const all = useMemo(() => phases.flatMap((p, pi) => p.items.map(([text, done]) => ({ text, done, pi }))), []);
  const done = all.filter((i) => i.done).length;
  const pct = Math.round((done / all.length) * 100);
  const current = phases.findIndex((p) => p.status === "building");
  const p = phases[active]!;
  const S = STATUS[p.status];
  const phaseDone = p.items.filter(([, d]) => d).length;

  const select = (i: number, focus = false) => {
    const next = (i + phases.length) % phases.length;
    setActive(next);
    history.replaceState(null, "", `#phase-${phases[next]!.n}`);
    if (focus) tabs.current[next]?.focus();
  };
  useEffect(() => {
    const onHash = () => setActive(fromHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  const visible = all.filter((i) => (filter === "all" ? true : filter === "done" ? i.done : !i.done));

  return (
    <>
      <Nav />
      <main className="frame roadPage">
        <header className="roadHero">
          <Label>Roadmap</Label>
          <h1>
            From one transaction <em>to a whole team’s payroll.</em>
          </h1>
          <p>Five phases. Each one ships only when its exit condition is met. Pick a phase to see what’s in it.</p>
          <div className="roadMeter" aria-label={`${done} of ${all.length} milestones shipped`}>
            <div className="roadMeterHead">
              <b>
                {done}
                <small> / {all.length}</small>
              </b>
              <span>milestones shipped</span>
              <strong>{pct}%</strong>
            </div>
            <div className="roadMeterBar">
              {phases.map((ph, i) => (
                <i
                  key={ph.n}
                  style={{ flex: ph.items.length }}
                  className={ph.status}
                  title={`Phase ${ph.n}: ${ph.items.filter(([, d]) => d).length} of ${ph.items.length}`}
                >
                  <span style={{ width: `${(ph.items.filter(([, d]) => d).length / ph.items.length) * 100}%` }}>{i === current && <em aria-hidden="true" />}</span>
                </i>
              ))}
            </div>
          </div>
        </header>

        <section className="roadTrackWrap" aria-label="Phases">
          <div
            className="roadTrack"
            role="tablist"
            aria-label="Roadmap phases"
            style={{ "--fill": `${(current / (phases.length - 1)) * 100}%` } as React.CSSProperties}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown") (e.preventDefault(), select(active + 1, true));
              if (e.key === "ArrowLeft" || e.key === "ArrowUp") (e.preventDefault(), select(active - 1, true));
              if (e.key === "Home") (e.preventDefault(), select(0, true));
              if (e.key === "End") (e.preventDefault(), select(phases.length - 1, true));
            }}
          >
            {phases.map((ph, i) => {
              const Icon = STATUS[ph.status].icon;
              return (
                <button
                  key={ph.n}
                  ref={(el) => void (tabs.current[i] = el)}
                  role="tab"
                  id={`tab-${ph.n}`}
                  aria-selected={i === active}
                  aria-controls="phase-panel"
                  tabIndex={i === active ? 0 : -1}
                  className={"roadNode " + ph.status}
                  onClick={() => select(i)}
                >
                  <span className="roadDot">
                    <Icon size={15} />
                  </span>
                  <small>PHASE {ph.n}</small>
                  <b>{ph.title}</b>
                  <span className="roadPill">{STATUS[ph.status].label}</span>
                </button>
              );
            })}
          </div>
        </section>

        <div ref={panel} className={"roadPanel " + p.status} role="tabpanel" id="phase-panel" aria-labelledby={`tab-${p.n}`} key={p.n}>
          <div className="roadPanelMain">
            <span className={"roadPill big " + p.status}>
              <S.icon size={13} /> {S.label}
            </span>
            <h2>
              <span>Phase {p.n}</span> {p.title}
            </h2>
            <p className="roadIntro">{p.intro}</p>
            <p>{p.details}</p>
            <div className="roadGate">
              <Lock size={14} />
              <span>{p.gate}</span>
            </div>
            <div className="roadPanelNav">
              <button className="smallBtn" onClick={() => select(active - 1)} disabled={active === 0}>
                <ArrowLeft size={14} /> Previous
              </button>
              <button className="smallBtn" onClick={() => select(active + 1)} disabled={active === phases.length - 1}>
                Next <ArrowRight size={14} />
              </button>
              {p.try && (
                <a className="inkBtn" href={p.try[1]}>
                  {p.try[0]} <ArrowUpRight size={14} />
                </a>
              )}
            </div>
          </div>
          <div className="roadChecklist">
            <div className="roadChecklistHead">
              <b>Deliverables</b>
              <span>
                {phaseDone} of {p.items.length} done
              </span>
            </div>
            <div className="roadRing" style={{ "--p": `${(phaseDone / p.items.length) * 100}` } as React.CSSProperties} aria-hidden="true" />
            <ul>
              {p.items.map(([text, d], i) => (
                <li key={text} className={d ? "done" : ""} style={{ animationDelay: `${i * 45}ms` }}>
                  {d ? <Check size={15} /> : <Circle size={15} />}
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <section className="roadBoard" aria-labelledby="board-title">
          <div className="roadBoardHead">
            <h2 id="board-title">Every milestone</h2>
            <div className="segmented roadFilter" role="group" aria-label="Filter milestones">
              {(
                [
                  ["all", `All ${all.length}`],
                  ["done", `Shipped ${done}`],
                  ["open", `Still to do ${all.length - done}`],
                ] as [Filter, string][]
              ).map(([f, label]) => (
                <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="roadCards">
            {visible.map((it) => (
              <button
                key={it.text}
                className={"roadCard " + (it.done ? "done" : "")}
                onClick={() => {
                  select(it.pi);
                  panel.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                }}
              >
                <small>
                  Phase {phases[it.pi]!.n} · {phases[it.pi]!.title}
                </small>
                <span>{it.text}</span>
                <em>{it.done ? <Check size={13} /> : <CircleDashed size={13} />}</em>
              </button>
            ))}
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
