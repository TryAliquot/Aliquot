import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { Landing } from "./Marketing";
import { Reading } from "./Reading";
import { RoadmapPage } from "./RoadmapPage";
const Whitepaper = lazy(() => import("./Whitepaper"));
const DashboardApp = lazy(() => import("./DashboardApp"));
import { isHandle, isSolAddress } from "./solana";
import "./site.css";
import "./workspace.css";
import "./siri.css";
import "./pages.css";
const path = location.pathname.replace(/\/$/, "") || "/";
const recipient = path.startsWith("/w/") ? path.slice(3) : path.slice(1);
const page =
  path === "/" ? (
    <Landing />
  ) : path === "/dashboard" ? (
    <Suspense fallback={null}>
      <DashboardApp />
    </Suspense>
  ) : path === "/roadmap" ? (
    <RoadmapPage />
  ) : path === "/whitepaper" ? (
    <Suspense fallback={null}>
      <Whitepaper />
    </Suspense>
  ) : path === "/case-study" || path === "/guide" ? (
    <Reading guide={path === "/guide"} />
  ) : (path.startsWith("/w/") && isSolAddress(recipient)) || (!path.startsWith("/w/") && isHandle(recipient)) ? (
    <Suspense fallback={null}>
      <DashboardApp initial={recipient} />
    </Suspense>
  ) : (
    <main className="frame section">
      <h1>Page unavailable</h1>
      <a className="inkBtn" href="/">
        Back to Aliquot
      </a>
    </main>
  );
if (import.meta.env.DEV) document.title = "LIVE preview";
else
  document.title =
    path === "/dashboard"
      ? "Workspace · Aliquot"
      : path === "/case-study"
        ? "A $1,000 invoice · Aliquot"
        : path === "/guide"
          ? "Protocol guide · Aliquot"
          : path === "/roadmap"
            ? "Roadmap · Aliquot"
            : path === "/whitepaper"
              ? "Whitepaper · Aliquot"
          : path.startsWith("/w/") || isHandle(recipient)
            ? `Pay ${path.startsWith("/w/") ? recipient.slice(0, 4) + "…" : recipient} · Aliquot`
            : "Aliquot · Receive-mix payments on Solana";
createRoot(document.getElementById("root")!).render(page);
if (location.hash && path !== "/dashboard")
  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      document.getElementById(location.hash.slice(1))?.scrollIntoView(),
    ),
  );
