/**
 * MCP 连接管理器：维护每个 server 的连接条目（client / 工具快照 / 状态 / 在途
 * 握手）与代际号，实现连接状态机、统一「连接」步骤、读取口撞名检测、调用时按
 * 原始错误重连一次并重试一次。
 *
 * `McpConnectionManagerFactory.create(deps)` 返回持有条目 Map 的闭包对象，状态
 * 全在闭包里。server 级失败只能从 `serverStatuses()` 读出：`cachedTools()` 对
 * 失败、撞名与从未连上的 server 只是跳过。
 * - `disabled` / `unsupported` 没有连接条目，读取面现算；
 * - 其余状态记在条目的 status 上；撞名的 server 也标 `failed`（缓存条目保留，
 *   检测在 cachedTools / serverStatuses 两个读取口同步执行）；
 * - 「连接」= 握手 + tools/list，三个入口（connectUnconnected / connect / 调用时
 *   重连）共用同一步骤；「连接中」在该步骤首个 await 之前同步落表，重复触发共享
 *   同一次尝试。工具缓存只在连接成功时整体替换。
 * - 代际守卫让 invalidate / closeAll / 更新的 connect 之后的在途结果不写回；
 *   取消是控制流，不写连接状态（唯一例外：取消落在调用自己发起的重连握手期间
 *   → disconnected）。
 * - 单请求超时走官方 RequestOptions.timeout（= timeoutMs）；连接预算
 *   min(timeoutMs, connectBudgetMs) 到点 abort 预算 signal，由请求函数适配层
 *   据此真正断连。callTool 的取消沿 Interrupt.cancelled 返回。
 *
 * @module domain/manager/mcp/create-mcp-connection-manager
 */

import { SdkError, SdkErrorCode } from "@modelcontextprotocol/client";
import { CoreContainer } from "@/api/registry/core-container.js";
import { assert } from "@/api/common/util/assert.js";
import { Guards } from "@/api/common/util/guards.js";
import { McpFailureClassifier } from "@/internal/domain/component/mcp/mcp-failure-classifier.js";
import { McpToolSlug } from "@/internal/domain/component/mcp/mcp-tool-name-formatter.js";
import { McpFailureOps, type McpFailure } from "@/internal/domain/model/mcp/mcp-failure.js";
import type { McpServer } from "@/api/model/mcp/mcp-server.js";
import { McpServerRules } from "@/api/model/mcp/mcp-server-rules.js";
import type { McpServerStatus, McpToolSnapshot } from "@/api/model/mcp/mcp-tool-snapshot.js";
import type { McpConnectionManager } from "@/internal/domain/repository/mcp/port/mcp-connection.port.js";
import { Result } from "@/api/common/errors/result.js";
import type { Interrupt } from "@/api/common/errors/outcome.js";
import { RequestAbort } from "@/api/common/cancel/request-abort.js";
import { OfficialMcpClient } from "@/internal/infra/mcp/impl/official-mcp-client.js";
import { McpTransportError, type McpRequestFn } from "@/internal/infra/mcp/ports/mcp-transport.port.js";
import { Cancelled } from "@/api/common/errors/outcome.js";

/** 单 server 连接预算上限（只约束「连接」这一步；测试注入小值）。 */
const MCP_CONNECT_BUDGET_MS = 8_000;

/** 单 server 的连接与缓存条目（client 为 null 表示无可用连接）。 */
interface McpConnectionEntry {
    client: OfficialMcpClient | null;
    snapshots: readonly McpToolSnapshot[];
    status: McpServerStatus;
    inflight: Promise<Result<OfficialMcpClient, ConnectFailure>> | null;
}

/**
 * 连接管理器装配依赖。`listServers` 是最窄读接缝：装配层从管理器镜像接线；
 * bearer 令牌由连接管理器自己经密钥管理器行读。工具启停状态读服务器行的
 * `tools[name].status`（没记录的按启用处理）。`now` / `connectBudgetMs` 是
 * 测试注入点（生产用 Date.now / 8000，预算只约束「连接」这一步）。
 */
