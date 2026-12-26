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
      {menu && <button className="scrim" aria-label="Close navigation" onClick={() => setMenu(false)} />}
      <aside id="workspace-navigation" aria-label="Workspace navigation" className={"sidebar " + (menu ? "shown" : "")}>
        <div className="sideBrand">
          <Brand />
          <button className="iconbtn mobileOnly" ref={closeMenuButton} aria-label="Close menu" onClick={() => setMenu(false)}>
            <X size={18} />
          </button>
        </div>
        <small className="navLabel">Workspace</small>
        <nav>
          {nav.map(({ id, icon: Icon, name }) => (
            <a key={id} aria-current={!initial && view === id ? "page" : undefined} href={"/dashboard#" + id} onClick={() => setMenu(false)}>
              <Icon size={16} />
              {name}
            </a>
          ))}
        </nav>
        <div className="sideBottom">
          <a href="/guide">
            <BookOpen size={16} />
            How it works
          </a>
          <a href="/">
            <ArrowLeft size={16} />
            Back to Aliquot
          </a>
          {w.address ? (
            <a className="sideAccount" href="/dashboard#receive" onClick={() => setMenu(false)}>
              <span className="workspaceIcon">{w.wallet ? <img src={w.wallet.icon} alt="" width={18} height={18} /> : <Wallet size={18} />}</span>
              <span>
                <b>{w.profile?.handle ? `@${w.profile.handle}` : short(w.address)}</b>
                <small>
                  <i className="liveDot" /> {w.profile?.handle ? short(w.address) : `${w.wallet?.name ?? "Wallet"} · Solana`}
                </small>
              </span>
            </a>
          ) : (
            <button className="sideAccount" onClick={() => (setMenu(false), w.openPicker())}>
              <span className="workspaceIcon">
                <Wallet size={16} />
              </span>
              <span>
                <b>Connect wallet</b>
                <small>Phantom, Solflare, Backpack…</small>
              </span>
            </button>
          )}
        </div>
      </aside>
      <main inert={menu} id="workspace-main" tabIndex={-1} className="dashMain">
        <header className="dashBar">
          <div>
            <button className="iconbtn mobileOnly" ref={menuButton} aria-expanded={menu} aria-controls="workspace-navigation" aria-label="Open workspace menu" onClick={() => setMenu(true)}>
              <Menu size={18} />
            </button>
            <span>Workspace</span>
            <span>/</span>
            <b>{title}</b>
          </div>
          <div className="dashActions">
            {!initial && view !== "pay" && (
              <a className="solidBtn" aria-label="New payment" href="/dashboard#pay" onClick={() => setPayKey((k) => k + 1)}>
                <ArrowUpRight size={15} />
                <span>Pay</span>
              </a>
            )}
            <WalletButton />
          </div>
        </header>
        <div className={"dashBody" + (initial || ["pay", "receive", "network"].includes(view) ? " narrow" : "")}>
          <div className="dashHeading">
            <div className="mono">
              <i className="liveDot" /> SOLANA <span>/</span> MAINNET
            </div>
            <h1>{initial ? `Pay ${initial.length > 20 ? short(initial) : initial}` : view === "overview" ? "Overview" : title}</h1>
            <p>{initial ? "They receive their own mix of SOL, USDC and USDT, in one transaction." : intro[view]}</p>
          </div>
          {initial || view === "pay" ? (
            <PayView key={payKey} initial={initial} />
          ) : view === "overview" ? (
            <OverviewView go={go} />
          ) : view === "receive" ? (
            <GetPaidView />
          ) : view === "receipts" ? (
            <ReceiptsView />
          ) : view === "network" ? (
            <Network />
          ) : (
            <p>
              Page unavailable. <a href="/dashboard#overview">Open overview</a>
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
