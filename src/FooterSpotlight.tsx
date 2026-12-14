import { useEffect, useId, useRef } from "react";

export function FooterSpotlight() {
  const id = useId().replace(/:/g, "");
  const svg = useRef<SVGSVGElement>(null),
    spot = useRef<SVGRadialGradientElement>(null);
  useEffect(() => {
    const el = svg.current,
      light = spot.current;
    if (!el || !light) return;
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    let pointer: { x: number; y: number } | null = null,
      frame = 0,
      visible = false,
      time = 0,
      previous = 0;
    function tick(now: number) {
      frame = 0;
      const box = el!.getBoundingClientRect();
      if (!box.width) return;
      if (previous) time += Math.min(now - previous, 50);
      previous = now;
      const x = pointer
        ? ((pointer.x - box.left) * 1240) / box.width
        : 620 + 510 * Math.sin(time / 2600);
      const y = pointer
        ? ((pointer.y - box.top) * 286) / box.height
        : 146 + 50 * Math.sin(time / 1800);
      light!.setAttribute("cx", String(x));
      light!.setAttribute("cy", String(y));
      light!.setAttribute("r", String((120 * 1240) / box.width));
      if (visible && !document.hidden && !media.matches && !pointer)
        frame = requestAnimationFrame(tick);
    }
    function update() {
      cancelAnimationFrame(frame);
      previous = 0;
      if (visible && !document.hidden) frame = requestAnimationFrame(tick);
    }
    function move(e: PointerEvent) {
      if (e.pointerType === "touch" || media.matches) return;
      pointer = { x: e.clientX, y: e.clientY };
      update();
    }
    function leave() {
      pointer = null;
      update();
    }
    const observer = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      update();
    });
    observer.observe(el);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    window.addEventListener("resize", update);
    media.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      window.removeEventListener("resize", update);
      media.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return (
    <div className="footerSpotlight" aria-hidden="true">
      <svg ref={svg} viewBox="0 0 1240 286">
        <defs>
          <text
            id={id + "word"}
            x="4"
            y="216"
            textLength="1220"
            lengthAdjust="spacingAndGlyphs"
            fontSize="282"
            fontFamily="Helvetica Neue,Arial,sans-serif"
            fontWeight="700"
            letterSpacing="-12"
          >
            ALIQUOT
          </text>
          <linearGradient id={id + "spectrum"} x2="100%" y2="0%">
            <stop stopColor="var(--liquid-lavender)" />
            <stop offset=".4" stopColor="var(--liquid-mint)" />
            <stop offset="1" stopColor="var(--liquid-aqua)" />
          </linearGradient>
          <radialGradient
            id={id + "light"}
            ref={spot}
            gradientUnits="userSpaceOnUse"
            cx="620"
            cy="143"
            r="120"
          >
            <stop offset=".42" stopColor="white" />
            <stop offset="1" stopColor="white" stopOpacity="0" />
          </radialGradient>
          <mask id={id + "mask"}>
            <rect width="1240" height="286" fill={"url(#" + id + "light)"} />
          </mask>
        </defs>
        <g fill="none" strokeWidth="1.15">
          <use href={"#" + id + "word"} stroke="#363330" />
          <use
            href={"#" + id + "word"}
            stroke={"url(#" + id + "spectrum)"}
            mask={"url(#" + id + "mask)"}
          />
        </g>
      </svg>
    </div>
  );
}
