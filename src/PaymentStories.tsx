import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  CircleDollarSign,
  Coins,
  Fingerprint,
  Layers3,
  Pause,
  Play,
  Route,
  ShieldCheck,
  SlidersHorizontal,
  Wallet,
  Waves,
  X,
} from "lucide-react";
import { Label } from "./ui";
import { baseMix, distribute, money } from "./model";
import "./payment-stories.css";

const nodes = [
  { Icon: Waves, label: "SOL · 50%", tone: "#387768" },
  { Icon: CircleDollarSign, label: "USDC · 30%", tone: "#3877a7" },
  { Icon: Layers3, label: "USDT · 20%", tone: "#69629a" },
  { Icon: SlidersHorizontal, label: "Mix totals 100%", tone: "#9b7452" },
  { Icon: Wallet, label: "Wallet signs the mix", tone: "#4d618b" },
  { Icon: AtSign, label: "Pay link · aliquot/studio", tone: "#86596c" },
  { Icon: Fingerprint, label: "Browser-checked wallet", tone: "#536d78" },
  { Icon: ShieldCheck, label: "Per-swap minimums", tone: "#70734f" },
];
const inputCents = 100000;

function useOnScreen() {
  const ref = useRef<HTMLElement>(null);
  const [visible, set] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let intersecting = false;
    const update = () => set(intersecting && !document.hidden);
    const io = new IntersectionObserver(([entry]) => {
      intersecting = entry.isIntersecting;
      update();
    });
    io.observe(el);
    document.addEventListener("visibilitychange", update);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return { ref, visible };
}
function MixOrbit() {
  const [focus, setFocus] = useState<number | null>(null);
  return (
    <div
      className="mixOrbit"
      aria-label="Inspect the example wallet mix"
      onPointerLeave={() => setFocus(null)}
    >
      <div className="dottedOrbit" />
      <div className="orbitTrack">
        {nodes.map(({ Icon, label, tone }, i) => (
          <div
            className="orbitArm"
            key={label}
            style={
              { "--angle": i * 45 + "deg", "--tone": tone } as CSSProperties
            }
          >
            <div className="orbitUpright">
              <button
                type="button"
                aria-label={label}
                onPointerEnter={() => setFocus(i)}
                onFocus={() => setFocus(i)}
                onBlur={() => setFocus(null)}
                onClick={() => setFocus(i)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setFocus(null);
                }}
              >
                <Icon size={20} strokeWidth={2.1} />
              </button>
            </div>
          </div>
        ))}
      </div>
      <span className="orbitHub">
        <img src="/assets/aliquot-triform.svg" alt="Aliquot" />
      </span>
      {focus !== null && (
        <span className="orbitHint">{nodes[focus].label}</span>
      )}
    </div>
  );
}
export function How() {
  const { ref, visible } = useOnScreen();
  const [selected, select] = useState(false),
    [fallback, settle] = useState(false),
    [pass, replay] = useState(0);
  const deliveries = distribute(inputCents, baseMix, fallback ? "Reverted" : "As requested");
  function run(next: boolean) {
    select(next);
    settle(next);
    replay((p) => p + 1);
  }
  return (
    <section
      className="frame section processSection"
      id="how-it-works"
      ref={ref}
      data-playing={visible}
    >
      <Label>How it works</Label>
      <h2>
        A client pays one name.{" "}
        <em>The studio sets the mix and sees where each share lands.</em>
      </h2>
      <div className="processGrid">
        <article>
          <div className="processStage">
            <MixOrbit />
          </div>
          <div className="processCaption">
            <h3>Set the studio’s mix</h3>
            <p>
              The example studio signs a mix of 50% SOL, 30% USDC and 20% USDT.
              Its pay link points payers to that wallet.
            </p>
          </div>
        </article>
        <article>
          <div className="processStage">
            <div className="paymentComposer">
              <div className="typedLine" key={pass}>
                <span>Pay 1,000 USDC to @studio</span>
              </div>
              <div className="pinLine">
                <Fingerprint size={12} /> Signed wallet{" "}
                <code>5tud…a11c</code>
              </div>
              <div className="composerTools">
                <label>
                  <Route size={15} />
                  <select
                    aria-label="Example settlement route"
                    value={selected ? "reverted" : "normal"}
                    onChange={(e) => run(e.target.value === "reverted")}
                  >
                    <option value="normal">Requested mix</option>
                    <option value="reverted">Price moves</option>
                  </select>
                  <ChevronDown size={12} />
                </label>
                <button
                  type="button"
                  aria-label="Replay example settlement"
                  title="Replay example settlement"
                  onClick={() => run(selected)}
                >
                  <ArrowUp size={16} />
                </button>
              </div>
            </div>
          </div>
          <div className="processCaption">
            <h3>Review the payment</h3>
            <p>
              The client’s browser checks the signed wallet and simulates each
              share. Try “Price moves” to see an all-or-nothing revert.
            </p>
          </div>
        </article>
        <article>
          <div className="processStage">
            <div className="legReceipt" key={pass}>
              <div className="legReceiptHead">
                <span>Example receipt</span>
                <strong>$1,000.00</strong>
              </div>
              <div className="legReceiptRows">
                {deliveries.map((leg, i) => {
                  const { Icon } = nodes[i];
                  return (
                    <div
                      key={leg.requested}
                      className="arrivalRow"
                      style={{ "--row": i } as CSSProperties}
                    >
                      <Icon size={14} />
                      <span>{leg.requested}</span>
                      <b>{money(leg.cents).replace(".00", "")}</b>
                      {leg.outcome === "Reverted" ? <X size={12} /> : <Check size={12} />}
                    </div>
                  );
                })}
              </div>
              <div className="deliveryNote" role="status">
                {fallback
                  ? "SOL swap missed its minimum · nothing moved, client keeps 1,000 USDC"
                  : "$300 direct · $700 swapped · one transaction"}
              </div>
            </div>
          </div>
          <div className="processCaption">
            <h3>Check each delivery</h3>
            <p>
              The receipt is read from the confirmed transaction. If any swap
              would miss its minimum, the whole payment reverts instead.
            </p>
          </div>
        </article>
      </div>
    </section>
  );
}

