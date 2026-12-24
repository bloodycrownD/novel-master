import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessageDto, SkillToolRef } from "@shared/ipc-types";
import { USER_VFS_TURN_ACK_TEXT } from "../../../packages/core/dist/internal/domain/component/chat/vfs-turn/user-vfs-turn-view.builder.js";

/** 测试夹具：VFS action XML 的落库包裹（与生产 wrapActions 同形；生产面已撤，仅测试构造用）。 */
const wrapActions = (actionsXml: string): string => `<system-message>\n${actionsXml.trim()}\n</system-message>`;
import {
    buildChatListItems,
    isTurnToolExecuting,
    type ToolCallView,
} from "@/features/chat/message-blocks";
import { CoreServices } from "@novel-master/core/registry";

// 对象装配改道：ChatParts 模块级单例出口已删（方案「行名」表），行名 chatParts（常驻行），经登记表取。
const ChatParts = CoreServices.get("chatPartsService");

/**
 * 原 renderer 转手函数的行为锁辅助：生产侧 vfsToolFilePath/skillToolRef 已收进
 * 核心 ChatPartsService（toolCardPath/fromInput，ToolCallCard 经端点异步消费），
 * 测试断言原样保留，调用改指 core 单源（meta 透传优先的顺序规则同旧实现）。
 */
function vfsToolFilePath(tool: ToolCallView): string | undefined {
    return ChatParts.toolCardPath(tool.name, tool.input);
}

function skillToolRef(tool: ToolCallView, projectId?: string): SkillToolRef | undefined {
    return ChatParts.fromInput(tool.name, tool.input, projectId);
}

function assistantWithTool(id: string, seq: number): ChatMessageDto {
    return {
        id,
        sessionId: "s1",
        seq,
        role: "assistant",
        hidden: false,
        createdAtMs: seq,
        bodyText: "",
        contentBlocks: [
            { type: "tool_use", id: "tu1", name: "read", input: { path: "/a.md" } },
        ],
    };
}

test("T13: 工具卡执行中仅绑 agentRunning（agentActive），与 uiRunning 分离", () => {
    const assistant = assistantWithTool("a1", 1);
    assert.equal(isTurnToolExecuting(assistant, [assistant], true), true);
    assert.equal(isTurnToolExecuting(assistant, [assistant], false), false);
});

test("T-ARP-U1：tu1 success + tu2 unpaired + runUiStopped → tu1 success、tu2 error", () => {
    const assistant: ChatMessageDto = {
        id: "a1",
        sessionId: "s1",
        seq: 1,
        role: "assistant",
        hidden: false,
        createdAtMs: 1,
        bodyText: "",
        contentBlocks: [
            { type: "tool_use", id: "tu1", name: "read", input: { path: "/a.md" } },
            { type: "tool_use", id: "tu2", name: "list", input: {} },
        ],
    };
    const userResult: ChatMessageDto = {
        id: "u1",
        sessionId: "s1",
        seq: 2,
        role: "user",
        hidden: false,
        createdAtMs: 2,
        bodyText: "",
        contentBlocks: [
            { type: "tool_result", toolUseId: "tu1", tool: "read", ok: true, text: "ok" },
        ],
    };
    const items = buildChatListItems([assistant, userResult], {
        agentRunning: true,
        runUiStopped: true,
    });
    assert.equal(items.length, 1);
    if (items[0]?.kind === "message") {
        assert.equal(items[0].tools.length, 2);
        const byId = new Map(items[0].tools.map((tool) => [tool.toolUseId, tool]));
        assert.equal(byId.get("tu1")?.status, "success");
        assert.equal(byId.get("tu2")?.status, "error");
    }
});

test("T-ARP-U2：无 result 且 agent 未跑时工具卡标失败", () => {
    const assistant = assistantWithTool("a1", 1);
    const items = buildChatListItems([assistant], { agentRunning: false });
    assert.equal(items.length, 1);
    if (items[0]?.kind === "message") {
        assert.equal(items[0].tools.length, 1);
        assert.equal(items[0].tools[0]?.status, "error");
    }
});

test("T-ARP-U2：runUiStopped 时 unpaired 工具标失败（即使 agentRunning）", () => {
    const assistant = assistantWithTool("a1", 1);
    const items = buildChatListItems([assistant], {
        agentRunning: true,
        runUiStopped: true,
    });
    if (items[0]?.kind === "message") {
        assert.equal(items[0].tools[0]?.status, "error");
    }
});

test("agentRunning 时当前未完成回合工具卡为 pending", () => {
    const assistant = assistantWithTool("a1", 1);
    const items = buildChatListItems([assistant], { agentRunning: true });
    if (items[0]?.kind === "message") {
        assert.equal(items[0].tools[0]?.status, "pending");
    }
});

