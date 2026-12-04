// Formatting helpers. All user-facing times are Indian Standard Time.

export const IST_TZ = "Asia/Kolkata";
const IST_OFFSET = "+05:30";

const dateTimeFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TZ,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const dateFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TZ,
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function formatDateTimeIST(d: Date | string | null | undefined): string {
  if (!d) return "—";
  return `${dateTimeFmt.format(new Date(d))} IST`;
}

/** Format a YYYY-MM-DD IST calendar date. */
export function formatCalendarDate(ymd: string): string {
  const parts = Object.fromEntries(dateFmt.formatToParts(new Date(`${ymd}T12:00:00${IST_OFFSET}`)).map((p) => [p.type, p.value]));
  return `${parts.weekday}, ${parts.day} ${parts.month} ${parts.year}`; // e.g. "Thu, 3 Dec 2026"
}

/** Parse a `datetime-local` value (YYYY-MM-DDTHH:mm) as IST wall-clock time. */
export function parseISTLocal(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const d = new Date(`${value}:00${IST_OFFSET}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Inverse of parseISTLocal - for prefilling `datetime-local` inputs. */
export function toISTLocalInput(d: Date | string | null | undefined): string {
  if (!d) return "";
  const shifted = new Date(new Date(d).getTime() + 330 * 60_000);
  return shifted.toISOString().slice(0, 16);
}

/** Today's date (YYYY-MM-DD) in IST. */
export function todayIST(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });

export function formatINR(paise: number): string {
  return inr.format(paise / 100);
}

export function relativeAge(d: Date | string, now = new Date()): string {
  const mins = Math.floor((now.getTime() - new Date(d).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.floor(hrs / 24);
  return `${days} d ago`;
}
