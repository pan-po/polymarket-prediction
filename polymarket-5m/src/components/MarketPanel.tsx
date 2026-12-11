import type { PolymarketState } from "@/hooks/usePolymarket";
import { utcHM } from "@/lib/format";
import type { BookSide } from "@/lib/types";

interface Props {
  pm: PolymarketState;
  pUp: number | null;
  sessionStart: number | null;
}

function Token({ label, side, fair }: { label: "UP" | "DOWN"; side: BookSide | null; fair: number | null }) {
  const edge = fair != null && side?.ask != null ? fair - side.ask : null;
  return (
    <div className={`tok ${label.toLowerCase()}`}>
      <div className="t">{label}</div>
      <div className="mid num">{side?.mid != null ? side.mid.toFixed(2) : "--"}</div>
      <div className="ba num">bid {side?.bid ?? "--"} / ask {side?.ask ?? "--"}</div>
      <div className="fair num">
        {fair != null ? `model fair ${fair.toFixed(2)}` : ""}
        {edge != null ? `  (${edge >= 0 ? "+" : ""}${(edge * 100).toFixed(0)}¢)` : ""}
      </div>
    </div>
  );
}

export function MarketPanel({ pm, pUp, sessionStart }: Props) {
  const book = pm.book;
  return (
    <div className="panel">
      <h2>Polymarket prices</h2>
      <div className="mkt">
        <Token label="UP" side={book?.up ?? null} fair={pUp} />
        <Token label="DOWN" side={book?.down ?? null} fair={pUp != null ? 1 - pUp : null} />
      </div>
      <div className="note">{pm.note}</div>
      {pm.nextUpMid !== undefined && sessionStart != null && (
        <div className="note">
          Next session {utcHM(sessionStart + 300)}–{utcHM(sessionStart + 600)} UTC
          {pm.nextUpMid == null ? " is not listed yet." : ` already trades: Up ${pm.nextUpMid.toFixed(2)}`}
        </div>
      )}
    </div>
  );
}
