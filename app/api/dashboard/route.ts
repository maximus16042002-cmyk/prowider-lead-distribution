import { NextResponse } from "next/server";
import { getDashboard } from "@/lib/dashboard";
import { handle } from "@/lib/http";

/** GET /api/dashboard?search=&service=1&pages=1:2,5:3  (pages = provider:page) */
export function GET(request: Request) {
  return handle(async () => {
    const params = new URL(request.url).searchParams;
    const service = Number(params.get("service"));
    const pages = new Map<number, number>();
    for (const [, provider, page] of (params.get("pages") ?? "").matchAll(/(\d{1,3}):(\d{1,6})/g)) {
      pages.set(Number(provider), Math.max(1, Number(page)));
    }
    const providers = await getDashboard({
      search: (params.get("search") ?? "").replaceAll("\u0000", "").trim().slice(0, 100),
      serviceId: [1, 2, 3].includes(service) ? service : null,
      pages,
    });
    return NextResponse.json({ providers }, { headers: { "Cache-Control": "no-store" } });
  });
}
