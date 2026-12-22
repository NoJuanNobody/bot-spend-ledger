export function assertCents(amount: number, label = "amount"): number {
  if (!Number.isInteger(amount)) {
    throw new Error(`${label} must be an integer number of cents`);
  }
  return amount;
}

export function formatUsd(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function parseUsdToCents(value: string): number {
  const cleaned = value.trim().replace(/[$,]/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(`Invalid money amount: ${value}`);
  }
  const negative = cleaned.startsWith("-");
  const [dollars, fraction = ""] = cleaned.replace("-", "").split(".");
  const cents = Number(dollars) * 100 + Number((fraction + "00").slice(0, 2));
  return negative ? -cents : cents;
}

export function startOfZonedDay(date: Date, timeZone = "America/New_York"): Date {
  const parts = zonedParts(date, timeZone);
  return zonedTimeToUtc(parts.year, parts.month, parts.day, 0, 0, 0, timeZone);
}

export function startOfZonedMonth(date: Date, timeZone = "America/New_York"): Date {
  const parts = zonedParts(date, timeZone);
  return zonedTimeToUtc(parts.year, parts.month, 1, 0, 0, 0, timeZone);
}

export function addZonedDays(start: Date, days: number, timeZone = "America/New_York"): Date {
  const parts = zonedParts(start, timeZone);
  const utcGuess = Date.UTC(parts.year, parts.month - 1, parts.day + days, 12, 0, 0);
  const next = zonedParts(new Date(utcGuess), timeZone);
  return zonedTimeToUtc(next.year, next.month, next.day, 0, 0, 0, timeZone);
}

export function addZonedMonths(start: Date, months: number, timeZone = "America/New_York"): Date {
  const parts = zonedParts(start, timeZone);
  const monthIndex = parts.month - 1 + months;
  const year = parts.year + Math.floor(monthIndex / 12);
  const month = ((monthIndex % 12) + 12) % 12 + 1;
  return zonedTimeToUtc(year, month, 1, 0, 0, 0, timeZone);
}

function zonedParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const bag = Object.fromEntries(fmt.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour: Number(bag.hour),
    minute: Number(bag.minute),
    second: Number(bag.second),
  };
}

function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const parts = zonedParts(new Date(utcGuess), timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return new Date(utcGuess - (asUtc - utcGuess));
}
