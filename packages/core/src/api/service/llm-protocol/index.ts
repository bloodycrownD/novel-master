/**
 * 大模型协议服务出口（`@novel-master/core/service/llm-protocol`）：只转出端口
 * 类型（LlmProtocolService 端口与 LlmChatRequest 请求形状），不转出任何实现类
 * ——三个协议实现与分派口登记成登记表内部行，应用端经 `@novel-master/core/registry`
 * 取端口使用；协议数据类型（协议种类 / 流事件 / 结果）走 `@novel-master/core/model/llm`。
 *
 * @module api/service/llm-protocol
 */

export type { LlmChatRequest, LlmProtocolService } from "./port/llm-protocol.port.js";
