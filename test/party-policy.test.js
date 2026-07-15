import assert from "node:assert/strict";
import test from "node:test";
import { requiresRecruitmentCancelReason } from "../src/party-policy.js";

test("작성자 외 참가자가 있을 때만 모집 취소 사유를 요구한다", () => {
  assert.equal(requiresRecruitmentCancelReason([{ userId: "author" }], "author"), false);
  assert.equal(requiresRecruitmentCancelReason([], "author"), false);
  assert.equal(
    requiresRecruitmentCancelReason([{ userId: "author" }, { userId: "guest" }], "author"),
    true,
  );
});
