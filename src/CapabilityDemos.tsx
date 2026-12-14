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
          <b>$200 USDC</b>
        </div>
        <div className="flowNode gate">
          <small>Price guard</small>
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
          <small>Convert</small>
          <b>Fill kHYPE</b>
          {!outside && <span className="amountChip">$200</span>}
        </button>
        <button
          type="button"
          className="flowNode lower"
          aria-label="Outside limit"
          aria-pressed={outside}
          onClick={() => setOutside(true)}
        >
          <em>Outside limit</em>
          <small>Fallback</small>
          <b>Keep USDC</b>
          {outside && <span className="amountChip">$200</span>}
        </button>
        <div className="flowNode result">
          <small>Receipt</small>
          <b>{outside ? "USDC" : "kHYPE"}</b>
        </div>
      </div>
      <div className="demoReadout">
        <span role="status">
          {outside
            ? "$200 stays in USDC. The receipt records the fallback."
            : "The $200 share converts to kHYPE at the example quote."}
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
  ["tag", "Payment tag"],
  ["registry", "Tag registry"],
  ["owner", "Current owner"],
  ["wallet", "Bound wallet"],
  ["pin", "Pinned address"],
  ["review", "Payer review"],
] as const;

function BindingDemo() {
  const [paused, setPaused] = useState(false);
  return (
    <div className="bindingDemo" data-paused={paused}>
      <div
        className="bindingScene"
        role="img"
        aria-label="Aliquot looks up the payment tag, checks its current owner and bound wallet, and pins the address for the payer to review."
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
          studio.ely <span aria-hidden="true">→</span> 0x0000…a11ce
        </span>
        <button
          aria-label={
            paused ? "Play tag lookup animation" : "Pause tag lookup animation"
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
          <b>{binding ? "Tag binding" : "Price guard"}</b>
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
          href={binding ? "/dashboard#binding" : "/dashboard#pay"}
        >
          {binding ? "Open tag binding" : "Try a payment"}
          <ArrowUpRight size={13} />
        </a>
      </div>
    </div>
  );
}
