import { useState } from "react";
import { ArrowUpRight, Pause, Play } from "lucide-react";
import "./capabilities.css";

function GuardDemo() {
  const [outside, setOutside] = useState(false);
  const [paused, pause] = useState(false);
  return (
    <>
      <div className="flowBoard" data-outside={outside} data-paused={paused}>
        <svg
          className="flowLines"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {[
            "M 10 50 H 36",
            "M 36 50 H 49 Q 51 50 51 47 V 29 Q 51 26 53 26 H 63",
            "M 36 50 H 49 Q 51 50 51 53 V 71 Q 51 74 53 74 H 63",
            "M 63 26 H 77 Q 79 26 79 29 V 47 Q 79 50 81 50 H 90",
            "M 63 74 H 77 Q 79 74 79 71 V 53 Q 79 50 81 50 H 90",
          ].map((d, i) => (
            <g
              key={d}
              className={i === 0 ? "common" : i % 2 ? "normal" : "fallback"}
            >
              <path d={d} />
              <path className="signal" d={d} pathLength="100" />
            </g>
          ))}
        </svg>
        <div className="flowNode source">
          <small>Input share</small>
          <b>$500 USDC</b>
        </div>
        <div className="flowNode gate">
          <small>Swap minimum</small>
          <b>Check quote</b>
        </div>
        <button
          type="button"
          className="flowNode upper"
          aria-label="Within limit"
          aria-pressed={!outside}
          onClick={() => setOutside(false)}
        >
          <em>Within limit</em>
          <small>Swap</small>
          <b>Deliver SOL</b>
          {!outside && <span className="amountChip">$500</span>}
        </button>
        <button
          type="button"
          className="flowNode lower"
          aria-label="Outside limit"
          aria-pressed={outside}
          onClick={() => setOutside(true)}
        >
          <em>Outside limit</em>
          <small>Revert</small>
          <b>Payer keeps all</b>
          {outside && <span className="amountChip">$1,000</span>}
        </button>
        <div className="flowNode result">
          <small>Result</small>
          <b>{outside ? "Nothing moved" : "All shares"}</b>
        </div>
      </div>
      <div className="demoReadout">
        <span role="status">
          {outside
            ? "The SOL swap would miss its minimum, so the whole payment reverts. No share arrives half-done."
            : "The $500 share swaps to native SOL, in the same transaction as every other share."}
        </span>
        <button
          aria-label={paused ? "Play route animation" : "Pause route animation"}
          onClick={() => pause(!paused)}
        >
          {paused ? <Play /> : <Pause />}
        </button>
      </div>
    </>
  );
}

const bindingArtwork = [
  ["tag", "Pay link"],
  ["registry", "Signed profile"],
  ["owner", "Wallet signature"],
  ["wallet", "Recipient wallet"],
  ["pin", "Browser simulation"],
  ["review", "Payer approval"],
] as const;

function BindingDemo() {
  const [paused, setPaused] = useState(false);
  return (
    <div className="bindingDemo" data-paused={paused}>
      <div
        className="bindingScene"
        role="img"
        aria-label="The payer’s browser loads the pay link’s signed profile, verifies the wallet signature, and simulates the payment before the payer approves."
      >
        <div className="bindingRail" aria-hidden="true">
          {[0, 1, 2].map((copy) => (
            <div className="bindingGroup" key={copy}>
              {bindingArtwork.map(([file, label]) => (
                <span className="bindingStep" key={file}>
                  <span className="bindingTile">
                    <img alt="" src={"/assets/tag-binding/" + file + ".svg"} />
                  </span>
                  <small>{label}</small>
                </span>
              ))}
            </div>
          ))}
        </div>
        <div className="bindingHub">
          <img src="/assets/aliquot-triform.svg" alt="" />
        </div>
      </div>
      <div className="bindingCaption">
        <span>
          @studio <span aria-hidden="true">→</span> 5tud…a11c
        </span>
        <button
          aria-label={
            paused ? "Play pay link animation" : "Pause pay link animation"
          }
          onClick={() => setPaused(!paused)}
        >
          {paused ? <Play size={12} /> : <Pause size={12} />}
        </button>
      </div>
    </div>
  );
}

export function CapabilityDemo({ binding }: { binding: boolean }) {
  return (
    <div className="demoMount">
      <div className="demoWindow">
        <div className="demoHeader">
          <b>{binding ? "Pay links" : "Price protection"}</b>
          <span>
            <i />
            Example
          </span>
        </div>
        <div className="demoSurface">
          {binding ? <BindingDemo /> : <GuardDemo />}
        </div>
        <a
          className="demoLink"
          href={binding ? "/dashboard#receive" : "/dashboard#pay"}
        >
          {binding ? "Create a pay link" : "Make a payment"}
          <ArrowUpRight size={13} />
        </a>
      </div>
    </div>
  );
}
