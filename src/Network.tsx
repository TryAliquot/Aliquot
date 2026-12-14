import { useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { Status } from "./ui";
type Guard = {
  address: string;
  guardOk: boolean;
  depthOk: boolean;
  reason: string;
};
type Health = {
  conversionsOff: boolean;
  bridgeHealthOk: boolean;
  indexerBlock: string;
  headBlock: string;
  assets: Guard[];
};
function isHealth(value: unknown): value is Health {
  if (!value || typeof value !== "object") return false;
  const h = value as Partial<Health>;
  return (
    typeof h.conversionsOff === "boolean" &&
    typeof h.bridgeHealthOk === "boolean" &&
    typeof h.indexerBlock === "string" &&
    typeof h.headBlock === "string" &&
    Array.isArray(h.assets) &&
    h.assets.every(
      (a) =>
        a &&
        typeof a.address === "string" &&
        typeof a.reason === "string" &&
        typeof a.depthOk === "boolean" &&
        typeof a.guardOk === "boolean",
    )
  );
}
export async function readHealth(
  base: string,
  signal: AbortSignal,
): Promise<Health> {
  const url = new URL(base.replace(/\/$/, "") + "/health", location.origin);
  if (!["http:", "https:"].includes(url.protocol))
    throw Error("Unsupported API URL.");
  const res = await fetch(url, {
    signal,
    headers: { Accept: "application/json" },
    credentials: "omit",
    cache: "no-store",
  });
  if (!res.ok) throw Error("The backend returned HTTP " + res.status + ".");
  const body = await res.json(),
    data = body?.result?.data;
  if (!isHealth(data))
    throw Error(
      "The response does not match the health schema in backend section 5.",
    );
  return data;
}
export function Network() {
  const base = import.meta.env.VITE_TRPC_URL?.trim(),
    [health, setHealth] = useState<Health | null>(null),
    [message, setMessage] = useState(""),
    [revision, setRevision] = useState(0),
    [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!base) return;
    const ctrl = new AbortController();
    let active = true;
    const timer = setTimeout(() => ctrl.abort(), 10000);
    setLoading(true);
    setHealth(null);
    setMessage("");
    readHealth(base, ctrl.signal)
      .then((h) => {
        if (active) setHealth(h);
      })
      .catch((e: Error) => {
        if (active)
          setMessage(
            e.name === "AbortError" ? "The health check timed out." : e.message,
          );
      })
      .finally(() => {
        clearTimeout(timer);
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [base, revision]);
  return (
    <section className="formSurface panel">
      <Activity size={24} />
      <h2>Network health</h2>
      {!base ? (
        <>
          <p>
            The quote service is awaiting connection. Your workspace uses
            example data until a backend is available.
          </p>
          <div className="legLine">
            <span>Settlement network</span>
            <b>Elysium · 99901</b>
          </div>
          <div className="legLine">
            <span>RPC and indexer</span>
            <Status>Unconnected</Status>
          </div>
          <p>
            <a className="smallBtn" href="/guide#integration">
              View integration notes
            </a>
          </p>
        </>
      ) : (
        <>
          <p>
            Read-only telemetry from the configured backend. The payment
            workspace remains a simulation.
          </p>
          <p role="status">{loading ? "Reading backend health…" : message}</p>
          {health && (
            <>
              <dl>
                <dt>Conversion switch</dt>
                <dd>
                  {health.conversionsOff
                    ? "Conversions off"
                    : "Conversions enabled"}
                </dd>
                <dt>Bridge health</dt>
                <dd>
                  {health.bridgeHealthOk ? "Healthy" : "Requires attention"}
                </dd>
                <dt>Indexed / head block</dt>
                <dd>
                  {health.indexerBlock} / {health.headBlock}
                </dd>
              </dl>
              {health.assets.map((a) => (
                <div key={a.address} className="legLine">
                  <code className="address">{a.address}</code>
                  <span>
                    {a.guardOk && a.depthOk
                      ? "Passing checks"
                      : a.reason || "Guard or depth check failed"}
                  </span>
                </div>
              ))}
            </>
          )}
          <button
            className="smallBtn"
            disabled={loading}
            onClick={() => setRevision((v) => v + 1)}
          >
            <RefreshCw size={14} />
            Refresh health
          </button>
        </>
      )}
    </section>
  );
}
