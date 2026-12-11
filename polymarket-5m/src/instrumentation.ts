export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.PM5M_TRACKER !== "off") {
    const { startTracker } = await import("./lib/tracker");
    startTracker();
  }
}
