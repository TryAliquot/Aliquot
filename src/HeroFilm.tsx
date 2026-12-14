import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { createHeroRefraction } from "./heroRefraction";

const clip = import.meta.env.ALIQUOT_HERO_CLIP as string;

export function HeroFilm() {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const paused = useRef(false);
  const syncPlayback = useRef<() => void>(() => {});
  const [showPlay, setShowPlay] = useState(false);
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    const element = video.current;
    const layer = canvas.current;
    const hero = layer?.parentElement;
    if (!layer || !hero) return;
    const still = matchMedia("(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce)");
    let visible = false, mounted = true, attempted = false;
    let glass: ReturnType<typeof createHeroRefraction> = null;
    let frame = 0, lastDraw = 0, seconds = 0;
    let x = 0, y = 0, targetX = 0, targetY = 0;
    const render = (now: number) => {
      if (now - lastDraw >= 1000 / 30 - 1) {
        x += (targetX - x) * .16;
        y += (targetY - y) * .16;
        if (lastDraw) seconds += Math.min(now - lastDraw, 100) / 1000;
        if (glass?.draw(element, x, y, seconds) && !element) setAvailable(true);
        lastDraw = now;
      }
      frame = requestAnimationFrame(render);
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      if (still.matches || !visible || document.hidden || paused.current) {
        element?.pause();
        return;
      }
      if (!attempted) {
        attempted = true;
        glass = createHeroRefraction(layer);
      }
      lastDraw = 0;
      if (element && !element.getAttribute("src")) element.src = clip;
      element?.play().then(() => {
        if (mounted) setAvailable(true);
      }).catch(() => {});
      if (glass) frame = requestAnimationFrame(render);
    };
    syncPlayback.current = sync;
    const move = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const bounds = hero.getBoundingClientRect();
      targetX = (event.clientX - bounds.left) / bounds.width * 2 - 1;
      targetY = (event.clientY - bounds.top) / bounds.height * 2 - 1;
    };
    const center = () => { targetX = 0; targetY = 0; };
    const lost = (event: Event) => {
      event.preventDefault();
      cancelAnimationFrame(frame);
      glass?.dispose();
      glass = null;
      if (!element) setAvailable(false);
    };
    const restored = () => { attempted = false; sync(); };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(hero);
    hero.addEventListener("pointermove", move);
    hero.addEventListener("pointerleave", center);
    layer.addEventListener("webglcontextlost", lost);
    layer.addEventListener("webglcontextrestored", restored);
    document.addEventListener("visibilitychange", sync);
    still.addEventListener("change", sync);
    return () => {
      mounted = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      hero.removeEventListener("pointermove", move);
      hero.removeEventListener("pointerleave", center);
      layer.removeEventListener("webglcontextlost", lost);
      layer.removeEventListener("webglcontextrestored", restored);
      document.removeEventListener("visibilitychange", sync);
      still.removeEventListener("change", sync);
      element?.pause();
      glass?.dispose();
    };
  }, []);

  return (
    <>
      {clip && <video className="heroFilm" ref={video} muted playsInline loop
        poster="/assets/aliquot-hero-poster.webp" preload="none"
        aria-hidden="true" tabIndex={-1} />}
      <canvas ref={canvas} className="heroGlass" aria-hidden="true" />
      {available && (
        <button type="button" className="heroFilmToggle"
          aria-label={showPlay ? "Play background animation" : "Pause background animation"}
          onClick={() => {
            paused.current = !paused.current;
            setShowPlay(paused.current);
            syncPlayback.current();
          }}>
          {showPlay ? <Play size={13} /> : <Pause size={13} />}
        </button>
      )}
    </>
  );
}
