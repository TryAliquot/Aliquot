import { useId, useMemo, useRef, useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Columns3,
  ArrowUpRight,
  Search,
  ReceiptText,
} from "lucide-react";
import { Receipt, dateLabel, money, outcomes, short } from "./model";
import { TokenLabel } from "./TokenLogo";
import { Status, Modal } from "./ui";

export function ActivityChart({
  receipts,
  days,
  setDays,
}: {
  receipts: Receipt[];
  days: number;
  setDays: (d: number) => void;
}) {
  const id = useId().replace(/:/g, ""),
    [point, setPoint] = useState<number | null>(null);
  const data = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Array.from({ length: days }, (_, i) => {
      const d = new Date(today);
      d.setDate(d.getDate() - days + i + 1);
      const end = new Date(d);
      end.setDate(end.getDate() + 1);
      const rows = receipts.filter(
        (r) => r.date >= +d && r.date < +end && r.outcome !== "Reverted",
      );
      return {
        day: +d,
        total: rows.reduce((n, r) => n + r.cents, 0),
        direct: rows.reduce(
          (n, r) =>
            n +
            r.legs
              .filter(
                (l) => l.requested === r.token && l.outcome === "As requested",
              )
              .reduce((v, l) => v + l.cents, 0),
          0,
        ),
      };
    });
  }, [days, receipts]);
  const ceiling = Math.max(...data.map((x) => x.total), 100) * 1.12;
  const xy = (i: number, k: "total" | "direct") => [
    (i * 900) / (days - 1),
    164 - (data[i][k] / ceiling) * 150,
  ];
  function curve(key: "total" | "direct") {
    let d = "M " + xy(0, key).join(" ");
    for (let i = 1; i < days; i++) {
      let [x, y] = xy(i, key),
        [px, py] = xy(i - 1, key);
      let mid = (px + x) / 2;
      d += " C " + [mid, py, mid, y, x, y].join(" ");
    }
    return d;
  }
  const active = point === null ? null : data[Math.min(point, days - 1)];
  return (
    <section className="chart panel">
      <div className="chartHead">
        <div>
          <h3>Settlement volume</h3>
          <p>Sample receipts by day · USD equivalent</p>
        </div>
        <div className="segmented">
          {[90, 30, 7].map((d) => (
            <button
              key={d}
              aria-pressed={d === days}
              onClick={() => {
                setDays(d);
                setPoint(null);
              }}
            >
              {d} days
            </button>
          ))}
        </div>
      </div>
      <div
        className="plot"
        tabIndex={0}
        role="slider"
        aria-label="Daily settlement volume, use arrow keys"
        aria-valuemin={1}
        aria-valuemax={days}
        aria-valuenow={(point ?? 0) + 1}
        aria-valuetext={
          active
            ? dateLabel(active.day) + " " + money(active.total)
            : "Explore chart"
        }
        onFocus={() => setPoint(0)}
        onBlur={() => setPoint(null)}
        onKeyDown={(e) => {
          if (["ArrowRight", "ArrowLeft"].includes(e.key)) {
            e.preventDefault();
            setPoint(
              Math.min(
                days - 1,
                Math.max(0, (point ?? 0) + (e.key === "ArrowRight" ? 1 : -1)),
              ),
            );
          }
        }}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setPoint(
            Math.max(
              0,
              Math.min(
                days - 1,
                Math.round(((e.clientX - r.left) / r.width) * (days - 1)),
              ),
            ),
          );
        }}
        onPointerLeave={() => setPoint(null)}
      >
        <svg
          viewBox="0 0 900 170"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={id + "a"} x2="0" y2="1">
              <stop stopColor="#777471" stopOpacity=".72" />
              <stop offset="1" stopColor="#c7c4c0" stopOpacity=".28" />
            </linearGradient>
            <linearGradient id={id + "b"} x2="0" y2="1">
              <stop stopColor="#88827e" stopOpacity=".65" />
              <stop offset="1" stopColor="#f7f6f4" stopOpacity=".4" />
            </linearGradient>
          </defs>
          {[25, 71, 117, 164].map((y) => (
            <path
              key={y}
              d={"M0 " + y + "H900"}
              stroke="#e9e8e5"
              strokeDasharray="3 5"
            />
          ))}
          {(["total", "direct"] as const).map((k, j) => (
            <g key={k}>
              <path
                d={curve(k) + " L900 164 H0 Z"}
                fill={"url(#" + id + (j ? "b" : "a") + ")"}
              />
              <path
                d={curve(k)}
                stroke={j ? "#6f6d68" : "#403e3b"}
                strokeWidth="1.4"
                fill="none"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
          {point !== null && (
            <path
              d={"M" + xy(point, "total")[0] + " 5 V164"}
              stroke="#5a5753"
              strokeDasharray="3 3"
            />
          )}
        </svg>
        {active && (
          <div
            className={"plotTip " + ((point ?? 0) > days / 2 ? "flip" : "")}
            style={{ left: ((point ?? 0) * 100) / (days - 1) + "%" }}
          >
            <b>{dateLabel(active.day)}</b>
            <span>Total {money(active.total)}</span>
            <span>Direct {money(active.direct)}</span>
          </div>
        )}
      </div>
      <div className="axis">
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i}>
            {dateLabel(data[Math.round((i * (days - 1)) / 5)].day)}
          </span>
        ))}
      </div>
      <div className="legend">
        <i />
        Total settled <i />
        Same-asset portion
      </div>
    </section>
  );
}
export function ReceiptDetail({
  receipt: r,
  close,
}: {
  receipt: Receipt;
  close: () => void;
}) {
  return (
    <Modal title="Receipt details" close={close}>
      <div className="receiptHero">
        <ReceiptText />
        <small>SIMULATED RECEIPT</small>
        <strong>{money(r.cents)}</strong>
        {r.outcome === "Reverted" && <small>Attempted · $0.00 delivered</small>}
        <Status>{r.outcome}</Status>
      </div>
      <dl>
        <dt>Receipt</dt>
        <dd>{r.id}</dd>
        <dt>Created</dt>
        <dd>{new Date(r.date).toLocaleString()}</dd>
        <dt>Recipient</dt>
        <dd>{r.tag}</dd>
        <dt>Pinned wallet</dt>
        <dd className="address">{r.destination}</dd>
        <dt>Input asset</dt>
        <dd>
          <TokenLabel token={r.token} />
        </dd>
      </dl>
      <h3>Delivery by leg</h3>
      {r.legs.map((l) => (
        <div className="legLine" key={l.requested}>
          <div>
            <b>
              <TokenLabel token={l.requested} />
            </b>
            <small>
              {l.outcome === "USDC fallback"
                ? "Arrived as USDC · example price guard"
                : l.outcome === "Input passed through"
                  ? "Arrived as " + r.token + " · fallback unavailable"
                  : l.outcome}
            </small>
          </div>
          <b>
            {money(l.cents)}
            {l.nativeHype !== undefined && (
              <small>{l.nativeHype ? "Native HYPE" : "Wrapped HYPE"}</small>
            )}
          </b>
        </div>
      ))}
      <p className="muted">
        Values are illustrative USD equivalents. This receipt exists only in
        this browser.
      </p>
      {location.pathname !== "/dashboard" || location.hash !== "#receipts" ? (
        <a className="smallBtn" href="/dashboard#receipts" onClick={close}>
          View receipt history
        </a>
      ) : null}
    </Modal>
  );
}
export function ReceiptTable({
  rows,
  open,
}: {
  rows: Receipt[];
  open: (r: Receipt) => void;
}) {
  const [filter, setFilter] = useState("All receipts"),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(0),
    [size, setSize] = useState(5),
    [columns, setColumns] = useState(false),
    [showAsset, setAsset] = useState(true),
    [showDate, setDate] = useState(true);
  const columnBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!columns) return;
    const outside = (event: PointerEvent) => {
      if (!columnBox.current?.contains(event.target as Node)) setColumns(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setColumns(false);
      columnBox.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [columns]);
  const filtered = rows.filter(
    (r) =>
      (filter === "All receipts" ||
        (filter === "Fallbacks"
          ? outcomes.slice(1, 3).includes(r.outcome)
          : r.outcome === "Reverted")) &&
      [r.id, r.tag, r.token, r.destination]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / size)),
    current = Math.min(page, pages - 1);
  return (
    <section className="receiptTable">
      <div className="tableTools">
        <div className="segmented">
          {["All receipts", "Fallbacks", "Reverted"].map((f) => (
            <button
              key={f}
              aria-pressed={f === filter}
              onClick={() => {
                setFilter(f);
                setPage(0);
              }}
            >
              {f}
            </button>
          ))}
        </div>
        <div
          className="columnBox"
          ref={columnBox}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setColumns(false);
          }}
        >
          <button
            className="smallBtn"
            aria-expanded={columns}
            onClick={() => setColumns(!columns)}
          >
            <Columns3 size={14} /> Columns
          </button>
          {columns && (
            <div className="columnMenu">
              <label>
                <input
                  type="checkbox"
                  checked={showDate}
                  onChange={(e) => setDate(e.target.checked)}
                />
                Date
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={showAsset}
                  onChange={(e) => setAsset(e.target.checked)}
                />
                Input asset
              </label>
            </div>
          )}
        </div>
      </div>
      <label className="search">
        <Search size={15} />
        <input
          aria-label="Search receipts"
          placeholder="Search tag, asset or receipt…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
        />
      </label>
      <div className="tableScroll">
        <table>
          <thead>
            <tr>
              <th>Receipt</th>
              <th>Recipient</th>
              {showDate && <th>Date</th>}
              {showAsset && <th>Input</th>}
              <th>Outcome</th>
              <th>Amount</th>
              <th aria-label="View details"></th>
            </tr>
          </thead>
          <tbody>
            {filtered.slice(current * size, (current + 1) * size).map((r) => (
              <tr key={r.id}>
                <td>
                  <button className="textBtn" onClick={() => open(r)}>
                    {r.id}
                  </button>
                </td>
                <td>{r.tag.length > 20 ? short(r.tag) : r.tag}</td>
                {showDate && <td>{dateLabel(r.date)}</td>}
                {showAsset && (
                  <td>
                    <TokenLabel token={r.token} />
                  </td>
                )}
                <td>
                  <Status>{r.outcome}</Status>
                </td>
                <td>{money(r.cents)}</td>
                <td>
                  <button
                    className="iconbtn"
                    aria-label={"Open " + r.id}
                    onClick={() => open(r)}
                  >
                    <ArrowUpRight size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!filtered.length && (
          <p className="empty">
            {query || filter !== "All receipts" ? (
              <>
                No matching receipts.{" "}
                <button
                  className="textBtn"
                  onClick={() => {
                    setQuery("");
                    setFilter("All receipts");
                    setPage(0);
                  }}
                >
                  Clear filters
                </button>
              </>
            ) : (
              "No receipts in this period."
            )}
          </p>
        )}
      </div>
      <div className="pagination">
        <span>{filtered.length} receipts</span>
        <label>
          Rows{" "}
          <select
            value={size}
            onChange={(e) => {
              setSize(+e.target.value);
              setPage(0);
            }}
          >
            {[5, 10, 20].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <span>
          {current + 1} / {pages}
        </span>
        <button
          className="iconbtn"
          aria-label="Previous page"
          disabled={!current}
          onClick={() => setPage(current - 1)}
        >
          <ChevronLeft size={15} />
        </button>
        <button
          className="iconbtn"
          aria-label="Next page"
          disabled={current >= pages - 1}
          onClick={() => setPage(current + 1)}
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </section>
  );
}
