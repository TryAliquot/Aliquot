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
} from "lucide-react";
import { Label } from "./ui";
import { baseMix, distribute, money } from "./model";
import "./payment-stories.css";

const nodes = [
  { Icon: CircleDollarSign, label: "USDC · 50%", tone: "#3877a7" },
  { Icon: Waves, label: "HYPE · 30%", tone: "#387768" },
  { Icon: Layers3, label: "kHYPE · 20%", tone: "#69629a" },
  { Icon: SlidersHorizontal, label: "Mix totals 100%", tone: "#9b7452" },
  { Icon: Wallet, label: "Wallet sets the mix", tone: "#4d618b" },
  { Icon: AtSign, label: "Bound tag · studio.ely", tone: "#86596c" },
  { Icon: Fingerprint, label: "Pinned destination", tone: "#536d78" },
  { Icon: ShieldCheck, label: "Per-leg price limits", tone: "#70734f" },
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
  const deliveries = distribute(
    inputCents,
    baseMix,
    "USDC",
    fallback ? "USDC fallback" : "As requested",
    "kHYPE",
  );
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
        A client pays one tag.{" "}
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
              The example wallet asks for 50% USDC, 30% HYPE and 20% kHYPE. The
              tag points payers to that wallet.
            </p>
          </div>
        </article>
        <article>
          <div className="processStage">
            <div className="paymentComposer">
              <div className="typedLine" key={pass}>
                <span>Pay 1,000 USDC to studio.ely</span>
              </div>
              <div className="pinLine">
                <Fingerprint size={12} /> Pinned wallet{" "}
                <code>0x0000…a11ce</code>
              </div>
              <div className="composerTools">
                <label>
                  <Route size={15} />
                  <select
                    aria-label="Example settlement route"
                    value={selected ? "fallback" : "normal"}
                    onChange={(e) => run(e.target.value === "fallback")}
                  >
                    <option value="normal">Requested mix</option>
                    <option value="fallback">USDC fallback</option>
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
              The client checks the pinned wallet and expected amounts. Try the
              USDC fallback to see what changes on the receipt.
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
                      <span>
                        {leg.outcome === "USDC fallback"
                          ? "kHYPE → USDC"
                          : leg.requested}
                      </span>
                      <b>{money(leg.cents).replace(".00", "")}</b>
                      <Check size={12} />
                    </div>
                  );
                })}
              </div>
              <div className="deliveryNote" role="status">
                {fallback
                  ? "kHYPE missed its limit · $200 delivered as USDC"
                  : "$500 direct · $500 allocated to swaps"}
              </div>
            </div>
          </div>
          <div className="processCaption">
            <h3>Check each delivery</h3>
            <p>
              The receipt shows the dollar value of each share. If the kHYPE
              swap misses its price limit, that share can arrive in USDC.
            </p>
          </div>
        </article>
      </div>
    </section>
  );
}

const lanes = [
  {
    asset: "USDC",
    share: 50,
    amount: "$500",
    route: "Direct transfer",
    end: 250,
  },
  { asset: "HYPE", share: 30, amount: "$300", route: "Conversion", end: 650 },
  {
    asset: "kHYPE",
    share: 20,
    amount: "$200",
    route: "Conditional conversion",
    end: 900,
  },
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
            Fee switch off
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
          Aliquot conversion fee <b>$0.00</b>
        </span>
      </div>
    </figure>
  );
}
