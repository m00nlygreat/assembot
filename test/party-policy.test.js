import assert from "node:assert/strict";
import test from "node:test";
import { getRecruitmentCloseRecipients } from "../src/party-policy.js";

test("작성자 외 참가자에게만 마감 사유를 전달한다", () => {
  assert.deepEqual(
    getRecruitmentCloseRecipients([{ userId: "author" }, { userId: "guest" }], "author"),
    [{ userId: "guest" }],
  );
  assert.deepEqual(getRecruitmentCloseRecipients([], "author"), []);
  assert.deepEqual(getRecruitmentCloseRecipients([{ userId: "author" }], "author"), []);
});
