/**
 * Desktop Composer 发送门闩：正文 `@` / 状态投影（T-CR3 / T-ATD*）。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { CoreServices } from "@novel-master/core/registry";

// 对象装配改道：ChatAttachmentScanService 模块级单例出口已删（方案「行名」表），行名 chatAttachmentScan（常驻行），经登记表取。
const ChatAttachmentScanService = CoreServices.get("chatAttachmentScanService");
import { isNoModelLabel } from "@/features/chat/composer-send-intent";
import { coreT } from "@shared/logic/core-i18n";

test("T-CR3: 空输入 + 无 resume → 不可发；attachOnly 恒空", () => {
    const intent = ChatAttachmentScanService.evaluateSendIntent({
        text: "",
        canResumeWithoutInput: false,
        hasModel: true,
    });
    assert.equal(intent.sendDisabled, true);
    assert.equal(intent.hasSendable, false);
    assert.equal(intent.allowResumeWithoutInput, false);
    assert.equal(intent.attachOnly.length, 0);
});

test("T-ATD*: 正文含 @path 可发；attachOnly 恒空", () => {
    const intent = ChatAttachmentScanService.evaluateSendIntent({
        text: "见 @/a.md",
        canResumeWithoutInput: true,
        hasModel: true,
    });
    assert.equal(intent.sendDisabled, false);
    assert.equal(intent.attachOnly.length, 0);
    assert.equal(intent.hasSendable, true);
});

test("空输入 + 不可 resume → 禁用发送", () => {
    const intent = ChatAttachmentScanService.evaluateSendIntent({
        text: "",
        canResumeWithoutInput: false,
        hasModel: true,
    });
    assert.equal(intent.sendDisabled, true);
    assert.equal(intent.hasSendable, false);
});

test("T-AN4: 仅 hasAnnotateDrafts → 可发；intent 须透传", () => {
    const without = ChatAttachmentScanService.evaluateSendIntent({
        text: "",
        canResumeWithoutInput: false,
        hasModel: true,
    });
    assert.equal(without.hasSendable, false);
    assert.equal(without.sendDisabled, true);

    const withAnnotate = ChatAttachmentScanService.evaluateSendIntent({
        text: "",
        canResumeWithoutInput: false,
        hasAnnotateDrafts: true,
        hasModel: true,
    });
    assert.equal(withAnnotate.hasSendable, true);
    assert.equal(withAnnotate.sendDisabled, false);
    assert.equal(withAnnotate.allowResumeWithoutInput, false);
});

// 模型开关 spec §5.3/§5.7（裁定 B）：占位 label 进无模型分支；「已关闭」不算无模型。
test("无模型判定：未选择 / 未配置 / 模型不存在占位 → 无模型", () => {
    assert.equal(isNoModelLabel(coreT({key: "ui.chat.no_model_selected"})), true);
    assert.equal(isNoModelLabel("—"), true);
    assert.equal(isNoModelLabel(coreT({key: "ui.provider.model_missing"})), true);
});

test("无模型判定：模型已关闭（label 正常）→ 可输入可发送，不进无模型分支", () => {
    assert.equal(isNoModelLabel("服务商A/某模型"), false);
});
