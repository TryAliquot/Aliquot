import { useEffect, useRef, useState } from "react";
import { Wallet } from "lucide-react";
import { Modal } from "./ui";
import { short, isAddress } from "./model";

type Listener = (value: unknown) => void;
type Provider = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, listener: Listener): void;
  removeListener?(event: string, listener: Listener): void;
  isMetaMask?: boolean;
  providers?: Provider[];
};
export const elysium = {
  chainId: "0x1863d",
  chainName: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: ["https://rpc.elysium.kinetiq.xyz"],
  blockExplorerUrls: ["https://elysium.kinetiq.xyz/explorer"],
};
const firstAccount = (v: unknown) =>
  Array.isArray(v) && typeof v[0] === "string" && isAddress(v[0]) ? v[0] : "";
const chainId = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : "");
const errorCode = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e ? Number(e.code) : 0;
function legacy() {
  const eth = (window as Window & { ethereum?: Provider }).ethereum;
  return (
    eth?.providers?.find((p) => p.isMetaMask) ||
    (eth?.isMetaMask ? eth : undefined)
  );
}
export function WalletConnect() {
  const [provider, setProvider] = useState<Provider | undefined>(legacy),
    [address, setAddress] = useState(""),
    [chain, setChain] = useState(""),
    [busy, setBusy] = useState(false),
    [dialog, show] = useState(false),
    [message, setMessage] = useState("");
  const locked = useRef(false);
  useEffect(() => {
    const announce = (event: Event) => {
      const d = (event as CustomEvent).detail;
      if (
        ["io.metamask", "io.metamask.flask"].includes(d?.info?.rdns) &&
        typeof d.provider?.request === "function"
      )
        setProvider(d.provider);
    };
    const ready = () => setProvider((old) => old || legacy());
    window.addEventListener("eip6963:announceProvider", announce);
    window.addEventListener("ethereum#initialized", ready);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    ready();
    return () => {
      window.removeEventListener("eip6963:announceProvider", announce);
      window.removeEventListener("ethereum#initialized", ready);
    };
  }, []);
  useEffect(() => {
    if (!provider) return;
    let alive = true,
      accountsVersion = 0,
      chainVersion = 0;
    const accounts = (v: unknown) => {
      accountsVersion++;
      setAddress(firstAccount(v));
    };
    const network = (v: unknown) => {
      chainVersion++;
      setChain(chainId(v));
    };
    const disconnect = () => {
      accounts([]);
      network("");
    };
    provider.on?.("accountsChanged", accounts);
    provider.on?.("chainChanged", network);
    provider.on?.("disconnect", disconnect);
    provider
      .request({ method: "eth_accounts" })
      .then((v) => {
        if (alive && !accountsVersion) setAddress(firstAccount(v));
      })
      .catch(() => {});
    provider
      .request({ method: "eth_chainId" })
      .then((v) => {
        if (alive && !chainVersion) setChain(chainId(v));
      })
      .catch(() => {});
    return () => {
      alive = false;
      provider.removeListener?.("accountsChanged", accounts);
      provider.removeListener?.("chainChanged", network);
      provider.removeListener?.("disconnect", disconnect);
    };
  }, [provider]);
  async function connect() {
    if (locked.current) return;
    setMessage("");
    const p = provider || legacy();
    if (!p) {
      show(true);
      return;
    }
    if (!provider) setProvider(p);
    if (address && chain === elysium.chainId) {
      show(true);
      return;
    }
    locked.current = true;
    setBusy(true);
    try {
      const account = firstAccount(
        await p.request({
          method: address ? "eth_accounts" : "eth_requestAccounts",
        }),
      );
      setAddress(account);
      if (!account) throw new Error("No account selected");
      const readChain = async () =>
        chainId(await p.request({ method: "eth_chainId" }));
      let selected = await readChain();
      setChain(selected);
      if (selected !== elysium.chainId) {
        const switchChain = () =>
          p.request({
            method: "wallet_switchEthereumChain",
            params: [{ chainId: elysium.chainId }],
          });
        try {
          await switchChain();
        } catch (e) {
          if (errorCode(e) !== 4902) throw e;
          await p.request({
            method: "wallet_addEthereumChain",
            params: [elysium],
          });
          if ((await readChain()) !== elysium.chainId) await switchChain();
        }
        selected = await readChain();
        setChain(selected);
        if (selected !== elysium.chainId) throw new Error("Wrong network");
      }
      show(false);
    } catch (e) {
      const code = errorCode(e);
      setMessage(
        code === 4001
          ? "You declined the MetaMask request. You can try again."
          : code === -32002
            ? "A request is already open in MetaMask. Review it there."
            : "MetaMask could not finish the connection. Open the wallet, check the selected account and try again.",
      );
      show(true);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  const onElysium = chain === elysium.chainId;
  return (
    <>
      <button
        className="connectWallet"
        onClick={connect}
        disabled={busy}
        aria-label={
          address && onElysium ? "Wallet details for " + address : undefined
        }
      >
        <Wallet size={15} />
        {busy
          ? "Connecting…"
          : address
            ? onElysium
              ? short(address)
              : "Switch to Elysium"
            : "Connect wallet"}
        {address && onElysium && <i aria-label="Elysium" />}
      </button>
      {dialog && (
        <Modal
          title={
            message
              ? "Wallet connection"
              : provider && address
                ? "Connected wallet"
                : "Connect MetaMask"
          }
          close={() => show(false)}
        >
          <div className="walletDetail">
            {message ? (
              <p role="alert">{message}</p>
            ) : !provider ? (
              <>
                <p>
                  Open Aliquot in a browser with MetaMask installed, or use the
                  browser inside MetaMask Mobile.
                </p>
                <a
                  className="solidBtn"
                  href="https://metamask.io/download/"
                  target="_blank"
                  rel="noreferrer"
                >
                  Get MetaMask
                </a>
              </>
            ) : address ? (
              <>
                <small>MetaMask account</small>
                <code>{address}</code>
                <p>
                  {onElysium
                    ? "Elysium · Chain 99901"
                    : "Select Elysium in MetaMask."}
                </p>
                <p>
                  Balances, payments and receipts in this workspace use the
                  studio example.
                </p>
              </>
            ) : (
              <p>Select Connect wallet to choose an account in MetaMask.</p>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
