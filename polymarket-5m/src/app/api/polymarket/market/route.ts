import { NextResponse, type NextRequest } from "next/server";
import { fetchMarket } from "@/lib/upstream";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const start = Number(req.nextUrl.searchParams.get("start"));
  if (!Number.isInteger(start) || start % 300 !== 0) {
    return NextResponse.json({ error: "start must be a unix timestamp that is a multiple of 300" }, { status: 400 });
  }
  try {
    const m = await fetchMarket(start);
    return NextResponse.json(m ?? null);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
