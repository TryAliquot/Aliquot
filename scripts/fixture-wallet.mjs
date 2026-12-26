// A Wallet Standard wallet for browser tests, injected with context.addInitScript(fixtureWallet[, watchAddress]).
// Throwaway ed25519 keys from WebCrypto (kept in sessionStorage so reloads reconnect to the same account). It signs
// messages for real and always declines transactions, counting each request in window.fixture.sendAttempts.
// With a watch address it presents that public address and holds no key for it, so it cannot sign at all.
export /** Runs in the page before any app code: a minimal Wallet Standard wallet. */
function fixtureWallet(watch) {
  if (!location.protocol.startsWith("http")) return; // about:blank and friends have no storage
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const b58 = (bytes) => {
    let n = 0n;
    for (const b of bytes) n = (n << 8n) | BigInt(b);
    let s = "";
    while (n > 0n) {
      s = ALPHABET[Number(n % 58n)] + s;
      n /= 58n;
    }
    for (const b of bytes) {
      if (b !== 0) break;
      s = "1" + s;
    }
    return s;
  };
  const listeners = new Set();
  const emit = () => listeners.forEach((fn) => fn({ accounts: wallet.accounts }));
  const keys = [];
  let active = 0;
  let connected = false;
  window.fixture = { signMessages: 0, sendAttempts: 0, rejectNext: false };
  const ready = (async () => {
    // keys survive reloads (like a real wallet), so a reload tests reconnecting to the same account
    const stored = JSON.parse(sessionStorage.getItem("fixture.keys") || "null");
    const jwks = [];
    for (let i = 0; i < 2; i++) {
      let privateKey, publicKey;
      if (stored) {
        privateKey = await crypto.subtle.importKey("jwk", stored[i].priv, { name: "Ed25519" }, true, ["sign"]);
        publicKey = await crypto.subtle.importKey("jwk", stored[i].pub, { name: "Ed25519" }, true, ["verify"]);
      } else {
        ({ privateKey, publicKey } = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]));
      }
      jwks.push({ priv: await crypto.subtle.exportKey("jwk", privateKey), pub: await crypto.subtle.exportKey("jwk", publicKey) });
      const pub = new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
      keys.push({ kp: { privateKey, publicKey }, pub, address: b58(pub) });
    }
    sessionStorage.setItem("fixture.keys", JSON.stringify(jwks));
    active = Number(sessionStorage.getItem("fixture.active") || 0);
    if (watch) {
      // watch-only: presents someone else's public address so quotes and simulations use a real balance;
      // it holds no key for it, so it cannot sign
      let n = 0n;
      for (const c of watch) n = n * 58n + BigInt(ALPHABET.indexOf(c));
      const pub = new Uint8Array(32);
      for (let i = 31; i >= 0; i--, n >>= 8n) pub[i] = Number(n & 0xffn);
      keys[0] = { kp: null, pub, address: watch };
      active = 0;
    }
    window.fixture.addresses = keys.map((k) => k.address);
  })();
  const account = () => ({
    address: keys[active].address,
    publicKey: keys[active].pub,
    chains: ["solana:mainnet"],
    features: ["solana:signMessage", "solana:signAndSendTransaction"],
  });
  const wallet = {
    version: "1.0.0",
    name: "Fixture Wallet",
    icon:
      "data:image/svg+xml;base64," +
      btoa('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" rx="8" fill="#14110f"/></svg>'),
    chains: ["solana:mainnet"],
    get accounts() {
      return connected && keys.length ? [account()] : [];
    },
    features: {
      "standard:connect": {
        version: "1.0.0",
        async connect(input) {
          await ready;
          if (input?.silent) {
            if (sessionStorage.getItem("fixture.authorized")) connected = true;
          } else {
            if (window.fixture.rejectNext) {
              window.fixture.rejectNext = false;
              throw Object.assign(new Error("User rejected the request."), { code: 4001 });
            }
            connected = true;
            sessionStorage.setItem("fixture.authorized", "1");
          }
          emit();
          return { accounts: wallet.accounts };
        },
      },
      "standard:disconnect": {
        version: "1.0.0",
        async disconnect() {
          connected = false;
          sessionStorage.removeItem("fixture.authorized");
          emit();
        },
      },
      "standard:events": {
        version: "1.0.0",
        on(event, fn) {
          if (event !== "change") return () => {};
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      },
      "solana:signMessage": {
        version: "1.0.0",
        async signMessage(...inputs) {
          return Promise.all(
            inputs.map(async ({ message }) => {
              window.fixture.signMessages++;
              const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", keys[active].kp.privateKey, message));
              return { signedMessage: message, signature };
            }),
          );
        },
      },
      "solana:signAndSendTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: [0],
        async signAndSendTransaction() {
          window.fixture.sendAttempts++;
          throw Object.assign(new Error("User rejected the request."), { code: 4001 });
        },
      },
    },
  };
  window.fixture.switchAccount = () => {
    active = (active + 1) % keys.length;
    sessionStorage.setItem("fixture.active", String(active));
    emit();
  };
  const callback = ({ register }) => register(wallet);
  window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: callback }));
  window.addEventListener("wallet-standard:app-ready", ({ detail }) => callback(detail));
}
