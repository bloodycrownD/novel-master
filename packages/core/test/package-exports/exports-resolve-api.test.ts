/**
 * X4 守卫（api/internal 重组后泛化）：package.json exports 的**全部键**必须解析到
 * **公共出口 dist/api/**，而不是内部 barrel / src 源码。
 *
 * 前身是 `public-kkv-dist-resolution.test.ts`（只锁 `./kkv` → `dist/public/kkv.js` 一键）。
 * 重组后公共桶整体迁到 `dist/api/*`（plan §5），单一键的锁升级为逐键锁死：
 * 任何键解析漂回旧位置（dist/public、dist/common、dist/infra、dist/domain、src/**）都红。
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
 *   ① `packages/core/package.json` 的 `"./kkv"` exports 只有 `types` + `import`
 *      两个条件，**没有 `require` 条件**。`createRequire().resolve()` 走的是 CJS 的
 *      `require` 条件 ⇒ 直接抛 `ERR_PACKAGE_PATH_NOT_EXPORTED: './kkv' is not defined`。
 *      （包本身 `"type": "module"`，是 ESM-only。）
 *
 *   ② 换成 `import.meta.resolve()`（走 `import` 条件，本来是对的）在 tsx 下**仍然被劫持**：
 *      core 测试跑在 `tsx --tsconfig tsconfig.test.json` 下，tsx 会把
 *      `import.meta.resolve` 重写成按 tsconfig paths 解析，实测结果是
 *      `file:///.../packages/core/src/api/kkv.ts` —— 正是本测试要排除的那条路径。
 *      同理裸 `import("@novel-master/core/kkv")` 也会被接管。
 *
 * ⇒ 唯一能拿到「线上真实解析结果」的办法是**起一个不挂 tsx loader 的纯 node 子进程**，
 * 由它执行 `import.meta.resolve` 并把结果打印出来。这仍然满足约束① 的实质要求
 * ——「测试解析必须显式绕开 tsx 的 paths 接管」——只是载体从同进程的 require 换成了子进程。
 *
 * ── D-207 顺序约束 ─────────────────────────────────────────────────
 * D-207（wave-d 批次 2）曾把 `tsconfig.test.json` 的 `@novel-master/core/kkv` 从
 * 内部 barrel 改指公共桶；api/internal 重组后该映射再改指 `./src/api/kkv.ts`（plan §8）。
 * 本守卫只锁 **exports 侧**（node 真实解析必须落 dist/api），不锁 paths 侧：
 * paths 改指向后本测试无需改动，仍绿；反过来若有人把 package.json 的某个键
 * 指回内部 barrel / src，本测试必红。src 侧由
 * `public-subpath-allowlist.test.ts` 的 SUBPATHS 契约覆盖（X4.2 约束④）。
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

/** 通配出口键的代表实例（子路径片段，用时拼包名）：presentation 通配按整文件平移（plan §2.1），逐文件仍要锁解析落点。 */
const WILDCARD_PROBES: Record<string, string[]> = {
    "./domain/chat/presentation/*": [
        "domain/chat/presentation/tool-summary",
        "domain/chat/presentation/attachment-chip",
        "domain/chat/presentation/chip-keys",
        "domain/chat/presentation/rollback-confirm",
    ],
};

/**
 * 在纯 node 子进程里做一次真实的 exports 解析，绕开 tsx 的 paths 接管。
 * @returns 解析结果（文件系统路径，posix 分隔符）
 */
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

describe("exports 全键的 dist/api 解析守卫（X4，泛化版）", () => {
    it("dist/api 产物存在（否则后续断言都是假绿）", () => {
        assert.ok(
            existsSync(`${CORE_ROOT}dist/api`),
            `缺少 dist/api/。先跑 \`npm run build -w @novel-master/core\` 再跑本测试。`
        );
    });

    it("exports 全部键（含通配代表实例）解析到 dist/api 下且不进 src", () => {
        const keys = Object.keys(PKG.exports);
        assert.equal(keys.length, 37, "exports 键数漂移——新增/删除出口必须同步本守卫覆盖面与快照守卫（bootstrap 整改新增 ./factory 键，36→37）");
        let checked = 0;
        for (const key of keys) {
            // exports 键 "./abort" 对应 import 说明符 "@novel-master/core/abort"（剥掉键的 "./" 拼包名）；根键 "." 即裸包名。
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
                        `若它指向 dist/public、dist/<旧子树> 或 src/**，说明 package.json 的 "${key}" exports 被改回了重组前的路径。`
                );
                assert.ok(
                    !resolved.includes("/src/"),
                    `@novel-master/core${key} 不应解析进 src/ 源码树，实际：${resolved}`
                );
                checked += 1;
            }
        }
        assert.ok(checked >= 37, `实际解析的说明符数 ${checked} 少于键数 37`);
    });

    it("解析到的 dist 模块不再导出工厂符号（抽查 kkv：桶不转出工厂）", async () => {
        // 桶清空工厂转出后可能只剩类型导出（运行时 named 为空是合法形态），
        // 「公共桶真实可用」的空壳检查随正向职责挪到 /factory 断言，本条只锁负向。
        const resolved = resolveViaNode("@novel-master/core/kkv");
        const mod = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>;
        const named = Object.keys(mod).filter(k => k !== "default");
        assert.equal(
            named.includes("createKkvService"),
            false,
            `功能桶不应再转出工厂符号 createKkvService（工厂只从 /factory 出），实际导出：${named.join(", ")}`
        );
    });

    it("解析到的 dist /factory 可 import 且导出全部工厂符号（正向，继承原 kkv 抽查的「公共桶真实可用」职责）", async () => {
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
            "SessionFsServiceFactory", "SessionKkvServiceFactory",
            "createSessionRunStateService", "SkillsServiceFactory",
            "SmartSortRuleServiceFactory", "WorkplaceServiceFactory",
        ];
        for (const sym of factorySymbols) {
            assert.ok(
                named.includes(sym),
                `@novel-master/core/factory 应导出工厂符号 ${sym}，实际导出：${named.join(", ")}`
            );
        }
    });

    it("src 侧（tsx paths 解析）与 dist 侧导出集合逐键一致（D-207 双向不漂移）", async () => {
        // src 侧走 tsconfig paths（tsconfig.test.json 指向 src/api/*），
        // dist 侧走 node exports。两边是同一份公共桶的两种产物形态，
        // 导出集合必须一致——不一致就说明有一侧漏了 re-export。
        // 通配出口按整文件平移、无「桶 vs 产物」两态，不参与双向比对。
        let compared = 0;
        for (const key of Object.keys(PKG.exports)) {
            if (key.endsWith("*")) continue;
            const spec = key === "." ? "@novel-master/core" : `@novel-master/core/${key.replace(/^\.\//, "")}`;
            const resolved = resolveViaNode(spec);
            const distMod = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>;
            const srcMod = (await import(spec)) as Record<string, unknown>;
            const names = (m: Record<string, unknown>) =>
                Object.keys(m).filter(k => k !== "default").sort();
            assert.deepEqual(
                names(distMod),
                names(srcMod),
                `dist 侧与 src 侧的 ${key} 导出集合不一致（dist 是旧产物？请重新 build core）。`
            );
            compared += 1;
        }
        assert.ok(compared >= 36, `实际双向比对的键数 ${compared} 少于非通配键数`);
    });
});
