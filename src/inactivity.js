export const INACTIVE_POST_THRESHOLD_MS = 14 * 24 * 60 * 60 * 1000;
export const INACTIVE_POST_SWEEP_UTC_HOUR = 0;

export function isInactiveThreadMessage(message, now = Date.now()) {
  const createdTimestamp = message?.createdTimestamp;
  return Number.isFinite(createdTimestamp)
    && now - createdTimestamp >= INACTIVE_POST_THRESHOLD_MS;
}

export function getDelayUntilNextUtcHour(now = new Date(), utcHour = 0) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError("now must be a valid Date");
  }
  if (!Number.isInteger(utcHour) || utcHour < 0 || utcHour > 23) {
    throw new RangeError("utcHour must be an integer from 0 to 23");
  }

  const next = new Date(now);
  next.setUTCHours(utcHour, 0, 0, 0);
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}
