import { pad } from "@/lib/format";
import type { FeedStatus } from "@/lib/types";

interface Props {
  coinbase: FeedStatus;
  polymarket: FeedStatus;
  nowMs: number | null;
}

export function StatusPills({ coinbase, polymarket, nowMs }: Props) {
  const d = nowMs == null ? null : new Date(nowMs);
  const clock = d ? `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` : "--:--:--";
  return (
    <div className="pills">
      <span className={`pill ${coinbase}`}><i />Coinbase feed</span>
      <span className={`pill ${polymarket}`}><i />Polymarket</span>
      <span className="pill"><i /><span className="num">{clock}</span>&nbsp;UTC</span>
    </div>
  );
}
