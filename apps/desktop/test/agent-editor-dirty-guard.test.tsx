/**
 * T-SD04-1/2 与 T-E-1..5：AgentEditorView 的 dirty 上报（S-D-04）与
 * 「模型列表加载失败时保留原绑定」（E）——同一屏、同一夹具、同一组期望，
 * 故合在一个文件里（RULE:85 第二条：同一份夹具只服务一套期望）。
 *
 * 两条锁的观测面：
 * - S-D-04：`nav.dirtyViews` 这个**注入 Set**（与生产同源、可注入）
 *   + 改字段前后的 has() 读数；
 * - E：`ipcAgentRegistryUpdate` 录下来的载荷的 `patch.model` 字段
 *   （不是「下拉显示成什么」这种可被形态绕开的弱观测）。
 *
 * 不用源码正则做主验收：把 effect 删掉、或把「找不到就传 null」改回去，
 * 行为用例都必须变红。
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, it } from "node:test";
import TestRenderer, {
    type ReactTestRenderer,
    type TestInstance,
} from "react-test-renderer";
// 失效文案 descriptor 数据包与 main 侧 storedConfigLabels handler 同源（核心常量），
// 测试经 IPC stub 喂给 AgentEditorView 的 primeStoredConfigLabels。
import { AGENT_LIST_LABELS, STORED_CONFIG_LABELS, StoredConfigLabels } from "@novel-master/core/model/agent";

register(new URL("./react-alias-hook.mjs", import.meta.url));
const { act } = await import("react");
const { AgentEditorView } = await import(
    "@/features/settings/AgentEditorView"
);
type SettingsNavHandle = import("@/features/settings/settings-nav").SettingsNavHandle;

const CH_GET = "nm:agentRegistry/get";
const CH_UPDATE = "nm:agentRegistry/update";
const CH_PROVIDERS = "nm:providers/list";
const CH_SAVED_MODELS = "nm:Models/list";
const CH_STORED_CONFIG_LABELS = "nm:agentRegistry/storedConfigLabels";

/** 手写 nav fake：与生产同源（真的 Set），不做源码正则。 */
function makeNav(agentId: string): SettingsNavHandle {
    return {
        push: () => {},
        pop: () => {},
        navState: {editingAgentId: agentId},
        dirtyViews: new Set(),
        setAgentEditorTitle: () => {},
    } as unknown as SettingsNavHandle;
}

// 现行 update 载荷是 {location, agent: AgentDto}（旧 {patch} 已退役）；模型绑定落在 agent.definition.model。
type PatchCall = {agent: {definition: {model?: string}}};

type Scenario = {
    readonly agentModel?: string;
    readonly providersOk: boolean;
    readonly savedModelsOk: boolean;
    readonly hasModel: boolean;
};

/** 按场景构造各通道的应答（upsert 载荷由调用方另行录，见 mountEditor）。 */
function makeInvoke(scenario: Scenario): (channel: string) => Promise<unknown> {
    return async (channel: string): Promise<unknown> => {
        switch (channel) {
            case CH_GET:
                // AgentDto 现行契约：valid + definition（旧 {status,value,wire} 已退役）；
                // valid:true 才走可编辑表单分支，definition.prompts 缺失会在首屏 applyDefinition 处抛错。
                return {
                    ok: true,
                    data: {
                        id: "agent-1",
                        layer: "global",
                        projectId: null,
                        source: null,
                        version: 1,
                        valid: true,
                        overridden: false,
                        definition: {
                            name: "我的智能体",
                            mode: "subagent",
                            runtime: {maxSteps: 20},
                            prompts: {persist: [], dynamic: []},
                            ...(scenario.agentModel != null ? {model: scenario.agentModel} : {}),
                        },
                    },
                };
            case CH_STORED_CONFIG_LABELS:
                // 与 main 侧 storedConfigLabels handler 同款造包：核心 descriptor 常量 + 失效原因映射。
                return {
                    ok: true,
                    data: {
                        invalidReason: {
                            outdated_version: StoredConfigLabels.invalidReason("outdated_version"),
                            removed_feature: StoredConfigLabels.invalidReason("removed_feature"),
                            broken_wire: StoredConfigLabels.invalidReason("broken_wire"),
                        },
                        ...STORED_CONFIG_LABELS,
                        needsRepair: AGENT_LIST_LABELS.needsRepair,
                        configInvalid: AGENT_LIST_LABELS.configInvalid,
                    },
                };
            case CH_PROVIDERS:
                return scenario.providersOk
                    ? {ok: true, data: [{id: "prov1", displayName: "服务商一"}]}
                    : {ok: false, error: {code: "X", message: "boom"}};
            case CH_SAVED_MODELS:
                return scenario.savedModelsOk
                    ? {
                            ok: true,
                            data: scenario.hasModel
                                ? [{id: "m-pinned", vendorModelId: "vm1", displayName: "模型一"}]
                                : [],
                        }
                    : {ok: false, error: {code: "X", message: "boom"}};
            default:
                return {ok: true, data: null};
        }
    };
}