test("vfsToolFilePath：read/write/edit 与 vfs.* 前缀返回绝对路径", () => {
    assert.equal(
        vfsToolFilePath({
            toolUseId: "t1",
            name: "read",
            input: { path: "/notes/ch1.md" },
            status: "success",
        }),
        "/notes/ch1.md",
    );
    assert.equal(
        vfsToolFilePath({
            toolUseId: "t2",
            name: "write",
            input: { path: "/drafts/a.md" },
            status: "success",
        }),
        "/drafts/a.md",
    );
    assert.equal(
        vfsToolFilePath({
            toolUseId: "t3",
            name: "edit",
            input: { path: "/续写/a.md" },
            status: "success",
        }),
        "/续写/a.md",
    );
    assert.equal(
        vfsToolFilePath({
            toolUseId: "t4",
            name: "vfs.read",
            input: { path: "/x.md" },
            status: "success",
        }),
        "/x.md",
    );
    assert.equal(
        vfsToolFilePath({
            toolUseId: "t4b",
            name: "vfs.write",
            input: { path: "/y.md" },
            status: "success",
        }),
        "/y.md",
    );
});

test("vfsToolFilePath：delete 与非文件工具返回 undefined", () => {
    assert.equal(
        vfsToolFilePath({
            toolUseId: "t5",
            name: "delete",
            input: { path: "/gone.md" },
            status: "success",
        }),
        undefined,
    );
    assert.equal(
        vfsToolFilePath({
            toolUseId: "t6",
            name: "fs",
            input: { action: "ls", path: "/" },
            status: "success",
        }),
        undefined,
    );
});

test("vfsToolFilePath：相对 path 无参照系（统一路径），不产出可打开路径", () => {
    // 「相对路径补 /」宽容入口已随统一路径退役（spec §3.6）：resolve 只收
    // 绝对路径，相对路径 normalize 失败返回 undefined。
    assert.equal(
        vfsToolFilePath({
            toolUseId: "t7",
            name: "read",
            input: { path: "relative.md" },
            status: "success",
        }),
        undefined,
    );
});

test("T-SK8：skillToolRef 输入侧解析（write 缺省 project；read 缺省域等 meta）", () => {
    // write/edit：三元组必含于 tool_use 输入，缺省域补 project 并携带会话 projectId
    assert.deepEqual(
        skillToolRef(
            {
                toolUseId: "s1",
                name: "skill",
                input: { action: "write", name: "demo", content: "x" },
                status: "success",
            },
            "proj-1",
        ),
        { domain: "project", projectId: "proj-1", name: "demo" },
    );
    // read 缺省域：输入里没带域时解析不出（read 的域由 schema 强制给出）
    assert.equal(
        skillToolRef({
            toolUseId: "s2",
            name: "skill",
            input: { action: "read", name: "demo" },
            status: "pending",
        }),
        undefined,
    );
    // list 无目标技能
    assert.equal(
        skillToolRef({
            toolUseId: "s3",
            name: "skill",
            input: { action: "list" },
            status: "success",
        }),
        undefined,
    );
});

test("T-UI2：卡片成败取 result.ok，短话/全文/子会话跳转取 tool_result DTO 字段", () => {
    const messages: ChatMessageDto[] = [
        {
            id: "a1",
            sessionId: "s1",
            seq: 1,
            role: "assistant",
            hidden: false,
            createdAtMs: 1,
            bodyText: "",
            contentBlocks: [
                { type: "tool_use", id: "tu-task", name: "task", input: { description: "调查" } },
                { type: "tool_use", id: "tu-fail", name: "read", input: { path: "/missing.md" } },
            ],
        },
        {
            id: "u1",
            sessionId: "s1",
            seq: 2,
            role: "user",
            hidden: true,
            createdAtMs: 2,
            bodyText: "",
            contentBlocks: [
                { type: "tool_result", toolUseId: "tu-task", tool: "task", ok: true, summary: "子会话完成", text: "完整输出", subagentSessionId: "sub-1" },
                { type: "tool_result", toolUseId: "tu-fail", tool: "read", ok: false, summary: "读取失败", text: "Error: 读取失败" },
            ],
        },
    ];
    const items = buildChatListItems(messages);
    const tools = items[0]?.kind === "message" ? items[0].tools : [];
    const byId = new Map(tools.map((tool) => [tool.toolUseId, tool]));
    assert.equal(byId.get("tu-task")?.status, "success");
    assert.equal(byId.get("tu-task")?.subagentSessionId, "sub-1");
    assert.equal(byId.get("tu-task")?.resultContent, "完整输出");
    assert.equal(byId.get("tu-task")?.summary, "子会话完成");
    assert.equal(byId.get("tu-fail")?.status, "error");
    assert.equal(byId.get("tu-fail")?.resultContent, "Error: 读取失败");
    assert.equal(byId.get("tu-fail")?.summary, "读取失败");
});

