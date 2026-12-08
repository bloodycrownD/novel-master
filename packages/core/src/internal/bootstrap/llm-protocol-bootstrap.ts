/**
 * LLM 协议栈的启动期宿主注册钩子（根出口转出，ZlibAccelerator 同位——layer-exports
 * plan §0.3「启动入口与启动期宿主注册钩子 → 包根 `.`」）：宿主在启动装配期把平台
 * fetch 注入协议适配器登记处。登记处本体（`Registry`）收归 core 内部，不经
 * `driver/llm-protocol` 转出——11 个驱动包对它零引用，driver 出口不挂宿主注册钩子。
 *
 * 未注入（CLI / 测试默认）时适配器按 `globalThis.fetch` 惰性装配，现行为零变化。
 *
 * @module bootstrap/llm-protocol-bootstrap
 */

import { Registry } from "@/internal/domain/repo/llm/registry.js";

/** nm-style: 该成员引用是出口通道契约（宿主只拿注入这一个动作，拿不到 getProtocolAdapter / clearProtocolAdapters），非同义别名。 */
export const LlmProtocolBootstrap = {
    configureLlmFetch: Registry.configureLlmFetch,
} as const;
