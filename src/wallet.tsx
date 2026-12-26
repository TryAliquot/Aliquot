import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Copy, ExternalLink, LogOut, Repeat2, Smartphone, Wallet as WalletIcon } from "lucide-react";
import { getWalletAccountFeature, getWalletFeature, useWallets, type UiWallet, type UiWalletAccount } from "@wallet-standard/react";
import { getWalletAccountForUiWalletAccount } from "@wallet-standard/ui-registry";
import { StandardConnect, StandardDisconnect, type StandardConnectFeature, type StandardDisconnectFeature } from "@wallet-standard/features";
import {
  SolanaSignAndSendTransaction,
  SolanaSignMessage,
  SolanaSignTransaction,
  type SolanaSignAndSendTransactionFeature,
  type SolanaSignMessageFeature,
  type SolanaSignTransactionFeature,
} from "@solana/wallet-standard-features";
import { getBase58Decoder, getBase64Decoder } from "@solana/kit";
import { api, type Profile } from "./api";
import { toast } from "./toast";
import { CHAIN, INSTALL_WALLETS, isMobile, MOBILE_WALLETS, RPC_URL, short, solscanAccount } from "./solana";
import { Modal } from "./ui";

const STORE = "aliquot.wallet.v1";
type Saved = { wallet: string; address: string };

export class WalletError extends Error {
  constructor(readonly code: "REJECTED" | "NO_ACCOUNT" | "UNSUPPORTED" | "CLOSED" | "FAILED", message?: string) {
    super(message ?? code);
  }
}

/** Wallet errors arrive as anything: normalise "the person said no" so the UI can stay quiet about it. */
export function toWalletError(e: unknown): WalletError {
  if (e instanceof WalletError) return e;
  const err = e as { code?: number; name?: string; message?: string };
  const text = `${err?.name ?? ""} ${err?.message ?? ""}`.toLowerCase();
  if (err?.code === 4001 || /reject|denied|declin|cancel|closed|user abort/.test(text)) return new WalletError("REJECTED");
  return new WalletError("FAILED", err?.message);
}

const supports = (w: UiWallet) =>
  w.chains.includes(CHAIN) &&
  w.features.includes(StandardConnect) &&
  (w.features.includes(SolanaSignAndSendTransaction) || w.features.includes(SolanaSignTransaction));

type Ctx = {
  wallets: UiWallet[];
  wallet: UiWallet | null;
  account: UiWalletAccount | null;
  address: string | null;
  status: "idle" | "connecting" | "connected";
  profile: Profile | null | undefined; // undefined while loading
  refreshProfile: () => Promise<void>;
  connect: (w: UiWallet) => Promise<string>;
  disconnect: () => Promise<void>;
  /** Opens the wallet picker and resolves with the connected address. Use before an action that needs a wallet. */
  requestConnect: () => Promise<string>;
  openPicker: () => void;
  signMessage: (text: string) => Promise<string>; // base58 signature
  signAndSend: (base64Tx: string) => Promise<string>; // base58 transaction signature
};
const WalletContext = createContext<Ctx | null>(null);

export function useWallet(): Ctx {
  const c = useContext(WalletContext);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}

function readSaved(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? "null");
    return s && typeof s.wallet === "string" && typeof s.address === "string" ? s : null;
  } catch {
    return null;
  }
}
const writeSaved = (s: Saved | null) => {
  try {
    if (s) localStorage.setItem(STORE, JSON.stringify(s));
    else localStorage.removeItem(STORE);
  } catch {
    /* private mode: the session still works, it just won't reconnect next visit */
  }
};

