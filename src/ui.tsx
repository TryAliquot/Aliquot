import React, { useEffect, useId, useRef } from "react";
import { X, ScanLine } from "lucide-react";
export function Brand({ link = "/" }: { link?: string }) {
  return (
    <a className="brand" href={link} aria-label="Aliquot home">
      <span className="brandMark">
        <img alt="" src="/assets/aliquot-triform.svg" />
      </span>
      Aliquot
    </a>
  );
}
export function Label({ children }: { children: React.ReactNode }) {
  return (
    <span className="label">
      <ScanLine size={13} />
      {children}
    </span>
  );
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current,
      before = document.activeElement as HTMLElement;
    el?.showModal();
    return () => {
      el?.close();
      before?.focus();
    };
  }, []);
  return (
    <dialog
      aria-labelledby={titleId}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <section className="dialogBody">
        <header>
          <h2 id={titleId}>{title}</h2>
          <button className="iconbtn" onClick={close} aria-label="Close dialog">
            <X size={18} />
          </button>
        </header>
        {children}
      </section>
    </dialog>
  );
}
export function Status({ children }: { children: React.ReactNode }) {
  return (
    <span className="status">
      <i />
      {children}
    </span>
  );
}