const lanes = [
  { asset: "SOL", share: 50, amount: "$500", route: "Swap · native SOL", end: 250 },
  { asset: "USDC", share: 30, amount: "$300", route: "Direct transfer", end: 650 },
  { asset: "USDT", share: 20, amount: "$200", route: "Swap via Jupiter", end: 900 },
];
export function PaymentSplit() {
  const { ref, visible } = useOnScreen();
  const [paused, setPaused] = useState(false);
  return (
    <figure
      className="splitFilm"
      ref={ref}
      data-playing={visible && !paused}
      aria-label="Illustrative allocation of a 1,000 USDC payment"
    >
      <figcaption>
        <span>Illustrative settlement</span>
        <div>
          <span className="feeSwitch">
            <i />
            Aliquot fee off
          </span>
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-label={
              paused
                ? "Play settlement animation"
                : "Pause settlement animation"
            }
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
          </button>
        </div>
      </figcaption>
      <div className="splitCanvas">
        <div className="splitSource">
          <span className="sourceIcon">
            <CircleDollarSign size={21} />
          </span>
          <div>
            <small>Incoming payment</small>
            <b>
              1,000 <span>USDC</span>
            </b>
          </div>
        </div>
        <svg
          className="splitRoutes"
          viewBox="0 0 1000 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path className="splitTrunk" d="M500 0 V43" />
          <path className="splitBus" d="M250 43 H900" />
          {lanes.map(({ asset, end, share }, i) => (
            <g key={asset} style={{ "--lane": i } as CSSProperties}>
              <path
                className="splitDrop"
                strokeWidth={share / 10}
                d={"M" + end + " 43 V100"}
              />
              <path
                className="splitSignal"
                pathLength="100"
                d={"M500 0 V43 H" + end + " V100"}
              />
              <svg x={end} y="43" overflow="visible" width="1" height="1">
                <circle r="2.4" className="splitPort" />
              </svg>
            </g>
          ))}
        </svg>
        <div className="splitRail">
          {lanes.map((leg, i) => (
            <div
              className={"splitCell splitCell" + i}
              key={leg.asset}
              style={{ "--lane": i } as CSSProperties}
            >
              <div className="splitFill" />
              <div className="cellRibs" />
            </div>
          ))}
        </div>
        <div className="splitKey">
          {lanes.map(({ asset, share, amount, route }, i) => (
            <div key={asset} style={{ "--lane": i } as CSSProperties}>
              <div className="splitName">
                <span>{asset}</span>
                <small>{share}%</small>
              </div>
              <strong>{amount}</strong>
              <span className="splitRouteName">{route}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="splitFoot">
        <span>
          <Coins size={13} /> Values shown in USD
        </span>
        <span>
          Aliquot fee <b>$0.00</b>
        </span>
      </div>
    </figure>
  );
}
