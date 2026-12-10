/**
 * X4 守卫（api/internal 重组后泛化）：package.json exports 的**全部键**必须解析到
 * **公共出口 dist/api/**，而不是内部 barrel / src 源码。
 *
 * layer-exports（2026-12-08）：exports 收成 9 键（根 / factory / common / 两 catalog /
 * service/* / model/* / model/chat/presentation/* / driver/*），按域桶全部撤销。
 * 任何键解析漂回旧位置（dist/api/<平铺桶>、dist/public、dist/domain、src/**）都红。
 *
 * 前置条件（本测试依赖 `packages/core/dist` 产物，dist 是 gitignore 的）：
 *   先跑 `npm run build -w @novel-master/core`，再跑本测试。
 *   CI 侧本测试排在 `Build workspaces` 之后。**刻意不降级为 test.todo**——
 *   守卫静默跳过就等于没有守卫（wave-e X4.2 判据②）。
 *
 * ── 为什么必须在子进程里解析（spec X4.2 约束① 的实测修正，D-207 背景全部保留）────
 * spec 给的写法是 `createRequire(import.meta.url).resolve(...)`，本机位实跑**不成立**，
 * 两个原因都是实测出来的，不是推测：
 *
 *   ① core 的 exports 键只有 `types` + `import` 两个条件，**没有 `require` 条件**。
 *      `createRequire().resolve()` 走的是 CJS 的 `require` 条件 ⇒ 直接抛
 *      `ERR_PACKAGE_PATH_NOT_EXPORTED`。（包本身 `"type": "module"`，是 ESM-only。）
 *
 *   ② 换成 `import.meta.resolve()`（走 `import` 条件，本来是对的）在 tsx 下**仍然被劫持**：
 *      core 测试跑在 `tsx --tsconfig tsconfig.test.json` 下，tsx 会把
 *      `import.meta.resolve` 重写成按 tsconfig paths 解析，实测结果是
 *      `file:///.../packages/core/src/api/...` —— 正是本测试要排除的那条路径。
 *      同理裸 `import("@novel-master/core/...")` 也会被接管。
 *
 * ⇒ 唯一能拿到「线上真实解析结果」的办法是**起一个不挂 tsx loader 的纯 node 子进程**，
 * 由它执行 `import.meta.resolve` 并把结果打印出来。这仍然满足约束① 的实质要求
 * ——「测试解析必须显式绕开 tsx 的 paths 接管」——只是载体从同进程的 require 换成了子进程。
 *
 * ⚠️ node 对 exports 通配 target 只做字符串展开、不校验文件存在（resolve 探针测不出
 * 「键指向不存在的文件」）；「撤键桶 import 必须失败」的负向由
 * `public-subpath-allowlist.test.ts` 的 SUBPATHS 全集（不在集内的子路径进不了快照）
 * 与本文件末尾的 import 探针共同覆盖。
 */
import assert from "node:assert/strict";
import {  execFileSync  } from "node:child_process";
import {  existsSync  } from "node:fs";
import {  fileURLToPath, pathToFileURL  } from "node:url";
import {  describe, it  } from "node:test";

/** packages/core 根目录（本文件在 test/package-exports/ 下）。 */
const CORE_ROOT = fileURLToPath(new URL("../../", import.meta.url));

const PKG = JSON.parse(
    await import("node:fs").then((fs) => fs.readFileSync(`${CORE_ROOT}package.json`, "utf8")),
) as { exports: Record<string, { import: string }> };

/** 通配出口键的代表实例（子路径片段，用时拼包名）。 */
const WILDCARD_PROBES: Record<string, string[]> = {
    "./service/*": ["service/chat", "service/kkv", "service/agent"],
    // （多段捕获探测实例 model/agent/stored-config-validity 已随 §4-33 H1 归位撤出出口。）
    "./model/*": ["model/chat"],
    // presentation 文件粒度专用键（3 桶；rollback-confirm 撤键，import 必须失败）。
    "./model/chat/presentation/*": ["model/chat/presentation/tool-summary", "model/chat/presentation/attachment-chip", "model/chat/presentation/chip-keys"],
    "./driver/*": ["driver/tdbc", "driver/nmtp", "driver/sksp", "driver/sksp-node", "driver/llm-protocol", "driver/cloud-sync"],
};