export function WalletProvider({ children }: { children: ReactNode }) {
  const all = useWallets();
  const wallets = useMemo(() => all.filter(supports), [all]);
  const [saved, setSaved] = useState<Saved | null>(readSaved);
  const [connecting, setConnecting] = useState(false);
  const [picker, setPicker] = useState(false);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const waiting = useRef<{ resolve: (a: string) => void; reject: (e: unknown) => void } | null>(null);
  const triedSilent = useRef(new Set<string>());

  const wallet = saved ? (wallets.find((w) => w.name === saved.wallet) ?? null) : null;
  // the wallet may switch accounts on its side: follow it rather than holding a stale address
  const account = wallet ? (wallet.accounts.find((a) => a.address === saved!.address) ?? wallet.accounts[0] ?? null) : null;
  const address = account?.address ?? null;

  useEffect(() => {
    if (account && saved && account.address !== saved.address) {
      const next = { wallet: saved.wallet, address: account.address };
      setSaved(next);
      writeSaved(next);
      toast.info("Switched account", `Now using ${short(account.address)} in ${saved.wallet}.`);
    }
  }, [account, saved]);

  // reconnect silently to the wallet used last time; never shows a prompt
  useEffect(() => {
    if (!saved || account || !wallet || triedSilent.current.has(wallet.name)) return;
    triedSilent.current.add(wallet.name);
    const f = getWalletFeature(wallet, StandardConnect) as StandardConnectFeature[typeof StandardConnect];
    f.connect({ silent: true }).catch(() => undefined);
  }, [saved, account, wallet]);

  const loadProfile = useCallback(async (a: string | null) => {
    if (!a) return setProfile(undefined);
    setProfile(undefined);
    try {
      setProfile(await api.profileByWallet(a));
    } catch {
      setProfile(null);
    }
  }, []);
  useEffect(() => {
    void loadProfile(address);
  }, [address, loadProfile]);

  const connect = useCallback(async (w: UiWallet) => {
    setConnecting(true);
    try {
      const f = getWalletFeature(w, StandardConnect) as StandardConnectFeature[typeof StandardConnect];
      const { accounts } = await f.connect();
      const first = accounts.find((a) => a.chains.includes(CHAIN)) ?? accounts[0];
      if (!first) throw new WalletError("NO_ACCOUNT");
      const next = { wallet: w.name, address: first.address };
      setSaved(next);
      writeSaved(next);
      setPicker(false);
      toast.success(`Connected to ${w.name}`, short(first.address));
      waiting.current?.resolve(first.address);
      waiting.current = null;
      return first.address;
    } catch (e) {
      throw toWalletError(e);
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    if (wallet?.features.includes(StandardDisconnect)) {
      const f = getWalletFeature(wallet, StandardDisconnect) as StandardDisconnectFeature[typeof StandardDisconnect];
      await f.disconnect().catch(() => undefined);
    }
    triedSilent.current.clear();
    setSaved(null);
    writeSaved(null);
    toast.info("Wallet disconnected", "Connect again any time from the top right.");
  }, [wallet]);

  const requestConnect = useCallback(() => {
    if (address) return Promise.resolve(address);
    waiting.current?.reject(new WalletError("CLOSED"));
    setPicker(true);
    return new Promise<string>((resolve, reject) => {
      waiting.current = { resolve, reject };
    });
  }, [address]);

  const closePicker = useCallback(() => {
    setPicker(false);
    waiting.current?.reject(new WalletError("CLOSED"));
    waiting.current = null;
  }, []);

  const signMessage = useCallback(
    async (text: string) => {
      if (!account) throw new WalletError("NO_ACCOUNT");
      if (!account.features.includes(SolanaSignMessage)) throw new WalletError("UNSUPPORTED", "This wallet can’t sign messages.");
      try {
        const f = getWalletAccountFeature(account, SolanaSignMessage) as SolanaSignMessageFeature[typeof SolanaSignMessage];
        const [out] = await f.signMessage({ account: getWalletAccountForUiWalletAccount(account), message: new TextEncoder().encode(text) });
        if (!out) throw new WalletError("FAILED");
        return getBase58Decoder().decode(out.signature);
      } catch (e) {
        throw toWalletError(e);
      }
    },
    [account],
  );

  const signAndSend = useCallback(
    async (base64Tx: string) => {
      if (!account) throw new WalletError("NO_ACCOUNT");
      const transaction = Uint8Array.from(atob(base64Tx), (c) => c.charCodeAt(0));
      const raw = getWalletAccountForUiWalletAccount(account);
      try {
        if (account.features.includes(SolanaSignAndSendTransaction)) {
          const f = getWalletAccountFeature(account, SolanaSignAndSendTransaction) as SolanaSignAndSendTransactionFeature[typeof SolanaSignAndSendTransaction];
          const [out] = await f.signAndSendTransaction({ account: raw, transaction, chain: CHAIN, options: { commitment: "confirmed" } });
          if (!out) throw new WalletError("FAILED");
          return getBase58Decoder().decode(out.signature);
        }
        // sign-only wallets: we broadcast the signed bytes ourselves
        const f = getWalletAccountFeature(account, SolanaSignTransaction) as SolanaSignTransactionFeature[typeof SolanaSignTransaction];
        const [out] = await f.signTransaction({ account: raw, transaction, chain: CHAIN });
        if (!out) throw new WalletError("FAILED");
        const res = await fetch(RPC_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "sendTransaction",
            params: [getBase64Decoder().decode(out.signedTransaction), { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 5 }],
          }),
        });
        const body = (await res.json()) as { result?: string; error?: { message?: string } };
        if (!body.result) throw new WalletError("FAILED", body.error?.message);
        return body.result;
      } catch (e) {
        throw toWalletError(e);
      }
    },
    [account],
  );

  const value: Ctx = {
    wallets,
    wallet,
    account,
    address,
    status: address ? "connected" : connecting ? "connecting" : "idle",
    profile,
    refreshProfile: () => loadProfile(address),
    connect,
    disconnect,
    requestConnect,
    openPicker: () => setPicker(true),
    signMessage,
    signAndSend,
  };
  return (
    <WalletContext.Provider value={value}>
      {children}
      {picker && <WalletPicker close={closePicker} />}
    </WalletContext.Provider>
  );
}

