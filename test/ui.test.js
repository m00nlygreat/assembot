import assert from "node:assert/strict";
import test from "node:test";
import { buildCreateModal, buildCreateSetupComponents, buildEditModal } from "../src/ui.js";

function getGameUrlInput(modal) {
  return modal
    .toJSON()
    .components
    .flatMap((row) => row.components)
    .find((component) => component.custom_id === "game_url");
}

test("생성·수정 모달에서 게임 소개 URL이 선택사항임을 표시한다", () => {
  const createInput = getGameUrlInput(buildCreateModal("draft"));
  const editInput = getGameUrlInput(buildEditModal({
    id: 1,
    topic: "주제",
    capacity: 4,
    eventTime: "오늘",
    description: "설명",
    gameUrl: "",
  }));

  for (const input of [createInput, editInput]) {
    assert.equal(input.label, "게임 소개 URL (선택사항)");
    assert.equal(input.required, false);
  }
});

test("유지기한 사용 설정에 따라 생성 단계의 유지기한 선택을 표시한다", () => {
  const enabled = buildCreateSetupComponents("draft", [], { expiryEnabled: true });
  const disabled = buildCreateSetupComponents("draft", [], { expiryEnabled: false });

  assert.equal(enabled.length, 2);
  assert.equal(enabled[1].components[0].data.placeholder, "게시 유지기한 선택");
  assert.equal(disabled.length, 1);
});