async function mountEditor(
    scenario: Scenario,
): Promise<{
    renderer: ReactTestRenderer;
    nav: SettingsNavHandle;
    updates: PatchCall[];
    restore: () => void;
}> {
    const updates: PatchCall[] = [];
    const g = globalThis as unknown as {
        window?: unknown;
        IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const prevWindow = g.window;
    const prevActEnv = g.IS_REACT_ACT_ENVIRONMENT;
    const channelReply = makeInvoke(scenario);
    g.window = {
        novelMasterDesktop: {
            invoke: async (channel: string, arg?: unknown) => {
                if (channel === CH_UPDATE) {
                    updates.push(arg as PatchCall);
                    return {ok: true};
                }
                return channelReply(channel);
            },
        },
    };
    g.IS_REACT_ACT_ENVIRONMENT = true;
    const nav = makeNav("agent-1");
    let renderer: ReactTestRenderer | undefined;
    await act(async () => {
        renderer = TestRenderer.create(<AgentEditorView nav={nav} />);
    });
    // 首屏 loadAgent 的 promise 链 + passive effect 全部落定
    for (let i = 0; i < 6; i++) {
        await act(async () => {
            await Promise.resolve();
        });
    }
    return {
        renderer: renderer!,
        nav,
        updates,
        restore: () => {
            g.window = prevWindow;
            g.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
        },
    };
}

/** 找 maxSteps 输入框（唯一 type=number）。 */
function findMaxSteps(root: TestInstance): TestInstance {
    const found = root.findAll(
        (n) => n.type === "input" && n.props.type === "number",
        {deep: true},
    )[0];
    assert.ok(found, "未找到 maxSteps 输入框");
    return found;
}

/** 找「专属模型」下拉：值为 UNRESOLVED 哨兵或空串/modelId 的那个 select。 */
function findModelSelect(root: TestInstance): TestInstance {
    const selects = root.findAll((n) => n.type === "select", {deep: true});
    assert.ok(selects.length >= 1, "未找到 select");
    // 「专属模型」是第二个 select（第一个是「作用域」）
    return selects[1] ?? selects[0]!;
}

async function setMaxSteps(root: TestInstance, value: string): Promise<void> {
    const input = findMaxSteps(root);
    await act(async () => {
        (input as unknown as {props: {onChange: (e: unknown) => void}}).props.onChange({
            target: {value},
        });
    });
    await act(async () => {});
}

async function clickSave(root: TestInstance): Promise<void> {
    const btn = root.findAll(
        (n) => n.type === "button" && n.props.children === "保存",
        {deep: true},
    )[0];
    assert.ok(btn, "未找到保存按钮");
    await act(async () => {
        (btn as unknown as {props: {onClick: () => void}}).props.onClick();
    });
    for (let i = 0; i < 4; i++) {
        await act(async () => {
            await Promise.resolve();
        });
    }
}

/** 递归收集渲染树文本。 */
function textsOf(node: unknown, out: string[] = []): string[] {
    if (node == null) return out;
    if (typeof node === "string") {
        out.push(node);
        return out;
    }
    if (typeof node !== "object") return out;
    const kids = (node as {children?: unknown[]}).children;
    if (Array.isArray(kids)) {
        for (const k of kids) textsOf(k, out);
    }
    return out;
}

describe("AgentEditorView dirty 上报 (S-D-04)", () => {
    it("T-SD04-1 改字段后 agentEditor 上报 dirty、卸载后清除", async () => {
        const mounted = await mountEditor({
            providersOk: true,
            savedModelsOk: true,
            hasModel: true,
        });
        try {
            // 加载完成、未改动时不标脏
            assert.equal(mounted.nav.dirtyViews.has("agentEditor"), false);
            await setMaxSteps(mounted.renderer.root, "25");
            assert.equal(mounted.nav.dirtyViews.has("agentEditor"), true);
            // 改回原值 ⇒ 重新不脏（持续同步，不是一次性置位）
            await setMaxSteps(mounted.renderer.root, "20");
            assert.equal(mounted.nav.dirtyViews.has("agentEditor"), false);
            await setMaxSteps(mounted.renderer.root, "25");
            assert.equal(mounted.nav.dirtyViews.has("agentEditor"), true);
            // 卸载清理：下次进入由首跑重新写入，不留死 view 的脏标记
            await act(async () => {
                mounted.renderer.unmount();
            });
            assert.equal(mounted.nav.dirtyViews.has("agentEditor"), false);
        } finally {
            mounted.restore();
        }
    });

    it("T-SD04-2 加载失败态不上报 dirty（那时页面上没有可编辑表单）", async () => {
        const upserts: PatchCall[] = [];
        const g = globalThis as unknown as {window?: unknown; IS_REACT_ACT_ENVIRONMENT?: boolean};
        const prevWindow = g.window;
        const prevActEnv = g.IS_REACT_ACT_ENVIRONMENT;
        g.IS_REACT_ACT_ENVIRONMENT = true;
        g.window = {
            novelMasterDesktop: {
                invoke: async (channel: string) => {
                    if (channel === CH_GET) {
                        return {ok: false, error: {code: "X", message: "读取失败"}};
                    }
                    return {ok: true, data: null};
                },
            },
        };
        const nav = makeNav("agent-1");
        let renderer: ReactTestRenderer | undefined;
        try {
            await act(async () => {
                renderer = TestRenderer.create(<AgentEditorView nav={nav} />);
            });
            for (let i = 0; i < 4; i++) {
                await act(async () => {
                    await Promise.resolve();
                });
            }
            assert.equal(nav.dirtyViews.has("agentEditor"), false);
        } finally {
            await act(async () => {
                renderer?.unmount();
            });
            g.window = prevWindow;
            g.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
            void upserts;
        }
    });
});

describe("AgentEditorView 模型绑定保留 (E)", () => {
    it("T-E-1 单服务商模型列表失败 → 保存仍保留原绑定 + 有提示", async () => {
        const mounted = await mountEditor({
            agentModel: "m-pinned",
            providersOk: true,
            savedModelsOk: false,
            hasModel: false,
        });
        try {
            const hint = textsOf(mounted.renderer.toJSON()).join("");
            assert.ok(
                hint.includes("原绑定模型当前不可用"),
                `应渲染不可用提示，实际：${hint.slice(0, 400)}`,
            );
            await setMaxSteps(mounted.renderer.root, "25");
            await clickSave(mounted.renderer.root);
            assert.equal(mounted.updates.length, 1);
            // 牙齿：改回「找不到就丢绑定」这里会变 undefined
            assert.equal(mounted.updates[0]!.agent.definition.model, "m-pinned");
        } finally {
            mounted.restore();
        }
    });

    it("T-E-2 ipcProvidersList 失败（最坏形态）→ 同上", async () => {
        const mounted = await mountEditor({
            agentModel: "m-pinned",
            providersOk: false,
            savedModelsOk: true,
            hasModel: true,
        });
        try {
            const hint = textsOf(mounted.renderer.toJSON()).join("");
            assert.ok(hint.includes("原绑定模型当前不可用"));
            await setMaxSteps(mounted.renderer.root, "30");
            await clickSave(mounted.renderer.root);
            assert.equal(mounted.updates[0]!.agent.definition.model, "m-pinned");
        } finally {
            mounted.restore();
        }
    });

    it("T-E-3 出厂无绑定不误报：保存载荷不带 model 键清除绑定", async () => {
        const mounted = await mountEditor({
            providersOk: true,
            savedModelsOk: false,
            hasModel: false,
        });
        try {
            const hint = textsOf(mounted.renderer.toJSON()).join("");
            assert.ok(
                !hint.includes("原绑定模型当前不可用"),
                "无绑定时不应渲染不可用提示",
            );
            await setMaxSteps(mounted.renderer.root, "31");
            await clickSave(mounted.renderer.root);
            assert.equal(mounted.updates.length, 1);
            // 现行契约：清除绑定 = 整份定义不带 model 键（旧 {patch:{model:null}} 已退役）。
            assert.equal(mounted.updates[0]!.agent.definition.model, undefined);
        } finally {
            mounted.restore();
        }
    });

    it("T-E-4 显式选回「默认(跟随)」可解除绑定（保留 ≠ 冻结）", async () => {
        const mounted = await mountEditor({
            agentModel: "m-pinned",
            providersOk: true,
            savedModelsOk: false,
            hasModel: false,
        });
        try {
            const select = findModelSelect(mounted.renderer.root);
            await act(async () => {
                (select as unknown as {props: {onChange: (e: unknown) => void}}).props.onChange(
                    {target: {value: ""}},
                );
            });
            await act(async () => {});
            await clickSave(mounted.renderer.root);
            // 解除绑定 = 整份定义不带 model 键（undefined）。
            assert.equal(mounted.updates[0]!.agent.definition.model, undefined);
        } finally {
            mounted.restore();
        }
    });

    it("T-E-6 unresolved 态改选有效模型 → 下拉显示新模型、提示消失、保存载荷为新模型", async () => {
        const mounted = await mountEditor({
            // 原绑定 m-legacy 不在 savedModels 列表里 ⇒ 进 unresolved 分支。
            agentModel: "m-legacy",
            providersOk: true,
            savedModelsOk: true,
            hasModel: true,
        });
        try {
            // 前置：unresolved 态——提示宣称「保存将保留原绑定」。
            const before = textsOf(mounted.renderer.toJSON()).join("");
            assert.ok(
                before.includes("原绑定模型当前不可用"),
                `unresolved 态应渲染提示，实际：${before.slice(0, 400)}`,
            );

            const select = findModelSelect(mounted.renderer.root);
            await act(async () => {
                (select as unknown as {props: {onChange: (e: unknown) => void}}).props.onChange(
                    {target: {value: "m-pinned"}},
                );
            });
            await act(async () => {});
            // 重新取：findAll 拿的是旧实例，重新解析当前渲染树。
            const after = findModelSelect(mounted.renderer.root);

            // 牙齿①：value 三段式的第一段（unresolvedModelId != null）不再抢优先级，
            // 下拉真的落在新选中的模型上；不补那行 setUnresolvedModelId(null) 时此处是哨兵值。
            assert.equal(
                (after as unknown as {props: {value: string}}).props.value,
                "m-pinned",
                "改选有效模型后下拉必须显示新模型，而不是被 unresolved 哨兵项拉回去",
            );
            // 牙齿②：提示随之消失——它宣称的是「保存将保留原绑定」，改绑后这话已经不真了。
            const hint = textsOf(mounted.renderer.toJSON()).join("");
            assert.ok(
                !hint.includes("原绑定模型当前不可用"),
                "改选有效模型后 unresolved 提示必须消失",
            );

            await clickSave(mounted.renderer.root);
            assert.equal(mounted.updates.length, 1);
            assert.equal(
                mounted.updates[0]!.agent.definition.model,
                "m-pinned",
                "保存载荷必须是用户主动选的新模型",
            );
        } finally {
            mounted.restore();
        }
    });

    it("T-E-5 成功路径：不渲染提示、载荷带原绑定、加载后未改动时 dirty=false", async () => {
        const mounted = await mountEditor({
            agentModel: "m-pinned",
            providersOk: true,
            savedModelsOk: true,
            hasModel: true,
        });
        try {
            const hint = textsOf(mounted.renderer.toJSON()).join("");
            assert.ok(!hint.includes("原绑定模型当前不可用"));
            // 加载后未改动 ⇒ 快照与基线一致（core2 §9 B 的「打开即 dirty」同一条断言）
            assert.equal(mounted.nav.dirtyViews.has("agentEditor"), false);
            await setMaxSteps(mounted.renderer.root, "22");
            await clickSave(mounted.renderer.root);
            assert.equal(mounted.updates[0]!.agent.definition.model, "m-pinned");
        } finally {
            mounted.restore();
        }
    });
});
