import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_BOT_STATUS, loadConfig } from "../src/config.js";

test("BOT_STATUS uses the proposed default and accepts custom text", () => {
  const previousStatus = process.env.BOT_STATUS;

  try {
    delete process.env.BOT_STATUS;
    assert.equal(loadConfig().botStatus, DEFAULT_BOT_STATUS);

    process.env.BOT_STATUS = "  지금 모집 중  ";
    assert.equal(loadConfig().botStatus, "지금 모집 중");
  } finally {
    if (previousStatus === undefined) {
      delete process.env.BOT_STATUS;
    } else {
      process.env.BOT_STATUS = previousStatus;
    }
  }
});