export interface McpConnectionManagerDeps {
    /** 服务器镜像（每次调用现读，配置变更无需通知）。 */
    readonly listServers: () => readonly McpServer[];
    /** 双端共享请求函数（桌面 fetch / 移动原生 request 适配）。 */
    readonly requestFn: McpRequestFn;
    /** 时钟（lastConnectedAt）；缺省 Date.now。 */
    readonly now?: () => number;
    /** 单 server 连接预算上限（测试注入小值）。 */
    readonly connectBudgetMs?: number;
}

/** auth 失败的 action 按 server 鉴权配置细化（bearer → fix-config，其余 → reauthorize）。 */
const withAuthAction = (config: McpServer, failure: McpFailure): McpFailure => ({...failure, action: McpFailureClassifier.actionForKind(failure.kind, config.authType)});

/** 任意错误 → McpFailure：没有响应的传输错误归 network / retry，有响应的按 raw 四层分类；官方超时归 network / retry；其余按文本归 unknown。 */
const failureOf = (config: McpServer, error: unknown): McpFailure => {
    if (error instanceof McpTransportError) {
        if (error.raw == null) {
            return withAuthAction(config, { kind: "network", action: "retry", detail: error.message });
        }
        return withAuthAction(config, McpFailureClassifier.classify({ status: error.raw.status, contentType: error.raw.contentType, body: error.raw.body ?? error.message, wwwAuthenticate: error.wwwAuthenticate }));
    }
    if (SdkError.isInstance(error)) {
        const kind = error.code === SdkErrorCode.RequestTimeout ? "network" : "protocol";
        return withAuthAction(config, { kind, action: kind === "network" ? "retry" : "report", detail: error.message });
    }
    return withAuthAction(config, McpFailureClassifier.classify({ body: error instanceof Error ? error.message : String(error) }));
};

/** 建连失败的两种原因：已归一的业务失败（传输不可连 / 被新配置取代），或底层原始抛出物（由调用方按场景归一）。 */
type ConnectFailure = { readonly kind: "failure"; readonly failure: McpFailure } | { readonly kind: "error"; readonly error: unknown };

/** callTool 撞上在途握手时的共享等待结果：调用方 signal 中止即取消让路，否则拿到那次握手的结论。 */
type SharedHandshake = { readonly kind: "cancelled" } | { readonly kind: "settled"; readonly value: Result<OfficialMcpClient, ConnectFailure> };

/** 「连接」入口：失败落点与缓存保留策略按入口与起点区分——unconnected 从 pending 起点清缓存落 failed、从 disconnected 起点保留缓存保持 disconnected；explicit 一律 failed 清缓存；reconnect 保留缓存落 disconnected。 */
type ConnectEntrance = { readonly kind: "unconnected"; readonly fromPending: boolean } | { readonly kind: "explicit" } | { readonly kind: "reconnect" };

