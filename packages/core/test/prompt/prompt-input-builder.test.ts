import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PromptInputBuilder } from "../../src/internal/domain/component/prompt/prompt-input.builder.js";
import type { PromptInputSource, SessionPromptInput } from "../../src/internal/domain/component/prompt/prompt-input.builder.js";
import { InFlightRequest, type InFlightRequest as InFlightRequestType } from "../../src/api/common/cancel/in-flight-request.js";
import { AppError } from "../../src/api/common/errors/app-error.js";
import { Cancelled, Completed, type Outcome } from "../../src/api/common/errors/outcome.js";
import { Result } from "../../src/api/common/errors/result.js";
import { agentDefinitionSchema } from "../../src/api/model/agent/agent-definition.schema.js";
import type { AgentPromptLayout } from "../../src/api/model/prompt/agent-prompt-layout.js";
import type { LlmRequestContent } from "../../src/api/model/llm/index.js";
import type { PromptRenderContext } from "../../src/api/model/prompt/prompt-render-context.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { userMessage } from "../helpers/user-message.js";

/** 等拼装的在途请求落完成分支，再解出里面的产物。 */
function builtOk(outcome: Outcome<Result<SessionPromptInput, AppError>>): SessionPromptInput {
    assert.equal(outcome.kind, "completed");
    return unwrap(unwrap(outcome));
}

/** 手搓一个「过一会儿才交还给定结果」的在途请求：没有检查点，abort() 对它无效。 */
function delayed<T>(outcome: Outcome<T>, ms: number): InFlightRequestType<T> {
    const result: Promise<Outcome<T>> = new Promise((resolve) => setTimeout(() => resolve(outcome), ms));
    return { result, abort: () => {} };
}

/** 手搓一个「一直等着、被按停才交还中断」的在途请求：模拟有检查点的活。 */
function pendingUntilAborted<T>(): InFlightRequestType<T> {
    let stop = (): void => {};
    const result: Promise<Outcome<T>> = new Promise((resolve) => {
        stop = () => resolve(new Cancelled("user-stop"));
    });
    return { result, abort: () => stop() };
}

function layout(): AgentPromptLayout {
    return unwrap(agentDefinitionSchema.decode({ schemaVersion: 1, name: "a", description: "d", prompts: {} })).prompts;
}

/** 手搓一份取值函数：记下调用顺序；渲染器只回传收到的上下文与步序号。 */
function rig(overrides: Partial<PromptInputSource> = {}, withFiletree = false) {
    const calls: string[] = [];
    let seenContext: PromptRenderContext | undefined;
    let seenStep = -1;
    const record = <T>(name: string, value: T) => {
        calls.push(name);
        return InFlightRequest.completed(Result.ok(value));
    };
    const source: PromptInputSource = {
        getNow: () => {
            calls.push("getNow");
            return new Date(0);
        },
        getWorkplace: () => record("getWorkplace", { workplaceDisplay: "<system-load name=\"workplace\">\n设定集\n</system-load>", files: [], fingerprint: "fp-hand" }),
        getMessages: () => record("getMessages", [userMessage("hi builder")]),
        getTools: () => {
            calls.push("getTools");
            return [{ name: "tool-a", description: "d", inputSchema: { type: "object" as const } }];
        },
        getFiletree: () => record("getFiletree", "(tree)"),
        ...overrides,
    };
    const base = layout();
    return {
        calls,
        source,
        params: {
            layout: withFiletree ? { ...base, customAttach: "文件树：\n$filetree" } : base,
            source,
            render: async (_layout: AgentPromptLayout, renderContext: PromptRenderContext, options: { readonly agentStepIndex: number }): Promise<Result<LlmRequestContent, AppError>> => {
                seenContext = renderContext;
                seenStep = options.agentStepIndex;
                return Result.ok({ system: "sys", messages: renderContext.messages });
            },
            agentStepIndex: 3,
        },
        seen: () => ({ context: seenContext, step: seenStep }),
    };
}

