import { useEffect, useRef } from "react";

// Sample adjacent vertical strips of the glass texture. The displacement
// bends highlights without filtering, moving, or blurring the readable UI above it.
export function Glass() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)"),
      still = matchMedia("(prefers-reduced-transparency: reduce)");
    const texture = new Image();
    let frame = 0,
      visible = false,
      ready = false,
      last = 0,
      phase = 0,
      aim = 0.5;
    const draw = (time: number) => {
      frame = 0;
      if (
        !ready ||
        !visible ||
        document.hidden ||
        reduced.matches ||
        still.matches
      )
        return;
      if (time - last >= 40) {
        canvas.style.opacity = "1";
        phase += Math.min(time - last, 80) * 0.00034;
        last = time;
        const w = canvas.width,
          h = canvas.height,
          iw = texture.naturalWidth,
          ih = texture.naturalHeight;
        const scale = Math.max(w / iw, h / ih) * 1.09,
          sourceW = w / scale,
          sourceH = h / scale;
        const ox = (iw - sourceW) / 2,
          oy = (ih - sourceH) / 2;
        for (let x = 0; x < w; x += 3) {
          const u = x / w;
          const bend =
            (Math.sin(u * 10 + phase) * 0.009 +
              Math.sin(u * 19 - phase * 0.8) * 0.004 +
              Math.exp(-14 * (u - aim) ** 2) * Math.sin(phase) * 0.007) *
            sourceW;
          ctx.drawImage(
            texture,
            ox + u * sourceW + bend,
            oy + Math.cos(phase + u * 5) * sourceH * 0.013,
            3 / scale + 0.5,
            sourceH,
            x,
            0,
            3.4,
            h,
          );
        }
      }
      frame = requestAnimationFrame(draw);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (
        visible &&
        ready &&
        !document.hidden &&
        !reduced.matches &&
        !still.matches
      )
        frame = requestAnimationFrame(draw);
    };
    const resize = new ResizeObserver(() => {
      canvas.width = Math.max(1, Math.min(1024, canvas.clientWidth));
      canvas.height = Math.max(
        1,
        Math.round(
          (canvas.width * canvas.clientHeight) /
            Math.max(1, canvas.clientWidth),
        ),
      );
      schedule();
    });
    const observer = new IntersectionObserver((es) => {
      visible = es[0].isIntersecting;
      schedule();
    });
    const pointer = (e: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      aim = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    };
    canvas.parentElement?.addEventListener("pointermove", pointer);
    resize.observe(canvas);
    observer.observe(canvas);
    texture.onload = () => {
      ready = true;
      schedule();
    };
    texture.src = "/assets/prism-glass.webp";
    document.addEventListener("visibilitychange", schedule);
    reduced.addEventListener("change", schedule);
    still.addEventListener("change", schedule);
    return () => {
      texture.onload = null;
      cancelAnimationFrame(frame);
      resize.disconnect();
      observer.disconnect();
      document.removeEventListener("visibilitychange", schedule);
      reduced.removeEventListener("change", schedule);
      still.removeEventListener("change", schedule);
      canvas.parentElement?.removeEventListener("pointermove", pointer);
    };
  }, []);
  return <canvas aria-hidden="true" className="glassCanvas" ref={ref} />;
}
