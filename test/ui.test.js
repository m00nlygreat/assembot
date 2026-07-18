import assert from "node:assert/strict";
import test from "node:test";
import { buildCreateModal, buildCreateSetupComponents, buildEditModal, buildThreadInfoButtons } from "../src/ui.js";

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

test("재게시 생성 모달에 기존 모집 정보를 미리 채운다", () => {
  const modal = buildCreateModal("draft", {
    topic: "레이드",
    capacity: 8,
    eventTime: "토요일 20시",
    description: "초행 환영",
    gameUrl: "https://example.com/game",
  }).toJSON();
  const inputs = Object.fromEntries(modal.components.map((row) => {
    const input = row.components[0];
    return [input.custom_id, input.value];
  }));

  assert.deepEqual(inputs, {
    topic: "레이드",
    capacity: "8",
    event_time: "토요일 20시",
    description: "초행 환영",
    game_url: "https://example.com/game",
  });
});

test("초기값이 null이어도 생성 모달을 만든다", () => {
  const modal = buildCreateModal("draft", null).toJSON();
  assert.equal(modal.custom_id, "party:create_modal:draft");
  assert.equal(modal.components.length, 5);
});

test("고정 모집 정보에는 상태와 관계없이 재게시 버튼을 표시한다", () => {
  for (const status of ["active", "canceled", "deleted"]) {
    const rows = buildThreadInfoButtons({ id: 7, status, expiryEnabled: false, expiresAt: 0 });
    const ids = rows.flatMap((row) => row.components.map((component) => component.data.custom_id));
    assert.ok(ids.includes("party:repost:7"));
  }
});
