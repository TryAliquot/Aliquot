import { useEffect, useRef, useState } from "react";
import { Activity, ArrowLeft, ArrowUpRight, BookOpen, LayoutDashboard, Link2, Menu, ReceiptText, Wallet, X } from "lucide-react";
import { WalletButton, useWallet } from "./wallet";
import { Network } from "./Network";
import { OverviewView, ReceiptsView } from "./Activity";
import { GetPaidView } from "./GetPaid";
import { PayView } from "./Pay";
import { short } from "./solana";
import { Brand } from "./ui";

const nav = [
  { id: "overview", name: "Overview", icon: LayoutDashboard },
  { id: "receive", name: "Get paid", icon: Link2 },
  { id: "pay", name: "Pay", icon: ArrowUpRight },
  { id: "receipts", name: "Payments", icon: ReceiptText },
  { id: "network", name: "Network", icon: Activity },
];
const intro: Record<string, string> = {
  overview: "Payments you’ve received and your receive-mix.",
  receive: "Your pay link and how you want to be paid.",
  pay: "Pay anyone by name or address. They receive their own mix.",
  receipts: "Every payment you’ve sent or received, checked on-chain.",
  network: "Service and network status.",
};

export function Dashboard({ initial }: { initial?: string }) {
  const w = useWallet();
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeMenuButton = useRef<HTMLButtonElement>(null);
  const getView = () => (initial ? "pay" : location.hash.slice(1) || "overview");
  const [view, setView] = useState(getView);
  const [menu, setMenu] = useState(false);
  const [payKey, setPayKey] = useState(0);

  useEffect(() => {
    const route = () => {
      setView(getView());
      setMenu(false);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", route);
    return () => window.removeEventListener("hashchange", route);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  useEffect(() => {
    if (!menu) return;
    const narrow = matchMedia("(max-width: 809px)");
    const close = () => setMenu(false);
    const escape = (e: KeyboardEvent) => e.key === "Escape" && close();
    closeMenuButton.current?.focus();
    document.addEventListener("keydown", escape);
    narrow.addEventListener("change", close);
    return () => {
      document.removeEventListener("keydown", escape);
      narrow.removeEventListener("change", close);
      menuButton.current?.focus();
    };
  }, [menu]);

  const go = (id: string) => {
    if (initial) location.href = `/dashboard#${id}`;
    else location.hash = id;
  };
  const title = initial ? "Pay" : (nav.find((n) => n.id === view)?.name ?? "Overview");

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
