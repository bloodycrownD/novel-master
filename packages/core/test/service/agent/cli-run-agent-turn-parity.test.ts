/**
 * CLI ↔ runAgentTurn 行为 parity（T-R2 / T-R2-CLI / T-R2-cont）。
 *
 * 装配模板对齐 run-agent-turn.test.ts（§4.2 行化后）：服务经 CoreContainer 取行，
 * 假件逐行登记；模型请求行（旧 modelRequestService）已退役——run 走到 runner
 * 即失败，由 runUntilRunner 的 catch 吞掉，本文件只关心 runner 之前的编排面。
 */
import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Result  } from "../../../src/api/common/errors/result.js";
import { type AgentDefinition } from "../../../src/api/model/agent/agent-definition.js";
import {  Agent  } from "../../../src/api/model/agent/agent.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";
import {  UserInput  } from "../../../src/api/model/agent/user-input.js";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  SqliteProjectRepository  } from "../../../src/internal/domain/repository/project/impl/sqlite-project.repository.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../../helpers/fresh-core.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import {  SimpleEventBus  } from "@novel-master/core/common";
import { TdbcTemplate } from "../../../src/internal/infra/tdbc/logic/tdbc-template.js";

novelMasterTestFixture();


/** createSubSession 仅管理器有（门面已删）：取登记表里的 sessionManager 行（零参托管，依赖行内自取）。 */
function sessionManagerFor(): CoreSet["sessionManager"] {
    return getInternalRow("sessionManager");
}

// 模型 pin 必须是模型表里真实存在的行（queryBySession 按 savedModelId 查行，
// 查不到即 AGENT_MODEL_NOT_SET）。夹具已在内置 openai provider 下种了一个
// vendorModelId="gpt-test" 的模型行，定义统一 pin 它（ctx.seededModel.id）。
const PROJECT_MODEL_ID = () => getNovelMasterTestContext().seededModel.id;

const customDefinition: AgentDefinition = {
    name: "项目专属 Agent",
    prompts: {
        persist: [
            {
                name: "sys",
                type: "text",
                role: "assistant",
                content: "CUSTOM_PROJECT_PROMPT",
            },
        ],
        dynamic: [],
    },
    get model() { return PROJECT_MODEL_ID(); },
};

/** T-R2 用：全局层种子定义（agentService 两层清单的全局行）。 */
const globalDefinition: AgentDefinition = {
    name: "全局 Agent",
    prompts: {
        persist: [
            {
                name: "sys",
                type: "text",
                role: "assistant",
                content: "GLOBAL_PROMPT",
            },
        ],
        dynamic: [],
    },
    get model() { return PROJECT_MODEL_ID(); },
};

type TestRuntime = {
    readonly conn: ReturnType<typeof getNovelMasterTestContext>["conn"];
    readonly state: ReturnType<typeof getNovelMasterTestContext>["state"];
    readonly messages: AgentTurnDeps["messages"];
    readonly messageCheckpointManager: AgentTurnDeps["messageCheckpointManager"];
    readonly eventBus: AgentTurnDeps["eventBus"];
    readonly sessions: AgentTurnDeps["sessions"];
    readonly observed: { definition?: AgentDefinition; savedModelId?: string };
};

async function makeRuntime(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
): Promise<TestRuntime> {
    return {
        conn: ctx.conn,
        state: ctx.state,
        messages: ctx.messages as unknown as AgentTurnDeps["messages"],
        messageCheckpointManager: ctx.messageCheckpoint,
        eventBus: new SimpleEventBus(),
        sessions: sessionManagerFor(),
        observed: {},
    };
}

async function runUntilRunner(
    runtime: TestRuntime,
    scope: { projectId: string; sessionId: string },
    content: string,
): Promise<TestRuntime["observed"]> {
    try {
        unwrap(await turnService(runtime).run(scope.sessionId, new UserInput(content)));
    } catch {
        // runner deps stubbed；definition / flush 已在 runner 之前完成
    }
    return runtime.observed;
}

/** di 测试改道：假件逐行登记进一代新登记表（freshCore 每调一次新建一代，register 只盖同名、不清别的行缓存），
 * 再取 agentTurn 行；服务实现经取值属性从 CoreContainer 取件，假件随行生效。
 * sessionManager 行不覆盖：resolve 链读的是真会话行的 agentConfig（用例内
 * updateByParams 种入）——覆盖假行会污染后续用例经 fixture 门面建的会话。 */
