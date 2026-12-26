import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleDollarSign,
  Layers3,
  Menu,
  Network,
  Plus,
  Route,
  ScanLine,
  ShieldCheck,
  X,
} from "lucide-react";
import { capabilities, faq, phases, studies, useCases } from "./content";
import { Brand, Label, Status } from "./ui";
import { How, PaymentSplit } from "./PaymentStories";
import { FooterSpotlight } from "./FooterSpotlight";
import { CapabilityDemo } from "./CapabilityDemos";
import { HeroFilm } from "./HeroFilm";

export function Nav() {
  const [menu, setMenu] = useState(false),
    [drop, setDrop] = useState("");
  useEffect(() => {
    const close = () => {
        setDrop("");
        setMenu(false);
      },
      esc = (e: KeyboardEvent) => {
        if (e.key === "Escape") close();
      },
      outside = (e: PointerEvent) => {
        if (!(e.target as Element).closest(".topnav")) close();
      };
    window.addEventListener("hashchange", close);
    window.addEventListener("keydown", esc);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("hashchange", close);
      window.removeEventListener("keydown", esc);
      document.removeEventListener("pointerdown", outside);
    };
  }, []);
  const [darkNav, setDarkNav] = useState(false);
  useEffect(() => {
    let id = 0;
    const measure = () => {
      id = 0;
      setDarkNav(
        Array.from(document.querySelectorAll(".dark")).some((el) => {
          const r = el.getBoundingClientRect();
          return r.top <= 36 && r.bottom > 36;
        }),
      );
    };
    const schedule = () => {
      if (!id) id = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);
  const group = (title: string, links: string[][]) => (
    <div className="navGroup">
      <button
        aria-expanded={drop === title}
        onClick={() => setDrop(drop === title ? "" : title)}
      >
        {title}
        <ChevronDown size={13} />
      </button>
      {drop === title && (
        <div className="navPop">
          {links.map(([n, href]) => (
            <a
              key={n}
              href={href}
              onClick={() => {
                setDrop("");
                setMenu(false);
              }}
            >
              {n}
              <ArrowUpRight size={12} />
            </a>
          ))}
        </div>
      )}
    </div>
  );
  return (
    <header className={"topnav " + (darkNav ? "overDark" : "")}>
      <div className="frame navInner">
        <Brand />
        <nav className={menu ? "open" : ""} aria-label="Primary navigation">
          <a href="/#product" onClick={() => setMenu(false)}>
            Product
          </a>
          {group(
            "Use cases",
            useCases.map((c, i) => [c[0], "/#use-" + i]),
          )}
          <a href="/case-study">Case study</a>
          <a href="/roadmap" onClick={() => setMenu(false)}>
            Roadmap
          </a>
          {group("Resources", [
            ["Whitepaper", "/whitepaper"],
            ["Protocol guide", "/guide"],
            ["How it works", "/#how-it-works"],
            ["FAQ", "/#faq"],
          ])}
          <a className="mobileOnly" href="/dashboard">
            Open dashboard
          </a>
        </nav>
        <a className="metalBtn liquidRim navCta" href="/dashboard">
          Open dashboard
        </a>
        <button
          className="mobileOnly iconbtn"
          aria-expanded={menu}
          aria-label="Toggle navigation"
          onClick={() => setMenu(!menu)}
        >
          {menu ? <X /> : <Menu />}
        </button>
      </div>
    </header>
  );
}
export function Footer() {
  return (
    <footer className="dark siteFooter">
      <div className="frame">
        <div className="footerCta">
          <h2>What should your next payment look like?</h2>
          <div>
            <p>
              Pick a name, choose your mix of SOL, USDC and USDT, and share
              one link. Every payment arrives split your way.
            </p>
            <div className="actions">
              <a className="metalBtn liquidRim" href="/dashboard#receive">
                Create your pay link <ArrowUpRight size={14} />
              </a>
              <a className="plainCta" href="/guide">
                Protocol guide <ArrowRight size={13} />
              </a>
            </div>
          </div>
        </div>
        <div className="footerCols">
          <div>
            <Brand />
            <p>Recipient-set payments on Solana.</p>
          </div>
          {[
            [
              "Explore",
              ["Capabilities", "/#product"],
              ["Use cases", "/#use-cases"],
              ["How it works", "/#how-it-works"],
            ],
            [
              "Resources",
              ["Whitepaper", "/whitepaper"],
              ["Roadmap", "/roadmap"],
              ["Case study", "/case-study"],
              ["Protocol guide", "/guide"],
            ],
            [
              "Workspace",
              ["Dashboard", "/dashboard"],
              ["Get paid", "/dashboard#receive"],
              ["Pay", "/dashboard#pay"],
              ["Payments", "/dashboard#receipts"],
            ],
          ].map(([h, ...links]) => (
            <div key={String(h)}>
              <small>{h}</small>
              {(links as string[][]).map(([n, u]) => (
                <a href={u} key={n}>
                  {n}
                </a>
              ))}
            </div>
          ))}
        </div>
        <FooterSpotlight />
        <div className="footerBase">
          <span>© 2026 Aliquot</span>
          <a href="#top">
            Back to top <ArrowUp size={12} />
          </a>
        </div>
      </div>
    </footer>
  );
}
const featureLinks = ["receive", "receipts", "pay", "receive"];
function FeatureArt({ i }: { i: number }) {
  if (i > 1) return <CapabilityDemo binding={i === 3} />;
  return (
    <div className="demoMount">
      <a
        href={"/dashboard#" + featureLinks[i]}
        className="featureArt"
        aria-label={"Explore " + capabilities[i].name}
      >
        <div className="artTop">
          <b>{capabilities[i].name}</b>
          <Status>Example</Status>
        </div>
        {i === 0 ? (
          <div className="mixArt">
            <div className="donut">
              {[
                [0, 49.5, "#62f8af38"],
                [50, 79.5, "#36f8d538"],
                [80, 99.5, "#cd9df738"],
              ].map(([from, to, tint]) => (
                <i
                  aria-hidden="true"
                  className="donutSector"
                  key={from}
                  style={
                    {
                      "--from": from + "%",
                      "--to": to + "%",
                      "--tint": tint,
                    } as React.CSSProperties
                  }
                />
              ))}
              <span>
                100<small>%</small>
              </span>
            </div>
            <div>
              {["SOL", "USDC", "USDT"].map((t, j) => (
                <div className="miniLeg" key={t}>
                  <i className={"tone" + j} />
                  {t}
                  <b>{[50, 30, 20][j]}%</b>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="receiptArt">
            <div className="receiptKpis">
              {[
                ["Input asset", "USDC"],
                ["Delivery legs", "03"],
                ["Conversion fee", "$0.00"],
              ].map(([label, value]) => (
                <div key={label}>
                  <small>{label}</small>
                  <b>{value}</b>
                </div>
              ))}
            </div>
            <small>INCOMING PAYMENT</small>
            <strong>$1,000.00</strong>
            <div className="sparkBars">
              {Array.from({ length: 42 }, (_, j) => (
                <i
                  key={j}
                  style={
                    {
                      height: 15 + Math.abs(Math.sin(j * 23.2)) * 80 + "%",
                    } as React.CSSProperties
                  }
                />
              ))}
            </div>
            <div className="ribbon">
              <Check size={13} />3 delivery legs <span>AQ-6814</span>
            </div>
          </div>
        )}
        <div className="artFoot">
          Open in workspace <ArrowUpRight size={13} />
        </div>
      </a>
    </div>
  );
}
function Capabilities() {
  const [active, setActive] = useState(0);
  useEffect(() => {
    const ob = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting)
            setActive(Number((e.target as HTMLElement).dataset.index));
      },
      { rootMargin: "-20% 0px -50% 0px" },
    );
    document.querySelectorAll("[data-index]").forEach((e) => ob.observe(e));
    return () => ob.disconnect();
  }, []);
  return (
    <section id="product" className="frame section">
      <Label>Capabilities</Label>
      <h2>
        Four parts of a payment, <em>from the link to the last token.</em>
      </h2>
      <div className="featureGrid">
        <nav aria-label="Capabilities">
          {capabilities.map((c, i) => (
            <a
              key={c.id}
              className={active === i ? "active" : ""}
              href={"#" + c.id}
            >
              {c.name}
            </a>
          ))}
        </nav>
        <div>
          {capabilities.map((c, i) => (
            <article
              key={c.id}
              id={c.id}
              data-index={i}
              className="featureCard"
            >
              <div className="featureLead">
                <img alt="" src={"/assets/" + c.icon + ".png"} />
                <p>
                  <b>{c.lead}</b> {c.text}
                </p>
              </div>
              <FeatureArt i={i} />
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
function UseCases() {
  const get = () => {
      const m = location.hash.match(/^#use-([0-4])$/);
      return m ? Number(m[1]) : 0;
    },
    [n, set] = useState(get);
  useEffect(() => {
    const fn = () => {
      if (/^#use-[0-4]$/.test(location.hash)) {
        set(get());
        document.getElementById("use-cases")?.scrollIntoView();
      }
    };
    fn();
    window.addEventListener("hashchange", fn);
    return () => window.removeEventListener("hashchange", fn);
  }, []);
  return (
    <section className="dark" id="use-cases">
      <div className="frame section useWrap">
        <Label>Use cases</Label>
        <h2>Who sets the terms of a payment?</h2>
        <div className="useTabs">
          {useCases.map((c, i) => (
            <button key={c[0]} aria-pressed={n === i} onClick={() => set(i)}>
              {c[0]}
            </button>
          ))}
        </div>
        <div className="useContent">
          <div>
            <h3>{useCases[n][1]}</h3>
            <p>{useCases[n][2]}</p>
          </div>
          <figure key={n}>
            <img
              src={"/assets/case-" + (n + 1) + ".png"}
              alt={
                [
                  "Studio professionals reviewing work",
                  "Colleagues at a desk",
                  "Team reviewing a shared project",
                  "A team at work",
                  "Planning a payment",
                ][n]
              }
            />
            <figcaption>
              <ScanLine size={16} />
              {useCases[n][3]}
            </figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
function StudyBand() {
  const [open, set] = useState(0);
  return (
    <section className="wash">
      <div className="frame section">
        <Label>Case study</Label>
        <div className="between">
          <h2>
            What happens to <em>a $1,000 invoice?</em>
          </h2>
          <a href="/case-study" className="plainCta">
            Read the study <ArrowUpRight size={13} />
          </a>
        </div>
        <div className="studyCards">
          {studies.map((s, i) => (
            <article className={open === i ? "selected" : ""} key={s.label}>
              <button aria-expanded={open === i} onClick={() => set(i)}>
                <span>{s.label}</span>
                {open !== i && <Plus size={15} />}
              </button>
              {open === i && (
                <div>
                  <strong>{s.metric}</strong>
                  <small>{s.caption}</small>
                  <h3>{s.title}</h3>
                  <p>{s.body}</p>
                </div>
              )}
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
function Roadmap() {
  const [open, set] = useState<number | null>(0);
  return (
    <section id="roadmap" className="frame section">
      <Label>Roadmap</Label>
      <h2>The route to live settlement.</h2>
      <p className="lead">
        Five phases, with a release condition at every step.
      </p>
      <div className="roadGrid">
        {phases.map((p, i) => (
          <button
            key={p.n}
            aria-expanded={i === open}
            onClick={() => set(i === open ? null : i)}
          >
            <small>
              PHASE {p.n} {i === 4 ? "· CONDITIONAL" : ""}
            </small>
            <h3>{p.title}</h3>
            <p>{p.intro}</p>
            <span>
              {i === open ? "Close details" : "View details"}{" "}
              {i === open ? "−" : "+"}
            </span>
          </button>
        ))}
      </div>
      {open !== null && (
        <div className="phaseDetail">
          <b>
            Phase {phases[open].n} · {phases[open].title}
          </b>
          <p>{phases[open].details}</p>
          <small>{phases[open].gate}</small>
        </div>
      )}
      <a className="plainCta roadMore" href="/roadmap">
        Open the full roadmap <ArrowRight size={13} />
      </a>
    </section>
  );
}
function Protection() {
  return (
    <section className="dark">
      <div className="frame section protect">
        <Label>Settlement safeguards</Label>
        <h2>Where a payment draws the line.</h2>
        <p>Three guarantees, with no Aliquot program on-chain.</p>
        <div className="protectGrid">
          {[
            ["depth", "A minimum on every swap"],
            ["routing", "All shares or none"],
            ["binding", "Browser-checked destination"],
          ].map(([f, t]) => (
            <div key={f}>
              <img src={"/assets/" + f + ".png"} alt="" />
              <h3>{t}</h3>
            </div>
          ))}
        </div>
        <div className="guardStory">
          <div>
            <Label>Protocol guide</Label>
            <h3>
              See what happens <em>when a swap can’t fill.</em>
            </h3>
            <a href="/guide#atomic" className="plainCta">
              Read how payments revert <ArrowUpRight size={13} />
            </a>
          </div>
          <div className="guardImage">
            <div>
              <Status>Example payment</Status>
              <strong>SOL swap</strong>
              <p>Reverted, payer kept funds</p>
              <small>Price outside recipient limit</small>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
export function Landing() {
  return (
    <>
      <Nav />
      <main>
        <section className="frame hero">
          <div className="heroCopy">
            <Label>Solana · Receive-mix payments</Label>
            <h1>
              Get paid <span className="tagGlyph liquidRim">@</span> your name.{" "}
              <em>Your wallet chooses how each payment is divided.</em>
            </h1>
            <div className="actions">
              <a className="paleBtn" href="/dashboard#pay">
                <img src="/assets/mix.png" alt="" /> Make a payment
              </a>
              <a className="inkBtn liquidRim" href="/dashboard">
                Open dashboard
              </a>
            </div>
          </div>
          <div className="heroArt">
            <HeroFilm />
            <a
              className="heroPreviewHit"
              href="/dashboard"
              aria-label="Open the Aliquot dashboard"
            >
              <span className="heroScreen">
                <img
                  src="/assets/workspace.png"
                  alt="Aliquot example workspace with four settlement metrics, daily volumes and recent receipts"
                  width="1280"
                  height="732"
                />
              </span>
            </a>
          </div>
          <div className="assetRail" aria-label="Product concepts">
            {[
              [CircleDollarSign, "SOL · USDC · USDT"],
              [Layers3, "Receive-mix"],
              [Network, "Solana"],
              [Route, "Jupiter routes"],
              [ShieldCheck, "No custom program"],
            ].map(([icon, t]) => {
              const Icon = icon as typeof Route;
              return (
                <span key={String(t)}>
                  <Icon />
                  {String(t)}
                </span>
              );
            })}
          </div>
        </section>
        <Capabilities />
        <UseCases />
        <How />
        <StudyBand />
        <section className="frame section fee">
          <Label>Costs</Label>
          <h2>
            Keep what already matches. <em>Convert the rest.</em>
          </h2>
          <div className="feeGrid">
            {[
              ["0 bps", "Same-asset transfer"],
              ["0 bps", "Aliquot fee by default"],
              ["≈0.002 SOL", "Once per new token account"],
              ["$0", "Lost when a payment reverts"],
            ].map(([n, s]) => (
              <div key={s}>
                <strong>{n}</strong>
                <p>{s}</p>
              </div>
            ))}
          </div>
          <PaymentSplit />
        </section>
        <Protection />
        <Roadmap />
        <section id="faq" className="frame section faq">
          <h2>
            Have questions?
            <br />
            <em>Find answers.</em>
          </h2>
          <div>
            {faq.map(([q, a], i) => (
              <details key={q} name="faq" open={i === 0}>
                <summary>
                  {q}
                  <Plus size={15} />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
