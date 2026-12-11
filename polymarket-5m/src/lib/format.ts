export const fmtUsd = (v: number | null | undefined) =>
  v == null || Number.isNaN(v) ? "--" : v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const pct = (v: number) => (v * 100).toFixed(1) + "%";

export const pad = (n: number) => String(n).padStart(2, "0");

export const utcHM = (s: number) => {
  const d = new Date(s * 1000);
  return pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
};

export const signed = (v: number, digits = 2) => (v >= 0 ? "+" : "") + v.toFixed(digits);
