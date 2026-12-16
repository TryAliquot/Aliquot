import { Dashboard } from "./Dashboard";
import { WalletProviders } from "./wallet";

/** The dashboard with wallet providers. Loaded on demand so the landing pages do not ship wagmi and RainbowKit. */
export default function DashboardApp({ initial }: { initial?: string }) {
  return (
    <WalletProviders>
      <Dashboard initial={initial} />
    </WalletProviders>
  );
}
