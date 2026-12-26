import { Dashboard } from "./Dashboard";
import { WalletProvider } from "./wallet";
import { Toaster } from "./toast";
import "./live.css";

/** The app with the Solana wallet provider. Loaded on demand so the landing pages ship no wallet code. */
export default function DashboardApp({ initial }: { initial?: string }) {
  return (
    <WalletProvider>
      <Dashboard initial={initial} />
      <Toaster />
    </WalletProvider>
  );
}
