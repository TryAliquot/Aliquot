import { useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { API_URL, RPC_URL } from "./solana";
import { Status } from "./ui";

type Health = { status: string; version: string; commit: string; cluster: string; slot: number | null; database: boolean; programs: string };

function isHealth(v: unknown): v is Health {
  const h = v as Partial<Health> | null;
  return !!h && typeof h.status === "string" && typeof h.version === "string" && typeof h.cluster === "string" && typeof h.database === "boolean";
}

export async function readHealth(signal: AbortSignal): Promise<Health> {
  const res = await fetch(`${API_URL}/health`, { signal, headers: { Accept: "application/json" }, credentials: "omit", cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!isHealth(body)) throw Error(`The API returned HTTP ${res.status} without a health report.`);
  return body;
}

async function rpcSlot(signal: AbortSignal): Promise<number> {
  const res = await fetch(RPC_URL, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSlot", params: [{ commitment: "confirmed" }] }),
  });
  return (await res.json()).result as number;
}

export function Network() {
  const [health, setHealth] = useState<Health | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    setLoading(true);
    setMessage("");
    Promise.allSettled([readHealth(ctrl.signal), rpcSlot(ctrl.signal)])
      .then(([h, s]) => {
        setHealth(h.status === "fulfilled" ? h.value : null);
        setSlot(s.status === "fulfilled" ? s.value : null);
        if (h.status === "rejected") setMessage(h.reason?.name === "AbortError" ? "The API health check timed out." : "Can’t reach the Aliquot API.");
      })
      .finally(() => {
        clearTimeout(timer);
        setLoading(false);
      });
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [revision]);
  return (
    <section className="formSurface panel">
      <Activity size={24} />
      <h2>Network health</h2>
      <p>Aliquot runs without a program of its own. Payments use Solana’s System, Token, Memo and Compute Budget programs and Jupiter’s swap program.</p>
      <p role="status">{loading ? "Checking…" : message}</p>
      <div className="legLine">
        <span>Network</span>
        <b>Solana {health?.cluster ?? "mainnet-beta"}</b>
      </div>
      <div className="legLine">
        <span>Aliquot API</span>
        <Status>{health ? (health.status === "ok" ? `OK · v${health.version}` : "Degraded") : "Unreachable"}</Status>
      </div>
      <div className="legLine">
        <span>API slot / your RPC slot</span>
        <b>
          {health?.slot ?? "—"} / {slot ?? "—"}
        </b>
      </div>
      <div className="legLine">
        <span>Receipts database</span>
        <Status>{health ? (health.database ? "Connected" : "Not configured") : "—"}</Status>
      </div>
      <div className="legLine">
        <span>Programs deployed by Aliquot</span>
        <b>None</b>
      </div>
      {health && (
        <p className="muted small">
          Build {health.commit.slice(0, 7)} · {health.programs === "none" ? "no custom program" : health.programs}
        </p>
      )}
      <button className="smallBtn" disabled={loading} onClick={() => setRevision((v) => v + 1)}>
        <RefreshCw size={14} />
        Refresh
      </button>
    </section>
  );
}
