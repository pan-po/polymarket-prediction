import { pad, utcHM } from "@/lib/format";
import type { View } from "@/lib/view";

export function SessionPanel({ view }: { view: View | null }) {
  if (!view) {
    return (
      <div className="panel">
        <h2>Current session</h2>
        <div className="timer"><span className="big num">--:--</span><span className="lbl">left in session</span></div>
        <div className="bar"><div /></div>
      </div>
    );
  }
  const { session, R } = view;
  const local = new Date(session.start * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const phase =
    R > 240
      ? "Early: the open TWAP is being set, prices are near 50/50."
      : R > 60
        ? "Mid-session: distance from open and time left drive the odds."
        : "Final minute: the close TWAP is forming now; the odds lock in fast.";
  return (
    <div className="panel">
      <h2>Session {utcHM(session.start)}–{utcHM(session.end)} UTC · {local} local</h2>
      <div className="timer">
        <span className="big num">{pad(Math.floor(R / 60))}:{pad(Math.floor(R % 60))}</span>
        <span className="lbl">left in session</span>
        <span className="lbl num" style={{ marginLeft: "auto" }}>{session.slug}</span>
      </div>
      <div className="bar"><div style={{ width: `${(300 - R) / 3}%` }} /></div>
      <div className="note">{phase}</div>
    </div>
  );
}
