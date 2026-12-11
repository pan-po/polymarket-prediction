import { NextResponse, type NextRequest } from "next/server";
import { getEntries } from "@/lib/tracker";
import { summarize, toCsv } from "@/lib/trackStats";

export const dynamic = "force-dynamic";

/** GET /api/log -> { entries, summary }; GET /api/log?format=csv -> CSV download */
export async function GET(req: NextRequest) {
  const entries = await getEntries();
  if (req.nextUrl.searchParams.get("format") === "csv") {
    return new NextResponse(toCsv(entries), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="pm5m-track-${new Date().toISOString().slice(0, 10)}.csv"`,
      },
    });
  }
  const limit = Number(req.nextUrl.searchParams.get("limit")) || 200;
  return NextResponse.json({ summary: summarize(entries), entries: entries.slice(0, limit) });
}
