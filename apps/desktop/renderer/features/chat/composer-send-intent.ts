/**
 * 发送门闩判定的 renderer 侧本地件：`ComposerSendPolicy.evaluate` 已收进核心
 * `ChatAttachmentScanService.evaluateSendIntent`，经 §2.3 sendIntent 端点
 * （nm:messages/sendIntent）触达；此处保留无模型判定（展示态分支）。
 */
import { coreT } from "@shared/logic/core-i18n";

/**
 * 无模型判定（模型开关 spec §5.3）：三种 label 形态按「无模型」处理——未选择
 * （no_model_selected）、未配置（"—"）、模型不存在（占位「（模型不存在）」；
 * PromptAgentMetaResponse 无 exists 字段，占位 label 字符串比对是既定口径）。
 * 「已关闭」不在此列：label 正常、可输入可发送，运行时才报错。
 */
export function isNoModelLabel(label: string): boolean {
    return label === coreT({key: "ui.chat.no_model_selected"}) || label === "—" || label === coreT({key: "ui.provider.model_missing"});
}
