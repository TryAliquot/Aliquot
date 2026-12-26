import { useEffect, useState } from "react";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";

/**
 * App-wide notifications. Call toast.success / toast.error / toast.info from anywhere (no context needed); <Toaster />
 * renders them. Each toast's timer is the rainbow bar draining along its bottom edge: the toast closes when the bar's
 * animation ends, so hovering (which pauses the animation) also pauses the countdown.
 */
type Kind = "success" | "error" | "info";
type Item = { id: number; kind: Kind; title: string; body?: string; ms: number; leaving?: boolean };

/** Every toast shows for this long; then it slides back out to the right, where it came from. */
export const TOAST_MS = 5000;

let items: Item[] = [];
let nextId = 1;
const listeners = new Set<(list: Item[]) => void>();
const emit = () => listeners.forEach((fn) => fn(items));

function push(kind: Kind, title: string, body?: string, ms?: number) {
  // the same message twice in a row (a double click, a retry loop) refreshes the existing toast instead of stacking
  items = items.filter((t) => !(t.title === title && t.body === body));
  const item = { id: nextId++, kind, title, body, ms: ms ?? TOAST_MS };
  items = [...items, item].slice(-4);
  emit();
  return item.id;
}
/** Starts the exit slide; the toast is removed when that animation finishes. */
export function dismiss(id: number) {
  items = items.map((t) => (t.id === id ? { ...t, leaving: true } : t));
  emit();
}
function remove(id: number) {
  items = items.filter((t) => t.id !== id);
  emit();
}
export const toast = {
  success: (title: string, body?: string, ms?: number) => push("success", title, body, ms),
  error: (title: string, body?: string, ms?: number) => push("error", title, body, ms),
  info: (title: string, body?: string, ms?: number) => push("info", title, body, ms),
};

const ICON = { success: CircleCheck, error: CircleAlert, info: Info };

export function Toaster() {
  const [list, setList] = useState(items);
  useEffect(() => {
    listeners.add(setList);
    return () => void listeners.delete(setList);
  }, []);
  return (
    <div className="toaster" aria-label="Notifications">
      {list.map((t) => {
        const Icon = ICON[t.kind];
        return (
          <div
            key={t.id}
            className={"toast " + t.kind + (t.leaving ? " leaving" : "")}
            onAnimationEnd={(e) => e.target === e.currentTarget && t.leaving && remove(t.id)}
            role={t.kind === "error" ? "alert" : "status"} aria-live={t.kind === "error" ? "assertive" : "polite"}>
            <Icon size={18} className="toastIcon" aria-hidden="true" />
            <div className="toastText">
              <b>{t.title}</b>
              {t.body && <span>{t.body}</span>}
            </div>
            <button className="toastClose" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}>
              <X size={14} />
            </button>
            <i className="toastTimer" style={{ animationDuration: `${t.ms}ms` }} onAnimationEnd={() => dismiss(t.id)} aria-hidden="true" />
          </div>
        );
      })}
    </div>
  );
}
