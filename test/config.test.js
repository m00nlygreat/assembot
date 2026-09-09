import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_BOT_STATUS, DEFAULT_GEMINI_MODEL, loadConfig } from "../src/config.js";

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

test("GEMINI_MODEL uses the flash default and accepts custom text", () => {
  const previousModel = process.env.GEMINI_MODEL;

  try {
    delete process.env.GEMINI_MODEL;
    assert.equal(loadConfig().geminiModel, DEFAULT_GEMINI_MODEL);

    process.env.GEMINI_MODEL = "  gemini-custom  ";
    assert.equal(loadConfig().geminiModel, "gemini-custom");
  } finally {
    if (previousModel === undefined) {
      delete process.env.GEMINI_MODEL;
    } else {
      process.env.GEMINI_MODEL = previousModel;
    }
  }
});
