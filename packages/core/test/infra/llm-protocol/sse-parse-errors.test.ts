import assert from "node:assert/strict";
import type { HttpRequest } from "../../../src/api/common/net/http-request.js";
import {  afterEach, describe, it  } from "node:test";
import {  AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import { Result } from "../../../src/api/common/errors/result.js";
import { Completed, type Outcome } from "../../../src/api/common/errors/outcome.js";
import {  SseMalformedLineTracker  } from "../../../src/internal/domain/component/llm/sse-malformed-line.tracker.js";
import { OpenaiProtocolRepository } from "../../../src/internal/domain/repository/llm-protocol/impl/openai/openai-protocol.repository.js";
import type { LlmChatResult } from "../../../src/api/model/llm/index.js";
import { LogFactory } from "@novel-master/core/common";
import type { LogRecord } from "@novel-master/core/common";
import { ensureCoreContainerBound, registerInternalRow } from "../../helpers/fresh-core.js";
import { collectStreamEvents } from "../../helpers/stream-request.js";

/** 捕获 sink：返回 records 与还原函数（finally 恢复，防污染同文件后续用例）。 */
function captureLogs(): { readonly records: LogRecord[]; restore(): void } {
    const records: LogRecord[] = [];
    LogFactory.setDefaultSink({ write: (record) => records.push(record) });
    return { records, restore: LogFactory.restoreDefaultSink };
}

/** 用假 HTTP 客户端驱动真实仓储的流式路径：抓住 onChunk 手动喂片，手动让流正常结束，取回最终 outcome。 */
async function driveOpenaiStream(chunks: readonly string[]): Promise<Outcome<LlmChatResult>> {
    let resolve!: (outcome: Outcome<Result<void, Error>>) => void;
    let emitChunk!: (chunk: string) => void;
    const http = {
        startPostSse: (_request: HttpRequest, onChunk: (chunk: string) => void) => {
            emitChunk = onChunk;
            const result: Promise<Outcome<Result<void, Error>>> = new Promise((r) => { resolve = r; });
            return { result, abort: () => {} };
        },
    };
    ensureCoreContainerBound();
    registerInternalRow("llmHttpClient", http as never);
    const repository = new OpenaiProtocolRepository();
    const request = repository.streamChat({ baseUrl: "https://x/v1", apiKey: "k", vendorModelId: "m", history: [] });
    const events = collectStreamEvents(request);
    for (const chunk of chunks) {
        emitChunk(chunk);
    }
    resolve(new Completed(Result.ok(undefined)));
    const outcome = await request.result;
    await events;
    return outcome;
}

describe("sse-parse-errors", () => {
    const envBackup = { ...process.env };

    afterEach(() => {
        process.env = { ...envBackup };
    });

    it("SSE-MAL-03: debug env 关闭时不 warn", () => {
        delete process.env.NM_DEBUG_LLM_SSE;
        delete process.env.NM_DEBUG_LLM_FETCH;
        const logs = captureLogs();
        try {
            const diag = { malformedLineCount: 0 };
            SseMalformedLineTracker.recordMalformedLine(diag, "{bad");
            assert.equal(diag.malformedLineCount, 1);
            assert.equal(logs.records.length, 0);
        } finally {
            logs.restore();
        }
    });

    it("SSE-MAL-03: NM_DEBUG_LLM_SSE=1 时输出 warn", () => {
        process.env.NM_DEBUG_LLM_SSE = "1";
        const logs = captureLogs();
        try {
            SseMalformedLineTracker.recordMalformedLine({ malformedLineCount: 0 }, "{bad-json");
            assert.equal(logs.records.length, 1);
            assert.equal(logs.records[0]!.level, "warn");
            assert.equal(logs.records[0]!.scope, "llm.sse-parse");
            assert.match(logs.records[0]!.message, /malformed JSON line/);
            // 畸形行是正文：detail 已压成 {chars, hash}，不落原文。
            assert.ok(!JSON.stringify(logs.records[0]!.detail).includes("bad-json"));
        } finally {
            logs.restore();
        }
    });

    it("零 block 且有畸形行时报 MALFORMED_SSE（返回值通道）", async () => {
        // 两条坏行；第二条切成两片喂，顺带覆盖半行拼接。
        const outcome = await driveOpenaiStream(["data: {bad\n\n", "data: {bad-2", "\n\n"]);
        assert.equal(outcome.kind, "failed");
        if (outcome.kind === "failed") {
            assert.ok(AppErrorOps.is(outcome.error, "PROVIDER_MALFORMED_SSE"));
            assert.match(outcome.error.message, /malformed SSE line/);
        }
    });
});