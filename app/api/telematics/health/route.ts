import { NextRequest, NextResponse } from "next/server";
import { getProviderReadiness, probeProvider } from "@/lib/telematics/runtime";
import { telematicsProviders } from "@/lib/telematics/providers";
import { getAuthenticatedContext } from "@/lib/auth-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const provider = request.nextUrl.searchParams.get("provider");
  const probe = request.nextUrl.searchParams.get("probe") === "1";
  const headers = { "Cache-Control": "private, no-store" };

  if (provider && probe) {
    // An actual provider probe can spend configured provider resources.
    // Review access is not a normal authenticated membership.
    const auth = await getAuthenticatedContext();
    if (!auth) return NextResponse.json({ error: "No autorizado." }, { status: 401, headers });

    const result = await probeProvider(provider);
    return NextResponse.json({ service: "fornexa-telematics", provider, ...result }, { status: result.status >= 400 ? result.status : 200, headers });
  }

  const readiness = getProviderReadiness();
  return NextResponse.json({
    service: "fornexa-telematics",
    status: "ready",
    providers: telematicsProviders.map((item) => ({
      id: item.id, slug: item.slug, name: item.name, readiness: item.readiness,
      auth: item.auth, capabilities: item.capabilities, endpoints: item.endpoints,
      documentationUrl: item.documentationUrl,
      configuration: readiness.find((row) => row.slug === item.slug),
    })),
  }, { headers });
}
