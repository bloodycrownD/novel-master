import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
/**
 * LLM 流式超时——服务层映射测试（driver-system 整改）：transport 超时错误经
 * anthropic protocol service rethrow，不吞成 partial 正常完成。
 *
 * 用例自 packages/core/test/infra/llm-protocol/llm-stream-timeout.test.ts（已随旧
 * 传输本体退役删除）的「adapter 层」用例照搬，断言逐字不改；构造方式随链路改道
 * 调整——原构造经 LlmSseTransport 的公共层壳映射超时（登记挂起式假 HttpTransport，
 * 测试侧 fake.emit(首帧) + fake.reject(超时错误) 驱动）；整改后超时映射跟传输实现
 * 走（拍板），登记的传输即带超时外壳的实现本体：
 * - 用测试夹具 FetchTransportForTests 作代理登记（postSse 委派 + 注入 fetchFn，
 *   与 anthropic-partial-stream.test.ts 同款构造）；
 * - fetchFn 的响应体流先投首帧、再以超时错误 reject（fetch 层等价于 emit + reject；
 *   enqueue 须已被读循环消费完才 error——error 会清空未消费队列，先 error 会把
 *   分级判成 first-chunk）。
 *
 * 原文件锁的行为（继续生效）：
 * - service 层：transport 超时错误经 anthropic service rethrow，不吞成 partial 正常完成；
 * - 首帧正常投递后 transport 抛超时错误 → 传输外壳按已有数据判 idle 分级。
 *
 * @module test/infra/llm-protocol/llm-protocol-service-timeout
 */

import assert from "node:assert/strict";
import {  describe, it, afterEach  } from "node:test";
import {  AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import {  AnthropicProtocolRepository  } from "../../../src/internal/domain/repository/llm-protocol/impl/anthropic/anthropic-protocol.repository.js";
import {  DefaultLlmHttpClient  } from "../../../src/internal/infra/http/llm-http-client.js";
import { FetchTransportForTests } from "../../helpers/fetch-transport.js";
import { TransportRegistry } from "../../../src/api/driver/transport.js";
import { userMessage } from "../../helpers/user-message.js";
import { collectStreamEvents } from "../../helpers/stream-request.js";

/** 等待微任务/nextTick 链排空（fetch 读循环的 noteActivity 需要跑完）。 */
async function settleAsync(): Promise<void> {
    await new Promise<void>((resolve) => {
        process.nextTick(() => {
            process.nextTick(resolve);
        });
    });
}

/** 契约形态之一：name 标记的超时错误（wrapper 推荐，对齐 native LlmSseTimeoutError）。 */
function nameTimeoutError(): Error {
    const err = new Error("LlmSseError: callTimeout elapsed");
    err.name = "LlmSseTimeoutError";
    return err;
}

afterEach(() => {
    TransportRegistry.clear();
});

describe("llm-protocol-service-timeout（driver-system：超时映射跟传输实现走）", () => {
    it("service 层: transport 超时错误经 anthropic service rethrow，不吞成 partial 正常完成", async () => {
        // 触发方式：登记的传输是带超时外壳的实现本体（夹具代理，postSse 委派
        // FetchTransportForTests 并注入 fetchFn），服务的流式路径经
        // TransportRegistry.get() 取传输——「service 不吞超时」的意图不丢。
        // fetch 层抛超时错误（旧版安装包 Kotlin 默认 600s 的契约形态）。
        const bodyControl = { error: (_error: unknown): void => {} };
        const fetchFn = async (): Promise<Response> => {
            const body = new ReadableStream<Uint8Array>({
                start(controller) {
                    // 首帧先投（外壳按已有数据判 idle 分级），error 句柄留给测试侧。
                    controller.enqueue(new TextEncoder().encode('data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Par"}}\n\n'));
                    bodyControl.error = (error: unknown) => controller.error(error);
                },
            });
            return new Response(body, {
                status: 200,
                headers: { "Content-Type": "text/event-stream" },
            });
        };
        TransportRegistry.register({ name: "test", fetch: fetchFn as typeof fetch, postSse: (p) => FetchTransportForTests.postSse({ ...p, fetchFn: fetchFn as typeof globalThis.fetch }) });

        ensureCoreContainerBound();
        registerInternalRow("llmHttpClient", new DefaultLlmHttpClient());
        const service = new AnthropicProtocolRepository();
        const request = service.streamChat({
            baseUrl: "https://api.anthropic.com",
            apiKey: "key",
            vendorModelId: "claude",
            history: [userMessage("hi")],
        });
        const events = collectStreamEvents(request);
        await settleAsync();

        // 首帧正常投递后 transport 抛超时错误 → 外壳按已有数据判 idle 分级
        bodyControl.error(nameTimeoutError());

        const outcome = await request.result;
        await events;
        assert.equal(outcome.kind, "failed");
        if (outcome.kind === "failed") {
            assert.ok(
                AppErrorOps.is(outcome.error, "PROVIDER_STREAM_TIMEOUT"),
                `应 rethrow 超时错误，实际：${String(outcome.error)}`,
            );
            assert.equal(outcome.error.details?.phase, "idle");
            assert.equal(outcome.error.details?.timeoutMs, undefined);
        }
    });
});
