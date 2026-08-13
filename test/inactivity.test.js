import assert from "node:assert/strict";
import test from "node:test";
import {
  getDelayUntilNextUtcHour,
  INACTIVE_POST_THRESHOLD_MS,
  isInactiveThreadMessage,
} from "../src/inactivity.js";

test("14일 이상 지난 스레드 메시지만 비활성으로 판정한다", () => {
  const now = Date.parse("2026-08-13T00:00:00.000Z");

  assert.equal(
    isInactiveThreadMessage({ createdTimestamp: now - INACTIVE_POST_THRESHOLD_MS }, now),
    true,
  );
  assert.equal(
    isInactiveThreadMessage({ createdTimestamp: now - INACTIVE_POST_THRESHOLD_MS + 1 }, now),
    false,
  );
  assert.equal(isInactiveThreadMessage(null, now), false);
});

test("다음 UTC 00시까지의 지연 시간을 계산한다", () => {
  assert.equal(
    getDelayUntilNextUtcHour(new Date("2026-08-13T23:59:59.000Z"), 0),
    1_000,
  );
  assert.equal(
    getDelayUntilNextUtcHour(new Date("2026-08-14T00:00:00.000Z"), 0),
    24 * 60 * 60 * 1_000,
  );
});
