import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCreateModal,
  buildCreateSetupComponents,
  buildEditModal,
  buildRecruitmentCloseDmComponents,
  buildRecruitmentCloseReasonModal,
  buildReviveRetentionComponents,
  buildThreadInfoButtons,
} from "../src/ui.js";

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

test("그대로 다시 모집 생성 모달에 기존 모집 정보를 미리 채운다", () => {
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

test("고정 모집 정보에는 상태와 관계없이 그대로 다시 모집 버튼을 표시한다", () => {
  for (const status of ["active", "closed", "deleted"]) {
    const rows = buildThreadInfoButtons({ id: 7, status, expiryEnabled: false, expiresAt: 0 });
    const ids = rows.flatMap((row) => row.components.map((component) => component.data.custom_id));
    assert.ok(ids.includes("party:repost:7"));
    assert.equal(rows.flatMap((row) => row.components).find((component) => component.data.custom_id === "party:repost:7").data.label, "그대로 다시 모집");
  }
});

test("closed 모집에는 살리기 버튼과 새 유지기한 선택지를 표시한다", () => {
  const buttons = buildThreadInfoButtons({
    id: 7,
    status: "closed",
    expiryEnabled: false,
    expiresAt: 0,
  }).flatMap((row) => row.components);
  const reviveButton = buttons.find((button) => button.data.custom_id === "party:revive:7");
  assert.equal(reviveButton.data.label, "살리기");

  const select = buildReviveRetentionComponents(7)[0].components[0].toJSON();
  assert.equal(select.custom_id, "party:revive_retention:7");
  assert.equal(select.placeholder, "새 게시 유지기한 선택");
  assert.deepEqual(select.options.map((option) => option.value), ["1", "3", "7"]);
});

test("마감 사유 전달 DM에는 단일 버튼과 사유 입력 모달을 사용한다", () => {
  const components = buildRecruitmentCloseDmComponents(7).flatMap((row) => row.components);
  assert.deepEqual(components.map((component) => component.data.label), ["사유 전달하기"]);
  assert.equal(components[0].data.custom_id, "party:close_reason:7");

  const modal = buildRecruitmentCloseReasonModal(7).toJSON();
  assert.equal(modal.custom_id, "party:close_reason_modal:7");
  assert.equal(modal.title, "마감 사유 전달");
  assert.equal(modal.components[0].components[0].custom_id, "reason");
  assert.equal(modal.components[0].components[0].label, "마감 사유");
});
