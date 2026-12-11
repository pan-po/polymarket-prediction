import { NextResponse, type NextRequest } from "next/server";
import { fetchBook } from "@/lib/upstream";

export const dynamic = "force-dynamic";

/** GET /api/polymarket/book?up=<tokenId>&down=<tokenId> -> { up, down, t } */
export async function GET(req: NextRequest) {
  const up = req.nextUrl.searchParams.get("up");
  const down = req.nextUrl.searchParams.get("down");
  if (!up || !down || !/^\d+$/.test(up) || !/^\d+$/.test(down)) {
    return NextResponse.json({ error: "up and down token ids are required" }, { status: 400 });
  }
  try {
    const [u, d] = await Promise.all([fetchBook(up), fetchBook(down)]);
    return NextResponse.json({ up: u, down: d, t: Date.now() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