export const McpConnectionManagerFactory = {
    /** 密钥管理器（secretManager 行）：bearer token 在连接时读明文，读失败按无 token 处理。 */
    get secretManager() { return CoreContainer.get("secretManager"); },

    /** 创建持有连接条目 Map 的闭包对象。 */
    create: (deps: McpConnectionManagerDeps): McpConnectionManager => {
        const now = deps.now ?? (() => Date.now());
        const budgetCeiling = deps.connectBudgetMs ?? MCP_CONNECT_BUDGET_MS;
        const connections = new Map<string, McpConnectionEntry>();
        /** 按 server 的代际：invalidate / closeAll / connect 递增，在途结果写回前校验。 */
        const generations = new Map<string, number>();
        /** 没有调用方 signal 的入口（connectUnconnected / connect）用它：只受连接预算约束。 */
        const neverSignal = new AbortController().signal;
        // nm-style: keep-local — 闭包内被统一连接步骤 / callTool / invalidate / closeAll 共用。
        const generationOf = (serverId: string): number => generations.get(serverId) ?? 0;
        // nm-style: keep-local — 闭包内三处在途路径共用的代际校验。
        const isStale = (serverId: string, generation: number): boolean => generationOf(serverId) !== generation;
        // nm-style: keep-local — 统一连接步骤的 stale 收尾与 closeAll 共用。
        const closeClient = async (client: OfficialMcpClient | null): Promise<void> => {
            if (client !== null) {
                await client.close().catch(() => undefined);
            }
        };
        /** 把可能失败的 Promise 收成 Result：抛出物原样进 Err，不在这里重抛。 */
        // nm-style: keep-local — 闭包内统一连接步骤与 callTool 共用。
        const settlePromise = async <T>(pending: Promise<T>): Promise<Result<T, unknown>> => pending.then((value) => Result.ok<T>(value), (error: unknown) => Result.err<unknown>(error));
        // nm-style: keep-local — 统一连接步骤的失败写回与 callTool 的共享握手失败、重连失败三处共用。
        const failureFrom = (config: McpServer, reason: ConnectFailure): McpFailure => (reason.kind === "failure" ? reason.failure : failureOf(config, reason.error));

        /**
         * nm-style: keep-local — 统一「连接」步骤（握手 + tools/list），三个入口共用；
         * 直接读写 connections / generations 闭包状态。「连接中」在首个 await 之前
         * 同步落表；失败按入口与起点写回 failed（清缓存）或 disconnected（保留缓存
         * 与 lastConnectedAt）；成功整体替换缓存。写回前校验代际，丢弃时顺手关掉
         * 刚建好的 client，不泄漏连接。
         */
        const connectServer = (config: McpServer, entrance: ConnectEntrance, signal: AbortSignal): Promise<Result<OfficialMcpClient, ConnectFailure>> => {
            // 三个入口都只对受支持的传输走到这里；这层检查是不可达防御，同步返回、不落连接条目。
            // nm-style: keep-branch — 入口传输兜底：短拒绝挡住受支持传输的统一连接步骤主体，保留提前返回。
            if (config.transportType !== "http") {
                return Promise.resolve(Result.err({kind: "failure", failure: McpFailureOps.unsupportedTransport(config.transportType)}));
            }
            const endpoint = { url: config.url };
            const generation = generationOf(config.id);
            const budgetMs = Math.min(config.settings.timeoutMs, budgetCeiling);
            const keepCache = entrance.kind === "reconnect" || (entrance.kind === "unconnected" && !entrance.fromPending);
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), budgetMs);
            // nm-style: keep-closure — add/removeEventListener 同引用不变量，参数化后仍需持引用闭包。
            const onCallerAbort = (): void => {
                controller.abort();
            };
            if (signal.aborted) {
                controller.abort();
            } else {
                signal.addEventListener("abort", onCallerAbort);
            }
            const replacedFailure = (): ConnectFailure => ({kind: "failure", failure: {kind: "network", action: "retry", detail: `MCP 服务器 ${config.id} 的连接已被更新的配置取代`}});
            const attempt = (async (): Promise<Result<OfficialMcpClient, ConnectFailure>> => {
                // 失败收口：预算到点与调用方中止都先按失败落表；代际已变不写回，否则按入口与起点落 failed（清缓存）或 disconnected（保留缓存与 lastConnectedAt）。
                const failWith = (reason: ConnectFailure): Result<OfficialMcpClient, ConnectFailure> => {
                    const error = reason.kind === "error" ? reason.error : null;
                    let failure: McpFailure;
                    if (error != null && RequestAbort.isAbortLikeError(error)) {
                        failure = { kind: "network", action: "retry", detail: signal.aborted ? "连接在完成前被中止" : `连接 ${budgetMs}ms 预算内未完成握手与 tools/list，已中止在途请求` };
                    } else {
                        failure = failureFrom(config, reason);
                    }
                    if (isStale(config.id, generation)) {
                        return Result.err(reason);
                    }
                    const current = connections.get(config.id);
                    connections.set(config.id, { client: null, snapshots: keepCache ? current?.snapshots ?? [] : [], status: { serverId: config.id, state: keepCache ? "disconnected" : "failed", failure, ...(keepCache && current?.status.lastConnectedAt !== undefined ? { lastConnectedAt: current.status.lastConnectedAt } : {}) }, inflight: null });
                    return Result.err(reason);
                };
                // bearer 密钥读失败（queryByRef 返回 !ok 或底层异常）按无 token 处理（密钥故障不断连，服务器 401 会归 auth）。
                let authToken: string | null = null;
                if (config.authType === "bearer" && config.secretRef != null) {
                    try {
                        const found = await McpConnectionManagerFactory.secretManager.queryByRef(config.secretRef);
                        authToken = found.ok ? found.value : null;
                    } catch {
                        authToken = null;
                    }
                }
                const handshake = await settlePromise(OfficialMcpClient.connect({url: endpoint.url, requestFn: deps.requestFn, authToken, timeoutMs: config.settings.timeoutMs}, controller.signal));
                if (!handshake.ok) {
                    return failWith({kind: "error", error: handshake.error});
                }
                if (isStale(config.id, generation)) {
                    await closeClient(handshake.value);
                    return Result.err(replacedFailure());
                }
                const listed = await settlePromise(handshake.value.listTools(controller.signal));
                if (!listed.ok) {
                    return failWith({kind: "error", error: listed.error});
                }
                if (isStale(config.id, generation)) {
                    await closeClient(handshake.value);
                    return Result.err(replacedFailure());
                }
                const snapshots = listed.value.map((tool) => ({serverId: config.id, toolName: tool.name, ...(tool.description === undefined ? {} : {toolDescription: tool.description}), ...(Guards.isRecord(tool.inputSchema) ? {inputSchema: tool.inputSchema} : {})}));
                const connectedAt = now();
                connections.set(config.id, {client: handshake.value, snapshots, status: {serverId: config.id, state: "ready", toolCount: snapshots.length, lastConnectedAt: connectedAt}, inflight: null});
                return Result.ok(handshake.value);
            })();
            // 「连接中」与在途 promise 同步落表（保留断开前的缓存与 lastConnectedAt）：并发触发共享同一次尝试。
            const previous = connections.get(config.id);
            connections.set(config.id, {client: null, snapshots: keepCache && previous != null ? previous.snapshots : [], status: {serverId: config.id, state: "connecting", ...(keepCache && previous?.status.lastConnectedAt !== undefined ? {lastConnectedAt: previous.status.lastConnectedAt} : {})}, inflight: attempt});
            return attempt.finally(() => {
                clearTimeout(timer);
                signal.removeEventListener("abort", onCallerAbort);
                const current = connections.get(config.id);
                if (current?.inflight === attempt) {
                    current.inflight = null;
                }
            });
        };

        // nm-style: keep-local — serverStatuses 与 connect 的终态返回共用。
        const statusOfConfig = (config: McpServer): McpServerStatus => {
            if (!config.enabled) {
                return {serverId: config.id, state: "disabled"};
            }
            if (!McpServerRules.isTransportSupported(config)) {
                return {serverId: config.id, state: "unsupported", failure: McpFailureOps.unsupportedTransport(config.transportType)};
            }
            return connections.get(config.id)?.status ?? {serverId: config.id, state: "pending"};
        };

        /**
         * nm-style: keep-local — cachedTools / serverStatuses 共用的撞名检测，直接
         * 读写 connections。检测前先按 disabledTools 过滤（被用户关掉的工具不参与
         * 撞名）；涉事 server 两边一并标 `failed{protocol, report}`，缓存条目与
         * lastConnectedAt 保留。冲突消失时清除标记并按连接是否还在恢复——连接
         * 还在 → ready，已不在 → disconnected。检测同步扫内存，不联网。
         */
        const detectSlugConflicts = (): void => {
            const configsById = new Map(deps.listServers().map((config) => [config.id, config]));
            const byName = new Map<string, McpToolSnapshot[]>();
            for (const [serverId, entry] of connections) {
                if (entry.snapshots.length === 0 || entry.status.state === "connecting") {
                    continue;
                }
                for (const tool of entry.snapshots) {
                    if (configsById.get(serverId)?.tools[tool.toolName]?.status === "disabled") {
                        continue;
                    }
                    const name = McpToolSlug.toolName(serverId, tool.toolName);
                    const group = byName.get(name) ?? [];
                    group.push(tool);
                    byName.set(name, group);
                }
            }
            const conflicts = [...byName].filter(([, group]) => group.length > 1);
            const conflictedServers = new Set(conflicts.flatMap(([, group]) => group.map((tool) => tool.serverId)));
            for (const [serverId, entry] of connections) {
                if (entry.snapshots.length === 0 || entry.status.state === "connecting") {
                    continue;
                }
                const marked = entry.status.state === "failed";
                if (conflictedServers.has(serverId) === marked) {
                    continue;
                }
                if (conflictedServers.has(serverId)) {
                    const detail = conflicts.filter(([, group]) => group.some((tool) => tool.serverId === serverId)).map(([name, group]) => `${group.map((tool) => `${tool.serverId}:${tool.toolName}`).join(" / ")} 归一为同名注册名 ${name}`).join("；");
                    connections.set(serverId, {...entry, status: {serverId, state: "failed", failure: {kind: "protocol", action: "report", detail: `工具注册名冲突：${detail}；涉事 server 的工具不注册`}, ...(entry.status.lastConnectedAt === undefined ? {} : {lastConnectedAt: entry.status.lastConnectedAt})}});
                } else {
                    const restored = entry.client != null ? "ready" : "disconnected";
                    connections.set(serverId, {...entry, status: {serverId, state: restored, ...(restored === "ready" ? {toolCount: entry.snapshots.length} : {}), ...(entry.status.lastConnectedAt === undefined ? {} : {lastConnectedAt: entry.status.lastConnectedAt})}});
                }
            }
        };

        /**
         * nm-style: keep-public — McpConnectionManager port 契约的实现方法（详情页
         * 工具卡的读取面）：原样返回一台服务器缓存里的全部工具，不过滤开关、不看
         * 连接状态、自己不跑撞名检测。
         */
        const serverTools = (serverId: string): readonly McpToolSnapshot[] => connections.get(serverId)?.snapshots ?? [];

        /** nm-style: keep-public — McpConnectionManager port 契约的实现方法（装配读取面）：同步读缓存，读取前先跑撞名检测。 */
        const cachedTools = (): readonly McpToolSnapshot[] => {
            detectSlugConflicts();
            const tools: McpToolSnapshot[] = [];
            for (const config of deps.listServers()) {
                if (!config.enabled || !McpServerRules.isTransportSupported(config)) {
                    continue;
                }
                const entry = connections.get(config.id);
                // 装配面只返回「未撞名、未处于 failed」服务器的、未被关掉的工具；connecting 期间保留旧缓存继续可用。
                if (entry === undefined || entry.snapshots.length === 0 || entry.status.state === "failed") {
                    continue;
                }
                tools.push(...entry.snapshots.filter((tool) => config.tools[tool.toolName]?.status !== "disabled"));
            }
            return tools;
        };

        /** nm-style: keep-public — McpConnectionManager port 契约的实现方法（进页面触发）：只看本地状态，pending / disconnected 并发发起后台连接，其余不动。永不 reject。 */
        const connectUnconnected = async (): Promise<void> => {
            const attempts: Promise<unknown>[] = [];
            for (const config of deps.listServers()) {
                if (!config.enabled || !McpServerRules.isTransportSupported(config)) {
                    continue;
                }
                const entry = connections.get(config.id);
                const state = entry?.status.state ?? "pending";
                if (state === "connecting") {
                    if (entry?.inflight != null) {
                        attempts.push(entry.inflight);
                    }
                    continue;
                }
                if (state === "pending" || state === "disconnected") {
                    attempts.push(connectServer(config, {kind: "unconnected", fromPending: state === "pending"}, neverSignal));
                }
            }
            await Promise.allSettled(attempts);
        };

        /** nm-style: keep-public — McpConnectionManager port 契约的实现方法（显式动作：开关打开 / 保存 / 测试连接 / 授权成功）：作废前先关掉旧连接，一律先作废再全新连接，等结果并返回终态状态。 */
        const connect = async (serverId: string): Promise<McpServerStatus> => {
            const config = deps.listServers().find((server) => server.id === serverId);
            // serverId 不在配置里属不变量破坏：编程错误走 assert，不占产品错误码。
            assert(config !== undefined, `MCP 服务器 ${serverId} 不在当前配置中`);
            if (config.enabled && McpServerRules.isTransportSupported(config)) {
                invalidate(config.id);
                await connectServer(config, {kind: "explicit"}, neverSignal);
                return statusOfConfig(config);
            }
            return statusOfConfig(config);
        };

        /** nm-style: keep-public — McpConnectionManager port 契约的实现方法；双端状态标签与「测试连接」的读取面，读取前先跑撞名检测。 */
        const serverStatuses = (): readonly McpServerStatus[] => {
            detectSlugConflicts();
            return deps.listServers().map(statusOfConfig);
        };

        // nm-style: keep-local — callTool 两处重连失败共用的收尾：重连握手期间只有调用方 signal 确实中止才算取消；连接预算到点不是取消，按失败返回。
        const reconnectOutcome = (config: McpServer, signal: AbortSignal, reason: ConnectFailure): Result<unknown, McpFailure> | Interrupt => {
            if (signal.aborted) {
                return new Cancelled("user-stop");
            }
            // 失败原因取连接步骤已落表的那份，返回值与状态页显示的是同一个失败。
            return Result.err(connections.get(config.id)?.status.failure ?? failureFrom(config, reason));
        };

        /**
         * nm-style: keep-public — McpConnectionManager port 契约的实现方法（调用入口）：
         * 按起点分流——pending / failed 不连接（状态不变，返回「未连接」）；connecting
         * 共享在途握手；ready 直呼；disconnected 先重连。调用遇连接级失败（无 HTTP
         * 响应）或会话失效（404 且此前持有会话）按原始错误重连一次并重试一次；
         * 服务器报的错与单次请求超时原样返回，状态与缓存不变。取消是控制流，不写
         * 状态（唯一例外：取消落在本调用发起的重连握手期间 → disconnected）。
         */
        const callTool = async (serverId: string, toolName: string, args: unknown, signal: AbortSignal): Promise<Result<unknown, McpFailure> | Interrupt> => {
            const config = deps.listServers().find((server) => server.id === serverId);
            if (config === undefined) {
                return Result.err({kind: "protocol", action: "report", detail: `MCP 服务器 ${serverId} 不在当前配置中`});
            }
            if (!config.enabled) {
                return Result.err({kind: "server", action: "fix-config", detail: `MCP 服务器 ${config.id} 已停用`});
            }
            if (!McpServerRules.isTransportSupported(config)) {
                return Result.err(McpFailureOps.unsupportedTransport(config.transportType));
            }
            const entry = connections.get(config.id);
            const state = entry?.status.state ?? "pending";
            if (state === "pending" || state === "failed") {
                return Result.err({kind: "unknown", action: "report", detail: `MCP 服务器 ${config.id} 未连接`});
            }
            // 第一段：拿到可用连接。ready 直用；connecting 共享在途握手；disconnected 先重连。
            let client: OfficialMcpClient;
            if (entry?.client != null) {
                client = entry.client;
            } else if (state === "connecting" && entry?.inflight != null) {
                // 撞上别人发起的握手：只共享，不写状态——它按自己的结果写回，本调用不改。
                // 调用方 signal 中止即刻取消让路（握手自身继续，按它自己的结果落表）。
                const disposers: Array<() => void> = [];
                const cancelled = new Promise<{kind: "cancelled"}>((resolve) => {
                    const onAbort = (): void => resolve({kind: "cancelled"});
                    if (signal.aborted) {
                        onAbort();
                    } else {
                        signal.addEventListener("abort", onAbort, {once: true});
                    }
                    disposers.push(() => signal.removeEventListener("abort", onAbort));
                });
                const outcome = await Promise.race([entry.inflight.then((value): SharedHandshake => ({kind: "settled", value}), (): SharedHandshake => ({kind: "cancelled"})), cancelled]);
                for (const dispose of disposers) {
                    dispose();
                }
                // inflight 是 connectServer 的 promise、从不 reject，映射到 cancelled 的一支不可达，只为让 await 不引入异常通道。
                if (outcome.kind === "cancelled") {
                    return new Cancelled("user-stop");
                }
                if (!outcome.value.ok) {
                    return Result.err(connections.get(config.id)?.status.failure ?? failureFrom(config, outcome.value.error));
                }
                client = outcome.value.value;
            } else {
                const reconnected = await connectServer(config, {kind: "reconnect"}, signal);
                if (!reconnected.ok) {
                    return reconnectOutcome(config, signal, reconnected.error);
                }
                client = reconnected.value;
            }
            // 第二段：执行调用。
            const called = await settlePromise(client.callTool(toolName, args, signal));
            if (called.ok) {
                return Result.ok(called.value);
            }
            if (RequestAbort.isAbortLikeError(called.error) || signal.aborted) {
                return new Cancelled("user-stop");
            }
            // 重连判据读原始错误，不读分类结果：①传输错误且没有 HTTP 响应；②404 且此前持有会话。
            // 官方单次请求超时两条都不满足，不重连——服务器可能仍在执行。
            const transportError = called.error instanceof McpTransportError ? called.error : null;
            const connectionLost = transportError !== null && transportError.raw == null;
            const sessionExpired = transportError?.raw?.status === 404 && client.sessionId() !== null;
            if (!connectionLost && !sessionExpired) {
                return Result.err(failureOf(config, called.error));
            }
            // 关掉旧连接、保留缓存，重连一次并重试一次。
            void client.close().catch(() => undefined);
            const reconnected = await connectServer(config, {kind: "reconnect"}, signal);
            if (!reconnected.ok) {
                return reconnectOutcome(config, signal, reconnected.error);
            }
            const retried = await settlePromise(reconnected.value.callTool(toolName, args, signal));
            if (retried.ok) {
                return Result.ok(retried.value);
            }
            if (RequestAbort.isAbortLikeError(retried.error) || signal.aborted) {
                return new Cancelled("user-stop");
            }
            // 重试的调用又失败：按那次失败原样返回，不再第二次重连，状态保持 ready（缓存已被重连替换）。
            return Result.err(failureOf(config, retried.error));
        };

        /** nm-style: keep-public — McpConnectionManager port 契约的实现方法（停用 / 删除 / 换 ID 的作废入口）：递增代际让在途结果作废，作废前先关掉旧连接（不等待关闭完成），再清条目。不连接。 */
        const invalidate = (serverId: string): void => {
            const previous = connections.get(serverId);
            if (previous?.client != null) {
                void previous.client.close().catch(() => undefined);
            }
            generations.set(serverId, generationOf(serverId) + 1);
            connections.delete(serverId);
        };

        /** nm-style: keep-public — McpConnectionManager port 契约的实现方法（应用退出时关闭常驻连接）；直接读写 connections 闭包状态。 */
        const closeAll = async (): Promise<void> => {
            const clients = [...connections.values()].flatMap((entry) => (entry.client === null ? [] : [entry.client]));
            for (const serverId of new Set([...connections.keys(), ...generations.keys()])) {
                generations.set(serverId, generationOf(serverId) + 1);
            }
            connections.clear();
            await Promise.allSettled(clients.map((client) => client.close()));
        };

        return {cachedTools, serverTools, connectUnconnected, connect, serverStatuses, callTool, invalidate, closeAll};
    },
} as const;
