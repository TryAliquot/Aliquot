import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChartNoAxesCombined,
  Layers3,
  LayoutDashboard,
  Menu,
  Plus,
  ReceiptText,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  Wallet,
  X,
} from "lucide-react";
import { WalletConnect } from "./WalletConnect";
import { Network } from "./Network";
import { Glass } from "./Glass";
import { ActivityChart, ReceiptDetail, ReceiptTable } from "./Activity";
import { BindForm, MixForm, PayForm, Save } from "./Forms";
import {
  loadWorkspace,
  money,
  Receipt,
  short,
  storeKey,
  wallet,
} from "./model";
import { TokenLabel } from "./TokenLogo";
import { Brand, Status } from "./ui";
const nav = [
  { id: "overview", name: "Overview", icon: LayoutDashboard },
  { id: "receipts", name: "Receipts", icon: ReceiptText },
  { id: "mix", name: "Receive-mix", icon: SlidersHorizontal },
  { id: "binding", name: "Tag binding", icon: Tag },
  { id: "pay", name: "Simulate payment", icon: ArrowDownLeft },
  { id: "network", name: "Network health", icon: Activity },
];
export function Dashboard({ initial }: { initial?: string }) {
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeMenuButton = useRef<HTMLButtonElement>(null);
  const [paymentDraft, setPaymentDraft] = useState(0);
  const getView = () =>
    initial ? "pay" : location.hash.slice(1) || "overview";
  const [view, setView] = useState(getView),
    [menu, setMenu] = useState(false),
    [state, setState] = useState(loadWorkspace),
    [days, setDays] = useState(90),
    [selected, pick] = useState<Receipt | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    const route = () => {
      setView(getView());
      setMenu(false);
      pick(null);
      window.scrollTo(0, 0);
    };
    const sync = (e: StorageEvent) => {
      if (e.key === storeKey || e.key === null) setState(loadWorkspace());
    };
    window.addEventListener("hashchange", route);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("hashchange", route);
      window.removeEventListener("storage", sync);
    };
  }, [initial]);
  useEffect(() => {
    if (!menu) return;
    const narrow = matchMedia("(max-width: 809px)");
    const close = () => setMenu(false);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    closeMenuButton.current?.focus();
    document.addEventListener("keydown", escape);
    narrow.addEventListener("change", close);
    return () => {
      document.removeEventListener("keydown", escape);
      narrow.removeEventListener("change", close);
      menuButton.current?.focus();
    };
  }, [menu]);
  const save: Save = (fn) => {
    try {
      const current = loadWorkspace();
      const next = fn(current);
      if (!next) {
        setState(current);
        return false;
      }
      localStorage.setItem(storeKey, JSON.stringify(next));
      setState(next);
      setError("");
      return true;
    } catch {
      setError(
        "Your browser could not save the change. Enable local storage or free up space, then retry.",
      );
      return false;
    }
  };
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  since.setDate(since.getDate() - days + 1);
  const incoming = state.receipts.filter(
    (r) => r.destination.toLowerCase() === wallet,
  );
  const recent = incoming.filter((r) => r.date >= +since),
    settled = recent.filter((r) => r.outcome !== "Reverted"),
    total = settled.reduce((s, r) => s + r.cents, 0);
  const fallback = settled.filter((r) => r.outcome !== "As requested").length;
  const kpis = [
    {
      label: "Received volume",
      value: money(total),
      desc: "Settled in this period",
      icon: ChartNoAxesCombined,
      tag: days + "D",
    },
    {
      label: "Payments received",
      value: String(settled.length).padStart(2, "0"),
      desc: "Completed sample receipts",
      icon: ReceiptText,
      tag: "SETTLED",
    },
    {
      label: "Receive-mix",
      value: state.mix.map((l) => l.bps / 100).join(" / "),
      desc: (
        <span className="kpiTokens">
          {state.mix.map((l) => (
            <TokenLabel key={l.asset} token={l.asset} />
          ))}
        </span>
      ),
      icon: Layers3,
      tag: "%",
    },
    {
      label: "Safe-settle rate",
      value:
        (settled.length ? (100 * fallback) / settled.length : 0).toFixed(1) +
        "%",
      desc: "Payments with a fallback leg",
      icon: ShieldCheck,
      tag: "GUARD",
    },
  ];
  return (
    <div className="appShell">
      <a
        className="skip"
        href="#workspace-main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("workspace-main")?.focus();
        }}
      >
        Skip to workspace
      </a>
      {menu && (
        <button
          className="scrim"
          aria-label="Close navigation"
          onClick={() => setMenu(false)}
        />
      )}
      <aside
        id="workspace-navigation"
        aria-label="Workspace navigation"
        className={"sidebar " + (menu ? "shown" : "")}
      >
        <div className="sideBrand">
          <Brand />
          <button
            className="iconbtn mobileOnly"
            ref={closeMenuButton}
            aria-label="Close menu"
            onClick={() => setMenu(false)}
          >
            <X size={18} />
          </button>
        </div>
        <div className="workspaceName">
          <span className="workspaceIcon">
            <Wallet size={18} />
          </span>
          <span>
            <b>Studio wallet</b>
            <small>Example workspace</small>
          </span>
        </div>
        <small className="navLabel">Workspace</small>
        <nav>
          {nav.map(({ id, icon: Icon, name }) => (
            <a
              key={id}
              aria-current={view === id ? "page" : undefined}
              href={"/dashboard#" + id}
              onClick={() => setMenu(false)}
            >
              <Icon size={16} />
              {name}
            </a>
          ))}
        </nav>
        <div className="sideBottom">
          <a href="/guide">
            <BookOpen size={16} />
            Protocol guide
          </a>
          <a href="/">
            <ArrowLeft size={16} />
            Back to Aliquot
          </a>
          <div className="walletId">
            <span>A</span>
            <div>
              <b>
                {state.bindingActive === false ||
                state.destination.toLowerCase() !== wallet
                  ? "Studio wallet"
                  : state.tag}
              </b>
              <small>Example · {short(wallet)}</small>
            </div>
          </div>
        </div>
      </aside>
      <main inert={menu} id="workspace-main" tabIndex={-1} className="dashMain">
        <header className="dashBar">
          <div>
            <button
              className="iconbtn mobileOnly"
              ref={menuButton}
              aria-expanded={menu}
              aria-controls="workspace-navigation"
              aria-label="Open workspace menu"
              onClick={() => setMenu(true)}
            >
              <Menu size={18} />
            </button>
            <span>Workspace</span>
            <span>/</span>
            <b>{nav.find((n) => n.id === view)?.name ?? "Overview"}</b>
          </div>
          <div className="dashActions">
            <a
              className="solidBtn"
              aria-label="New payment"
              onClick={(event) => {
                if (
                  !event.ctrlKey &&
                  !event.metaKey &&
                  !event.shiftKey &&
                  !event.altKey &&
                  view === "pay"
                ) {
                  setPaymentDraft((draft) => draft + 1);
                  window.scrollTo(0, 0);
                }
              }}
              href="/dashboard#pay"
            >
              <Plus size={15} />
              <span>New payment</span>
            </a>
            <WalletConnect />
          </div>
        </header>
        <div className="dashBody">
          <div className="dashHeading">
            <div className="mono">
              <i className="liveDot" /> ELYSIUM <span>/</span> LOCAL PREVIEW
            </div>
            <h1>
              {view === "overview"
                ? "Settlement overview"
                : (nav.find((n) => n.id === view)?.name ?? "Workspace")}
            </h1>
            <p>
              {view === "overview"
                ? "Incoming payments, delivery outcomes and your wallet’s receive-mix."
                : "Example workspace · Changes are saved in this browser."}
            </p>
          </div>
          {error && <p role="alert">{error}</p>}
          {view === "overview" ? (
            <>
              <div className="kpiGrid">
                {kpis.map((k) => (
                  <div key={k.label} className="panel kpi">
                    <Glass />
                    <div>
                      <span>
                        {k.label === "Receive-mix" ? (
                          <a
                            className="kpiMixLink"
                            href="/dashboard#mix"
                            aria-label="Edit receive-mix"
                          >
                            {k.label} <ArrowRight size={12} />
                          </a>
                        ) : (
                          k.label
                        )}
                      </span>
                      <small>{k.tag}</small>
                    </div>
                    <strong>{k.value}</strong>
                    <footer>
                      {k.label !== "Receive-mix" && <k.icon size={14} />}
                      {k.desc}
                    </footer>
                  </div>
                ))}
              </div>
              <ActivityChart
                receipts={incoming}
                days={days}
                setDays={setDays}
              />
              <div className="tableTitle">
                <h3>Recent receipts</h3>
                <a href="/dashboard#receipts">
                  View history <ArrowRight size={13} />
                </a>
              </div>
              <ReceiptTable rows={recent} open={pick} />
            </>
          ) : view === "receipts" ? (
            <ReceiptTable rows={state.receipts} open={pick} />
          ) : view === "mix" ? (
            <MixForm state={state} save={save} />
          ) : view === "binding" ? (
            <BindForm state={state} save={save} />
          ) : view === "network" ? (
            <Network />
          ) : view === "pay" ? (
            <PayForm
              key={paymentDraft}
              state={state}
              save={save}
              initial={initial}
              open={pick}
            />
          ) : (
            <p>
              Page unavailable. <a href="/dashboard#overview">Open overview</a>
            </p>
          )}
          <footer className="dashFoot">
            <Status>Sample data</Status>
            <span>No wallet signature or funds required.</span>
          </footer>
        </div>
      </main>
      {selected && (
        <ReceiptDetail receipt={selected} close={() => pick(null)} />
      )}
    </div>
  );
}