/** 在纯 node 子进程里做一次真实的 exports 解析，绕开 tsx 的 paths 接管。 */
function resolveViaNode(spec: string): string {
    const script = `process.stdout.write(import.meta.resolve(${JSON.stringify(spec)}));`;
    try {
        const stdout = execFileSync(
            process.execPath,
            ["--input-type=module", "--eval", script],
            { cwd: CORE_ROOT, encoding: "utf8" }
        );
        return fileURLToPath(stdout.trim()).replace(/\\/g, "/");
    } catch (err) {
        // 恒红防护：新 clone / 未 build 环境必须给出可操作的失败信息，
        // 而不是抛一句 "Cannot find module" 让人猜。
        assert.fail(
            `纯 node 子进程解析 @novel-master/core${spec} 失败：${(err as Error).message}\n` +
                `本测试需要已构建的 dist 产物，请先跑 \`npm run build -w @novel-master/core\`。\n` +
                `若 dist 已存在仍失败，说明 packages/core/package.json 的 "${spec}" exports 被改坏了` +
                `（注意这些子路径只有 types/import 条件，删掉 import 条件会让 node 直接报未导出）。`
        );
    }
}

describe("exports 全键的 dist/api 解析守卫（X4，layer-exports 9 键版）", () => {
    it("dist/api 产物存在（否则后续断言都是假绿）", () => {
        assert.ok(
            existsSync(`${CORE_ROOT}dist/api`),
            `缺少 dist/api/。先跑 \`npm run build -w @novel-master/core\` 再跑本测试。`
        );
    });

    it("exports 恰为 9 键且全部解析到 dist/api 下、不进 src", () => {
        const keys = Object.keys(PKG.exports);
        assert.equal(keys.length, 9, "exports 键数漂移——layer-exports 目标形态 9 键，新增/删除出口必须同步本守卫与快照守卫");
        let checked = 0;
        for (const key of keys) {
            const specOf = (k: string) => (k === "." ? "@novel-master/core" : `@novel-master/core/${k.replace(/^\.\//, "")}`);
            const specs = key.endsWith("*")
                ? (WILDCARD_PROBES[key] ?? assert.fail(`通配 exports 键 ${key} 缺少代表实例清单`)).map((p) => `@novel-master/core/${p}`)
                : [specOf(key)];
            for (const spec of specs) {
                const resolved = resolveViaNode(spec);
                assert.ok(
                    resolved.includes("/dist/api/"),
                    `@novel-master/core${key} 必须解析到公共出口（…/packages/core/dist/api/），` +
                        `实际解析到：${resolved}\n` +
                        `若它指向 dist 的旧平铺桶、dist/public、dist/<旧子树> 或 src/**，说明 package.json 的 "${key}" exports 被改回了 layer-exports 之前的路径。`
                );
                assert.ok(
                    !resolved.includes("/src/"),
                    `@novel-master/core${key} 不应解析进 src/ 源码树，实际：${resolved}`
                );
                checked += 1;
            }
        }
        assert.ok(checked >= 18, `实际解析的说明符数 ${checked} 少于预期（5 个非通配键 + 13 个通配代表实例——model 多段实例 stored-config-validity 已随 §4-33 归位撤出出口）`);
    });

    it("撤键的旧按域桶 import 失败（resolve 不查文件存在，import 才查）", async () => {
        const removedKeys = [
            "@novel-master/core/chat",
            "@novel-master/core/errors",
            "@novel-master/core/log",
            "@novel-master/core/i18n",
            "@novel-master/core/abort",
            "@novel-master/core/agent",
            "@novel-master/core/compaction",
            "@novel-master/core/kkv",
            "@novel-master/core/tokenizer",
            "@novel-master/core/sksp",
            "@novel-master/core/tdbc",
            "@novel-master/core/nmtp",
            "@novel-master/core/llm-protocol",
            "@novel-master/core/stored-config-validity",
            "@novel-master/core/domain/chat/presentation/tool-summary",
            "@novel-master/core/model/chat/presentation/rollback-confirm",
        ];
        for (const spec of removedKeys) {
            let threw = false;
            try {
                const resolved = resolveViaNode(spec);
                await import(pathToFileURL(resolved).href);
            } catch {
                threw = true;
            }
            assert.ok(threw, `${spec} 已撤键，import 必须失败（还能加载说明撤键不彻底）`);
        }
    });

    it("解析到的 dist 服务出口不转出工厂符号（抽查 service/kkv）", async () => {
        const resolved = resolveViaNode("@novel-master/core/service/kkv");
        const mod = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>;
        const named = Object.keys(mod).filter(k => k !== "default");
        assert.equal(
            named.includes("createKkvService"),
            false,
            `服务出口不应转出工厂符号 createKkvService（工厂只从 /factory 出），实际导出：${named.join(", ")}`
        );
    });

    it("解析到的 dist /factory 可 import 且导出全部工厂与装配符号（正向，「公共桶真实可用」职责）", async () => {
        const resolved = resolveViaNode("@novel-master/core/factory");
        const mod = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>;
        const named = Object.keys(mod).filter(k => k !== "default");
        assert.ok(
            named.length > 0,
            `${resolved} 解析成功但没有任何 named export，公共桶可能是空壳。`
        );
        const factorySymbols = [
            "AgentServiceFactory", "ChatServiceFactory", "CompactionFactory",
            "createKkvService", "MessageCheckpointFactory", "PersistentStateFactory",
            "createPersistentPreferences", "ProviderServiceFactory",
            "SessionFsServiceFactory",
            // SessionKkvServiceFactory 已随 G-E 撤出公开桶（service-rules §六裁决⑨无豁免）：
            // 存储出厂收回核心内部，本桶不再转出，消费方直调 internal 落点。
            "createSessionRunStateService", "SkillsServiceFactory",
            "SmartSortRuleServiceFactory", "WorkplaceServiceFactory",
            // —— layer-exports 新增域段转出件 ——
            // BuiltinTools 已收回核心不再转出（§4-07，名单探针装配走 @novel-master/core/common 的 BuiltinToolProbe /
            // resolveToolRegistry 内部内置表装配）；ToolRegistryFactory / ToolRegistry 同批归位撤出本桶；
            // vfs 内部件不转出，装配入口 VfsRuntimeFactory（§4-92）；计数器工厂已归位（构造走 service/tokenizer 的
            // @novel-master/core/common 的 IncrementalTokenCounter.create，类型走 model/tokenizer），不在本桶。
            // AbortScopeFactory 已归位 @novel-master/core/common（apps 业务 service/ipc 消费），不在本桶。
            // AbortRegistryFactory 随裁决②撤出公开面（registry 收进核心内部，登记表两端不再持有；
            // service-rules §5.4，R14），不再从本桶出厂。
            // ToolResultBlock 已归位：apps 的 tool_result 成败判定改调 ChatPresentationService.resolveOk（service/chat），不在本桶。
            "SearchConfigFactory",
            // McpConfigStoreFactory / McpConnectionManagerFactory / McpOAuthFactory 三工厂随裁决②收进
            // createMcpRuntime 组合工厂内部装配（service-rules §4.2 / §5.4，R13），不在本桶。
            "VfsRuntimeFactory",
            // 速率滑窗采样器工厂已改 @novel-master/core/common 直接导出（SlidingTokenRate.createSampler），不在本桶。
            "SkspFactory",
        ];
        for (const sym of factorySymbols) {
            assert.ok(
                named.includes(sym),
                `@novel-master/core/factory 应导出工厂/装配符号 ${sym}，实际导出：${named.join(", ")}`
            );
        }
    });

    it("src 侧（tsx paths 解析）与 dist 侧导出集合逐键一致（D-207 双向不漂移）", async () => {
        // src 侧走 tsconfig paths（tsconfig.test.json 指向 src/api/* 层路径），
        // dist 侧走 node exports。两边是同一份公共桶的两种产物形态，
        // 导出集合必须一致——不一致就说明有一侧漏了 re-export。
        // 通配出口按代表实例参与双向比对（多段与 presentation 文件粒度都在列）。
        const doubleSidedSpecs = [
            "@novel-master/core",
            "@novel-master/core/factory",
            "@novel-master/core/common",
            "@novel-master/core/common/i18n/catalog/chat",
            "@novel-master/core/common/i18n/catalog/settings",
            "@novel-master/core/service/chat",
            "@novel-master/core/service/kkv",
            "@novel-master/core/model/chat",
            "@novel-master/core/model/chat/presentation/tool-summary",
            "@novel-master/core/driver/tdbc",
        ];
        let compared = 0;
        for (const spec of doubleSidedSpecs) {
            const resolved = resolveViaNode(spec);
            const distMod = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>;
            const srcMod = (await import(spec)) as Record<string, unknown>;
            const names = (m: Record<string, unknown>) =>
                Object.keys(m).filter(k => k !== "default").sort();
            assert.deepEqual(
                names(distMod),
                names(srcMod),
                `dist 侧与 src 侧的 ${spec} 导出集合不一致（dist 是旧产物？请重新 build core）。`
            );
            compared += 1;
        }
        assert.ok(compared >= 10, `实际双向比对的说明符数 ${compared} 少于预期（model 多段实例 stored-config-validity 已随 §4-33 归位撤出）`);
    });
});
