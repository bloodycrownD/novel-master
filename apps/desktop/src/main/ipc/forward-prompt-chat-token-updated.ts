/**
 * 将 run 终态后补推的 token 占用读数推送给 renderer。
 *
 * 与 {@link WorkspaceMutatedForwarder} 同范式：main 是唯一的取数方，
 * renderer 只订阅。run 终态事件触发时补推一拍现值，覆盖手动压缩/置位/回滚
 * 这类一次性动作之后没有下一次读取的窗口；推送的 stats 见
 * {@link PromptChatTokenUpdatedPayload}。
 */
import { IPC_CHANNELS, type PromptChatTokenUpdatedPayload } from "../../../shared/ipc-types.js";
import { EventForwarder } from "./event-forwarder.js";

/** 与 workspaceMutated / composer 建议共用同一窗口解析器；notify 推送某会话的占用读数。 */
export const PromptChatTokenUpdatedForwarder = EventForwarder.create<PromptChatTokenUpdatedPayload>(IPC_CHANNELS.PROMPT_CHAT_TOKEN_UPDATED);
