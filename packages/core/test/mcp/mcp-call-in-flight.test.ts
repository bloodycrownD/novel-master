import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getNovelMasterTestContext, novelMasterTestFixture } from "../helpers/novel-master-fixture.js";
import { freshCore, registerInternalRow } from "../helpers/fresh-core.js";
import { Result } from "../../src/api/common/errors/result.js";
import { Cancelled, Completed, type Outcome } from "../../src/api/common/errors/outcome.js";
import { McpServer } from "../../src/api/model/mcp/mcp-server.js";
import type { McpManager } from "../../src/internal/domain/manager/mcp/mcp.manager.js";

novelMasterTestFixture();

const TIMEOUT = { timeout: 10_000 };

const server = new McpServer("srv", "", true, "http", "https://srv.example.com/mcp", "none", null, { timeoutMs: 120_000 }, {}, 100, 100);

type ProtocolResult = Outcome<{ readonly sessionId: string | null; readonly value: unknown }>;

interface StubState {
    /** 协议请求被按下的次数。 */
    aborted: number;
    /** 协议层收到请求时落定；挂起模式下等它之后再按下才有意义。 */
    started: Promise<void>;
}

/**
 * 协议层假件：`hang` 为真时请求一直不落定，直到被按下才交「已取消」；
 * 为假时立刻交一段文本结果。要在建好核心之后登记（freshCore 会清行缓存）。
 */
function stubProtocol(hang: boolean): StubState {
    const notifyStarted = Promise.withResolvers<void>();
    const state: StubState = { aborted: 0, started: notifyStarted.promise };
    registerInternalRow("mcpServerRepository", { queryByParams: async () => Result.ok([server]) } as never);
    registerInternalRow("mcpProtocolRepository", {
        callTool: (): { result: Promise<ProtocolResult>; abort(): void } => {
            if (!hang) {
                return { result: Promise.resolve(new Completed({ sessionId: null, value: { content: [{ type: "text", text: "ok" }], isError: false } })), abort: () => undefined };
            }
            let finish: ((result: ProtocolResult) => void) | null = null;
            const result = new Promise<ProtocolResult>((resolve) => {
                finish = resolve;
            });
            notifyStarted.resolve();
            return {
                result,
                abort: () => {
                    state.aborted += 1;
                    finish?.(new Cancelled("user-stop"));
                },
            };
        },
    } as never);
    return state;
}

/** 先建核心、再挂假件、再取管理器。 */
function scope(hang: boolean): { state: StubState; manager: McpManager } {
    const core = freshCore(getNovelMasterTestContext().conn);
    const state = stubProtocol(hang);
    return { state, manager: core.get("mcpManager") };
}

describe("McpManager.callTool 返回在途请求", () => {
    it("协议层完成时交回完成分支，值是协议结果的 Result", TIMEOUT, async () => {
        const { manager } = scope(false);

        const outcome = await manager.callTool("srv", "query", {}).result;

        assert.equal(outcome.kind, "completed");
        assert.equal(outcome.kind === "completed" && outcome.value.ok, true);
    });

    it("在途时按下 abort()：停掉协议请求，结果落「已取消」而不是错误", TIMEOUT, async () => {
        const { state, manager } = scope(true);

        const request = manager.callTool("srv", "query", {});
        await state.started;
        request.abort();
        const outcome = await request.result;

        assert.equal(outcome.kind, "cancelled");
        assert.equal(state.aborted, 1);
    });

    it("发起后立刻按下 abort()：协议请求一创建就被按下、不发出去，结果同样落「已取消」", TIMEOUT, async () => {
        const { state, manager } = scope(true);

        const request = manager.callTool("srv", "query", {});
        request.abort();
        const outcome = await request.result;

        assert.equal(outcome.kind, "cancelled");
        assert.equal(state.aborted, 1);
    });
});