function turnService(runtime: TestRuntime) {
    const core = freshCore(runtime.conn);
    registerInternalRow("persistentStateService", runtime.state);
    registerInternalRow("sessionRuntimeService", runtime.sessions as unknown as CoreSet["sessionRuntimeService"]);
    registerInternalRow("messageRuntimeService", runtime.messages as unknown as CoreSet["messageRuntimeService"]);
    registerInternalRow("messageCheckpointManager", runtime.messageCheckpointManager as unknown as CoreSet["messageCheckpointManager"]);
    registerInternalRow("eventBus", runtime.eventBus);
    registerInternalRow("vfsManager", getInternalRow("vfsManager") as unknown as CoreSet["vfsManager"]);
    // 运行器桩：捕获解析后的 definition / savedModelId（旧 onAfterResolveModel 回调位点现由 runner 入参承载）。
    registerInternalRow("agentRunner", {
        run: (input: { definition: AgentDefinition; savedModelId: string }) => {
            runtime.observed.definition = input.definition;
            runtime.observed.savedModelId = input.savedModelId;
            return {
                result: Promise.resolve(Result.ok({ stepsExecuted: 0, finished: true, stopReason: "completed" as const, rounds: [] })),
                abort: () => {},
            };
        },
    } as unknown as CoreSet["agentRunner"]);
    return core.get("agentTurnService");
}

describe("cli-run-agent-turn parity", () => {
    it("T-R2：项目智能体已下线，agent 解析走会话级 agentId（session 分支）", async () => {
        const ctx = getNovelMasterTestContext();
        // 全局层种子走现行 agentService 两层清单（旧 agentRegistryManager 行已退役）：
        // 在则 update、不在则 insert，等价旧 upsert 的幂等覆盖。
        const agentService = freshCore(ctx.conn).get("agentService");
        const agent = new Agent("global-agent", "global", null, 0, "", Result.ok(globalDefinition));
        const existing = unwrap(await agentService.queryByParams({ layer: "global", id: "global-agent" }));
        if (existing.length > 0) {
            unwrap(await agentService.updateByParams({ layer: "global", id: "global-agent" }, agent));
        } else {
            unwrap(await agentService.insert(agent));
        }
        await ctx.state.setCurrentAgentId("global-agent");
        await ctx.state.setCurrentModelId(ctx.seededModel.id);

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        // 旧库残留 custom 配置——resolve 应忽略，走 session.agentId。
        // 项目智能体服务口已删（裁定一）：setup 直写仓储 JSON 种一行残留配置，断言意图不变（resolve 忽略它）。
        unwrap(await new SqliteProjectRepository(new TdbcTemplate(ctx.conn)).updateById(project.id, { agentConfigJson: JSON.stringify({ mode: "custom", definition: customDefinition }), updatedAtMs: Date.now() }));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S1" }));
        // 会话级智能体绑定的现行写口：updateByParams 按摊平字段改列（agentConfig 读口/写口均已退役）。
        unwrap(await ctx.sessions.updateByParams({ id: session.id, agentId: "global-agent" }));
        const runtime = await makeRuntime(ctx);

        const captured = await runUntilRunner(
            runtime,
            { projectId: project.id, sessionId: session.id },
            "hello",
        );

        assert.ok(captured.definition != null);
        // 走 session 级 global-agent，不是项目专属 customDefinition。
        assert.equal(captured.definition.name, "全局 Agent");
        assert.equal(captured.definition.prompts.persist[0]?.content, "GLOBAL_PROMPT");
    });

    it("T-R2：空续跑 + 已执行 VFS 写后 transcript 顺序不变（无 ops 注入，E-core）", async () => {
        const ctx = getNovelMasterTestContext();
        await ctx.state.setCurrentModelId(ctx.seededModel.id);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const runtime = await makeRuntime(ctx);
        // 会话通道已删：用户改文件直接调文件树服务（保存走 VfsService.save），用例内直接写一次。
        unwrap(await freshCore(ctx.conn).get("vfsService").save("/parity.md", "content"));

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("模型回复")).build()));
        const originalUser = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("用户续跑")).build()));

        await runUntilRunner(
            runtime,
            { projectId: project.id, sessionId: session.id },
            "",
        );

        const listed = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(listed.length, 2);
        assert.equal(listed[0]!.role, "assistant");
        assert.equal(listed[1]!.role, "user");
        // user_vfs_action 元数据通道已随 MessageMetadata 读取组件整体退役（src 无此概念），
        // 「不注入 VFS 动作行」由结构保证，原读取断言删除。
        // user ops 拆除：末条 user 原样保留，不再重排、不注入 user_ops 附件
        assert.equal(listed[1]!.id, originalUser.id);
        assert.equal(
            (listed[1]!.attachments ?? []).some((a) => a.source === "user_ops"),
            false,
        );
    });

    it("T-R2-cont：visible 末条 user 空续跑不 append 新 user", async () => {
        const ctx = getNovelMasterTestContext();
        await ctx.state.setCurrentModelId(ctx.seededModel.id);
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("已有 user")).build()));
        const before = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(before.length, 1);

        const runtime = await makeRuntime(ctx);
        await runUntilRunner(
            runtime,
            { projectId: project.id, sessionId: session.id },
            "",
        );

        const after = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(after.length, 1);
        const tailText = after[0]!.content[0];
        assert.equal(tailText?.type === "text" ? tailText.text : "", "已有 user");
    });
});