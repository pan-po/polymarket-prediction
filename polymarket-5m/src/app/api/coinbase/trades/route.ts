import { NextResponse } from "next/server";
import { fetchTrades } from "@/lib/upstream";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(await fetchTrades());
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