test("T-UI2：task 被用户停掉的结果在卡片上按失败展示，仍带子会话 id 可跳转", () => {
    const stoppedText = JSON.stringify({ text: "子代理被中断前的末条文本", subagentSessionId: "s1", stopped: true, failureReason: "用户停止" }, null, 2);
    const messages: ChatMessageDto[] = [
        {
            id: "a-stop",
            sessionId: "s1",
            seq: 1,
            role: "assistant",
            hidden: false,
            createdAtMs: 1,
            bodyText: "",
            contentBlocks: [{ type: "tool_use", id: "tu-stop", name: "task", input: { description: "调查" } }],
        },
        {
            id: "u-stop",
            sessionId: "s1",
            seq: 2,
            role: "user",
            hidden: false,
            createdAtMs: 2,
            bodyText: "",
            contentBlocks: [
                { type: "tool_result", toolUseId: "tu-stop", tool: "task", ok: false, summary: "用户停止", text: stoppedText, subagentSessionId: "s1" },
            ],
        },
    ];
    const items = buildChatListItems(messages);
    assert.equal(items.length, 1);
    if (items[0]?.kind !== "message") return;
    const tool = items[0].tools[0];
    assert.ok(tool != null);
    assert.equal(tool.status, "error");
    assert.equal(tool.summary, "用户停止");
    assert.equal(tool.subagentSessionId, "s1");
    assert.equal(tool.resultContent, stoppedText);
});

test("T-SR3：空正文 + 仅 user_ops attachments 仍进列表", () => {
    const opsOnly: ChatMessageDto = {
        id: "u-ops",
        sessionId: "s1",
        seq: 1,
        role: "user",
        hidden: false,
        createdAtMs: 1,
        bodyText: "",
        contentBlocks: [{ type: "text", text: "" }],
        attachments: [
            {
                name: "mkdir:/notes",
                source: "user_ops",
                type: "text",
                content: '<action name="mkdir">\n{"path":"/notes"}\n</action>',
                path: "/notes",
            },
        ],
    };
    const items = buildChatListItems([opsOnly]);
    assert.equal(items.length, 1);
    assert.equal(items[0]?.kind, "message");
    if (items[0]?.kind === "message") {
        assert.equal(items[0].textParts.length, 0);
        assert.equal(items[0].message.attachments?.length, 1);
        assert.equal(items[0].message.attachments?.[0]?.source, "user_ops");
    }
});

test("T-SR3：空正文 + workplace attachments 仍进列表", () => {
    const workplaceOnly: ChatMessageDto = {
        id: "u-wp",
        sessionId: "s1",
        seq: 1,
        role: "user",
        hidden: false,
        createdAtMs: 1,
        bodyText: "",
        contentBlocks: [],
        attachments: [
            {
                name: "w.md",
                source: "workplace",
                type: "text",
                content: null,
                path: "/w.md",
            },
        ],
    };
    const items = buildChatListItems([workplaceOnly]);
    assert.equal(items.length, 1);
    if (items[0]?.kind === "message") {
        assert.equal(items[0].message.attachments?.[0]?.source, "workplace");
    }
});

test("T-SR3：空正文且无 attachments 不进列表", () => {
    const empty: ChatMessageDto = {
        id: "u-empty",
        sessionId: "s1",
        seq: 1,
        role: "user",
        hidden: false,
        createdAtMs: 1,
        bodyText: "",
        contentBlocks: [{ type: "text", text: "   " }],
    };
    assert.equal(buildChatListItems([empty]).length, 0);
});

test("T-UO2x：历史 UA 两段按普通 message，无 user_vfs_turn", () => {
    const actionXml = '<action name="delete">\n{"path":"/a.md"}\n</action>';
    const messages: ChatMessageDto[] = [
        {
            id: "u1",
            sessionId: "s1",
            seq: 1,
            role: "user",
            hidden: false,
            createdAtMs: 1,
            bodyText: wrapActions(actionXml),
            contentBlocks: [
                { type: "text", text: wrapActions(actionXml) },
            ],
        },
        {
            id: "a1",
            sessionId: "s1",
            seq: 2,
            role: "assistant",
            hidden: false,
            createdAtMs: 2,
            bodyText: USER_VFS_TURN_ACK_TEXT,
            contentBlocks: [{ type: "text", text: USER_VFS_TURN_ACK_TEXT }],
        },
    ];
    const items = buildChatListItems(messages);
    assert.equal(items.length, 2);
    assert.ok(items.every((i) => i.kind === "message"));
    assert.equal(items[0]?.kind === "message" && items[0].message.id, "u1");
    assert.equal(items[1]?.kind === "message" && items[1].message.id, "a1");
});