describe("PromptInputBuilder（只拼接）", () => {
    it("按需调用取值函数：工作区 → 消息 → 时间 → 工具；布局没用到 $filetree 就不取文件树；工具挂到输入上", async () => {
        const r = rig();

        const built = builtOk(await PromptInputBuilder.build(r.params).result);

        assert.deepEqual(r.calls, ["getWorkplace", "getMessages", "getNow", "getTools"]);
        assert.equal(built.renderContext.workplaceDisplay, "<system-load name=\"workplace\">\n设定集\n</system-load>");
        assert.equal(built.renderContext.workplaceFingerprint, "fp-hand");
        assert.equal(built.renderContext.filetree, undefined);
        assert.equal(built.renderContext.now?.getTime(), 0);
        assert.deepEqual(built.input, { system: "sys", messages: r.seen().context?.messages, tools: [{ name: "tool-a", description: "d", inputSchema: { type: "object" } }] });
        assert.equal(r.seen().step, 3);
        assert.equal(built.renderContext.workplaceFingerprint, "fp-hand");
        assert.deepEqual(built.renderContext.workplaceFiles, []);
        assert.equal(r.seen().context, built.renderContext);
    });

    it("布局用到 $filetree 才取文件树，取到的进渲染上下文", async () => {
        const r = rig({}, true);

        const built = builtOk(await PromptInputBuilder.build(r.params).result);

        assert.deepEqual(r.calls, ["getWorkplace", "getFiletree", "getMessages", "getNow", "getTools"]);
        assert.equal(built.renderContext.filetree, "(tree)");
    });

    it("没有工具时输入不带 tools 栏", async () => {
        const r = rig({ getTools: () => [] });

        const built = builtOk(await PromptInputBuilder.build(r.params).result);

        assert.equal("tools" in built.input, false);
    });

    it("usesFiletree：附加信息或任一动态块里写了才要", () => {
        const base = layout();
        assert.equal(PromptInputBuilder.usesFiletree(base), false);
        assert.equal(PromptInputBuilder.usesFiletree({ ...base, customAttach: "看 $filetree" }), true);
        assert.equal(PromptInputBuilder.usesFiletree({ ...base, dynamic: [{ role: "user", content: "$filetree 在这" }] }), true);
    });

    it("取值函数失败：拼装结果落完成分支里的 err，后面的取值函数不再调用", async () => {
        const r = rig({ getWorkplace: () => InFlightRequest.completed(Result.err(new AppError("CHAT_NOT_FOUND", { detail: "no workplace" }))) });

        const outcome = await PromptInputBuilder.build(r.params).result;

        assert.equal(outcome.kind, "completed");
        assert.equal(unwrap(outcome).ok, false);
        assert.equal(unwrap(outcome).error.key, "CHAT_NOT_FOUND");
        assert.deepEqual(r.calls, []);
    });

    it("取值函数被取消：拼装结果落「已取消」，后面的取值函数不再调用", async () => {
        const r = rig({ getMessages: () => delayed(new Cancelled("user-stop"), 20) });

        const outcome = await PromptInputBuilder.build(r.params).result;

        assert.equal(outcome.kind, "cancelled");
        assert.deepEqual(r.calls, ["getWorkplace"]);
    });

    it("起工前被按停：结果落「已取消」且不被改写，取值函数一个都不调", async () => {
        const r = rig({ getMessages: () => delayed(new Completed(Result.ok([userMessage("late")])), 40) });
        const request = PromptInputBuilder.build(r.params);
        request.abort();

        const outcome = await request.result;
        assert.equal(outcome.kind, "cancelled");
        assert.equal(await request.result, outcome);
        assert.deepEqual(r.calls, []);
    });

    it("跑到一半被按停：停止转交给正在跑的取值函数，它停下后拼装落「已取消」", async () => {
        const r = rig({ getWorkplace: pendingUntilAborted });
        const request = PromptInputBuilder.build(r.params);
        await new Promise((resolve) => setTimeout(resolve, 5));
        request.abort();

        const outcome = await request.result;
        assert.equal(outcome.kind, "cancelled");
        assert.deepEqual(r.calls, []);
    });

    it("取值函数自己停不了、按停后仍交回了结果：本侧已按停就不放行，拼装落「已取消」", async () => {
        const r = rig({ getMessages: () => delayed(new Completed(Result.ok([userMessage("late")])), 20) });
        const request = PromptInputBuilder.build(r.params);
        await new Promise((resolve) => setTimeout(resolve, 5));
        request.abort();

        const outcome = await request.result;
        assert.equal(outcome.kind, "cancelled");
    });

    it("拼装完成后再 abort() 没有效果", async () => {
        const r = rig();
        const request = PromptInputBuilder.build(r.params);
        const outcome = await request.result;
        request.abort();

        assert.equal(outcome.kind, "completed");
        assert.equal(builtOk(outcome).input.messages.length, 1);
    });
});
