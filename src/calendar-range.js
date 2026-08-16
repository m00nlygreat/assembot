export const CALENDAR_TIME_ZONE = "Asia/Seoul";
export const CALENDAR_START_OFFSET_DAYS = -7;
export const CALENDAR_END_OFFSET_DAYS = 21;
export const CALENDAR_DAY_COUNT = CALENDAR_END_OFFSET_DAYS - CALENDAR_START_OFFSET_DAYS;

export function buildCalendarRange(now = Date.now(), timeZone = CALENDAR_TIME_ZONE) {
  const todayKey = getLocalDateKey(now, timeZone);
  return resolveCalendarRange({
    now,
    timeZone,
    from: shiftDateKey(todayKey, CALENDAR_START_OFFSET_DAYS),
    to: shiftDateKey(todayKey, CALENDAR_END_OFFSET_DAYS - 1),
  });
}

export function resolveCalendarRange({
  now = Date.now(),
  timeZone = CALENDAR_TIME_ZONE,
  from = null,
  to = null,
} = {}) {
  const todayKey = getLocalDateKey(now, timeZone);
  const defaultStartKey = shiftDateKey(todayKey, CALENDAR_START_OFFSET_DAYS);
  const defaultEndKey = shiftDateKey(todayKey, CALENDAR_END_OFFSET_DAYS - 1);
  const startKey = from || defaultStartKey;
  const endKey = to || defaultEndKey;

  assertDateKey(startKey);
  assertDateKey(endKey);
  if (startKey > endKey) throw new RangeError("Calendar range start must not be after end");

  const endExclusiveKey = shiftDateKey(endKey, 1);
  const days = Array.from({
    length: daysBetween(startKey, endExclusiveKey),
  }, (_, index) => {
    const dateKey = shiftDateKey(startKey, index);
    const date = dateKeyToDate(dateKey);
    return {
      dateKey,
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      weekday: date.getUTCDay(),
      isToday: dateKey === todayKey,
    };
  });

  const gridStartKey = shiftDateKey(startKey, -days[0].weekday);
  const gridEndExclusiveKey = shiftDateKey(endExclusiveKey, 6 - days.at(-1).weekday);
  const gridDays = Array.from({
    length: daysBetween(gridStartKey, gridEndExclusiveKey),
  }, (_, index) => {
    const dateKey = shiftDateKey(gridStartKey, index);
    const date = dateKeyToDate(dateKey);
    return {
      dateKey,
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      weekday: date.getUTCDay(),
      isToday: dateKey === todayKey,
    };
  });

  return {
    todayKey,
    startKey,
    endKey,
    endExclusiveKey,
    startAt: dateKeyStartTimestamp(startKey, timeZone),
    endAt: dateKeyStartTimestamp(endExclusiveKey, timeZone),
    days,
    gridStartKey,
    gridEndExclusiveKey,
    gridDays,
  };
}

export function assertDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ""))) {
    throw new RangeError("Calendar dates must use YYYY-MM-DD");
  }
  const date = dateKeyToDate(value);
  if (date.toISOString().slice(0, 10) !== value) {
    throw new RangeError("Calendar date is invalid");
  }
}

export function dateKeyStartTimestamp(dateKey, timeZone = CALENDAR_TIME_ZONE) {
  assertDateKey(dateKey);
  const [year, month, day] = dateKey.split("-").map(Number);
  const utcMidnight = Date.UTC(year, month - 1, day);
  let timestamp = utcMidnight;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = getDateTimeParts(timestamp, timeZone);
    const localAsUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    timestamp = utcMidnight - (localAsUtc - timestamp);
  }

  return timestamp;
}

function getLocalDateKey(timestamp, timeZone) {
  const parts = getDateTimeParts(timestamp, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function getDateTimeParts(timestamp, timeZone) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) throw new Error("Invalid date");
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const values = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  };
}

function shiftDateKey(dateKey, days) {
  const date = dateKeyToDate(dateKey);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(startKey, endExclusiveKey) {
  return Math.round((dateKeyToDate(endExclusiveKey) - dateKeyToDate(startKey)) / 86_400_000);
}

function dateKeyToDate(dateKey) {
  const [year, month, day] = String(dateKey).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (!Number.isFinite(date.getTime())) throw new Error(`Invalid date key: ${dateKey}`);
  return date;
}
