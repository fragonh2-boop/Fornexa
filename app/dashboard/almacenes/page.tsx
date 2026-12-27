import WmsWorkspace from "./WmsWorkspace";
import { initialWmsStockTab } from "@/lib/wms-stock-grid";

export const dynamic = "force-dynamic";

export default async function AlmacenesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { tab } = await searchParams;
  const initialTab = initialWmsStockTab(tab);
  return <WmsWorkspace key={initialTab} defaultTab={initialTab} />;
}
