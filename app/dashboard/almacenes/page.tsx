import WmsWorkspace from "./WmsWorkspace";
import { initialWmsWorkspaceTab } from "@/lib/wms-presentation";

export const dynamic = "force-dynamic";

export default async function AlmacenesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { tab } = await searchParams;
  const initialTab = initialWmsWorkspaceTab(tab);
  return <WmsWorkspace key={initialTab} defaultTab={initialTab} />;
}