const initial = (name: string) => name.trim().charAt(0).toUpperCase();

function WalletPicker({ close }: { close: () => void }) {
  const { wallets, connect, status } = useWallet();
  const [pending, setPending] = useState<string | null>(null);
  const last = readSaved()?.wallet;
  const sorted = [...wallets].sort((a, b) => Number(b.name === last) - Number(a.name === last));
  const mobile = isMobile();

  const pick = async (w: UiWallet) => {
    setPending(w.name);
    try {
      await connect(w);
    } catch (e) {
      const we = e as WalletError;
      if (we.code === "REJECTED") toast.info("Request cancelled in your wallet", "Pick it again when you’re ready.");
      else toast.error(`${w.name} couldn’t connect`, "Unlock it and try again.");
    } finally {
      setPending(null);
    }
  };

  return (
    <Modal title="Connect a wallet" close={close}>
      <div className="walletPicker">
        {sorted.length > 0 ? (
          <>
            <p className="muted">Connecting shares your address only. It never moves funds.</p>
            <ul className="walletList">
              {sorted.map((w) => (
                <li key={w.name}>
                  <button className="walletOption" disabled={status === "connecting"} onClick={() => pick(w)} aria-label={`Connect ${w.name}`}>
                    <img src={w.icon} alt="" width={32} height={32} />
                    <span>
                      <b>{w.name}</b>
                      <small>{pending === w.name ? "Approve in your wallet…" : w.name === last ? "Last used" : "Detected"}</small>
                    </span>
                    {pending === w.name ? <i className="spinner" aria-hidden /> : <ChevronRight size={16} aria-hidden />}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : mobile ? (
          <>
            <p className="muted">Open Aliquot inside your wallet app. It connects there in one tap.</p>
            <ul className="walletList">
              {MOBILE_WALLETS.map((m) => (
                <li key={m.name}>
                  <a className="walletOption" href={m.open(location.href)}>
                    <span className="walletInitial" aria-hidden>
                      {initial(m.name)}
                    </span>
                    <span>
                      <b>Open in {m.name}</b>
                      <small>Opens this page in the {m.name} app</small>
                    </span>
                    <Smartphone size={16} aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <p className="muted">No Solana wallet found in this browser. Install one, then reload this page.</p>
            <ul className="walletList">
              {INSTALL_WALLETS.map((m) => (
                <li key={m.name}>
                  <a className="walletOption" href={m.url} target="_blank" rel="noreferrer">
                    <span className="walletInitial" aria-hidden>
                      {initial(m.name)}
                    </span>
                    <span>
                      <b>Get {m.name}</b>
                      <small>Browser extension and mobile app</small>
                    </span>
                    <ExternalLink size={16} aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
            <p className="muted small">Paying someone? You can also scan the QR code on their pay page with a phone wallet.</p>
          </>
        )}
      </div>
    </Modal>
  );
}

/** The header button: connect, or the connected wallet with a small menu. */
export function WalletButton() {
  const { address, wallet, status, profile, openPicker, disconnect } = useWallet();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", off);
    return () => {
      document.removeEventListener("mousedown", off);
      document.removeEventListener("keydown", off);
    };
  }, [open]);

  if (!address)
    return (
      <button className="connectWallet" onClick={openPicker} disabled={status === "connecting"}>
        <WalletIcon size={15} aria-hidden />
        <span>{status === "connecting" ? "Connecting…" : "Connect wallet"}</span>
      </button>
    );

  const label = profile?.handle ? `@${profile.handle}` : short(address);
  return (
    <div className="walletMenu" ref={ref}>
      <button
        className="connectWallet connected"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Wallet ${address}`}
        onClick={() => setOpen(!open)}
      >
        {wallet && <img src={wallet.icon} alt="" width={18} height={18} />}
        <span>{label}</span>
        <i aria-label="Solana" />
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div className="walletDropdown" role="menu">
          <div className="walletWho">
            <b>{label}</b>
            <small>
              {short(address)} · {wallet?.name}
            </small>
          </div>
          <button
            role="menuitem"
            onClick={async () => {
              setOpen(false);
              try {
                await navigator.clipboard.writeText(address);
                toast.success("Address copied", short(address));
              } catch {
                toast.error("Couldn’t copy", "Select the address and copy it by hand.");
              }
            }}
          >
            <Copy size={15} /> Copy address
          </button>
          <a role="menuitem" href={solscanAccount(address)} target="_blank" rel="noreferrer">
            <ExternalLink size={15} /> View on Solscan
          </a>
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              openPicker();
            }}
          >
            <Repeat2 size={15} /> Change wallet
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              void disconnect();
            }}
          >
            <LogOut size={15} /> Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
