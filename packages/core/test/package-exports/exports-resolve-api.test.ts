/**
 * X4 守卫（api/internal 重组后泛化）：package.json exports 的**全部键**必须解析到
 * **公共出口 dist/api/**，而不是内部 barrel / src 源码。
 *
 * layer-exports（2026-12-08）：exports 收成 9 键（根 / common / 两 catalog /
 * service/* / model/* / model/chat/presentation/* / driver/*），按域桶全部撤销。
 * 任何键解析漂回旧位置（dist/api/<平铺桶>、dist/public、dist/domain、src/**）都红。
 * di 登记表（2026-12-12）：装配出口换键 ./factory → ./registry（di 方案变更点清单）——
 * api/factory 目录随 Step 6 删除，./factory 键同步退役，键数回 9；登记表面由 ./registry
 * 承担（下方 registry 正向用例、双向比对与 T-R8）。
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
import {  existsSync, readdirSync, readFileSync  } from "node:fs";
import {  fileURLToPath, pathToFileURL  } from "node:url";
import {  describe, it  } from "node:test";

/** packages/core 根目录（本文件在 test/package-exports/ 下）。 */
const CORE_ROOT = fileURLToPath(new URL("../../", import.meta.url));

const PKG = JSON.parse(
    await import("node:fs").then((fs) => fs.readFileSync(`${CORE_ROOT}package.json`, "utf8")),
) as { exports: Record<string, { import: string }> };

/** 通配出口键的代表实例（子路径片段，用时拼包名）。 */
const WILDCARD_PROBES: Record<string, string[]> = {
    "./service/*": ["service/chat", "service/kkv", "service/agent", "service/llm-protocol"],
    // （多段捕获探测实例 model/agent/stored-config-validity 已随 §4-33 H1 归位撤出出口。）
    "./model/*": ["model/chat", "model/llm"],
    // presentation 文件粒度专用键（3 桶；rollback-confirm 撤键，import 必须失败）。
    "./model/chat/presentation/*": ["model/chat/presentation/tool-summary", "model/chat/presentation/attachment-chip", "model/chat/presentation/chip-keys"],
    // driver-system 一轮：sksp-node / llm-protocol 两实例随桶退役（撤桶探针见下方 removedKeys），
    // transport 随网络传输驱动新增；nmtp 契约随分词器退役（撤桶探针见下方 removedKeys）。
    "./driver/*": ["driver/tdbc", "driver/sksp", "driver/transport", "driver/cloud-sync"],
    // 驱动小包共用实现底座（A.2/A.5-2；2026-12-13 负责人把底座挪进 api/driver/driver-kit/，
    // 解析落 dist/api/driver/driver-kit/，仍在 dist/api 公共产物之下）。
    "./driver/driver-kit/*": ["driver/driver-kit/sksp", "driver/driver-kit/sksp-node"],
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

describe("exports 全键的 dist 解析守卫（X4，layer-exports 9 键 + driver-system ./driver/driver-kit/* 10 键版）", () => {
    it("dist/api 产物存在（否则后续断言都是假绿）", () => {
        assert.ok(
            existsSync(`${CORE_ROOT}dist/api`),
            `缺少 dist/api/。先跑 \`npm run build -w @novel-master/core\` 再跑本测试。`
        );
    });

    // 原来查「恰为 layer-exports 9 键」；driver-system 一轮（A.2/A.5-2）新增驱动小包共用
    // 实现底座出口 ./driver/driver-kit/*，回到 10 键——键数漂移（多键/少键）照旧红。
    // 原来查「全部解析到 dist/api 下」；driver-kit 底座最初解析落 dist/driver-kit/，2026-12-13
    // 负责人把它挪进 api/driver/driver-kit/ 后全部键都落 dist/api 之下（driver/driver-kit 落
    // dist/api/driver/driver-kit/，仍是公共产物、不进 src），旧平铺桶 / dist/public / src/**
    // 照旧红——仍然检查原来那件事：出口键不许解析回内部树或源码树。
    it("exports 恰为 10 键且全部解析到 dist/api 或 dist/api/driver/driver-kit 下、不进 src", () => {
        const keys = Object.keys(PKG.exports);
        assert.equal(keys.length, 10, "exports 键数漂移——目标形态 10 键（./driver/driver-kit/* 随驱动小包底座新增），新增/删除出口必须同步本守卫与快照守卫");
        let checked = 0;
        for (const key of keys) {
            const specOf = (k: string) => (k === "." ? "@novel-master/core" : `@novel-master/core/${k.replace(/^\.\//, "")}`);
            const specs = key.endsWith("*")
                ? (WILDCARD_PROBES[key] ?? assert.fail(`通配 exports 键 ${key} 缺少代表实例清单`)).map((p) => `@novel-master/core/${p}`)
                : [specOf(key)];
            for (const spec of specs) {
                const resolved = resolveViaNode(spec);
                assert.ok(
                    resolved.includes("/dist/api/") || resolved.includes("/dist/api/driver/driver-kit/"),
                    `@novel-master/core${key} 必须解析到公共出口（…/packages/core/dist/api/ 或 dist/api/driver/driver-kit/），` +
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
        assert.ok(checked >= 19, `实际解析的说明符数 ${checked} 少于预期（5 个非通配键 + 14 个通配代表实例——model 多段实例 stored-config-validity 已随 §4-33 归位撤出出口）`);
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
            // driver-system 一轮撤桶（A.2/A.3）：./driver/sksp-node 并进 driver/driver-kit/sksp-node、
            // ./driver/llm-protocol 随服务归位退役——通配键仍能字符串展开，import 必须失败。
            "@novel-master/core/driver/sksp-node",
            "@novel-master/core/driver/llm-protocol",
            // 启发式估算重构：./driver/nmtp 分词器契约随分词器整体退役——通配键仍能字符串展开，import 必须失败。
            "@novel-master/core/driver/nmtp",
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

    it("解析到的 dist /registry 可 import 且导出登记表与装配符号（正向，「公共桶真实可用」职责）", async () => {
        const resolved = resolveViaNode("@novel-master/core/registry");
        const mod = (await import(pathToFileURL(resolved).href)) as Record<string, unknown>;
        const named = Object.keys(mod).filter(k => k !== "default");
        assert.ok(
            named.length > 0,
            `${resolved} 解析成功但没有任何 named export，公共桶可能是空壳。`
        );
        const registrySymbols = [
            // 登记表实例（di 方案：取代 /factory 工厂桶的公共出口）。
            "CoreServices",
            // 密钥加密零件的启动装配对象（SecretCipherStartup.create 从
            // @novel-master/core/registry 转出）。
            "SecretCipherStartup",
        ];
        for (const sym of registrySymbols) {
            assert.ok(
                named.includes(sym),
                `@novel-master/core/registry 应导出登记表/装配符号 ${sym}，实际导出：${named.join(", ")}`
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
            "@novel-master/core/registry",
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

    // di 方案测试用例 T-R8（导出面）：① @novel-master/core/registry 的导出集合与快照一致；
    // ② @novel-master/core/factory 不再可解析（api/factory 目录删除的 Step 6 起生效——并存期
    // ./factory 键还在、仍解析到 dist/api/factory，该分支钉住旧面不漂移）；③ @novel-master/core/service/*
    // 不转出 CoreServices（登记表出口只有 ./registry 一个，服务域桶不许搭车转出装配面）。
    // ① 的快照与 public-subpath-allowlist.test.ts 的 registry 条目共用同一份
    // snapshots/public-registry-allowlist.json（单一真源，两边比对互为双保险）。
    it("T-R8: registry 导出集合与快照一致；factory 目录删除后 ./factory 不可解析（并存期钉 dist 面）；service/* 不转出 CoreServices", async () => {
        // ① registry 导出集合 == 快照（runtime 面，排序比对，多导出/漏导出都红）。
        const registrySnapshot = JSON.parse(readFileSync(`${CORE_ROOT}test/package-exports/snapshots/public-registry-allowlist.json`, "utf8")) as string[];
        const registryMod = (await import(pathToFileURL(resolveViaNode("@novel-master/core/registry")).href)) as Record<string, unknown>;
        assert.deepEqual(
            Object.keys(registryMod).filter((k) => k !== "default").sort(),
            [...registrySnapshot].sort(),
            "@novel-master/core/registry 导出集合与快照不一致（+当前 -快照）——登记表出口面变更先改快照再改出口",
        );
        // ② factory 可解析性随 api/factory 目录存在性切换：目录在（并存期）→ ./factory 仍解析到
        //    dist/api/factory；目录删（Step 6）→ ./factory 键必须同时撤、resolve 必须失败。
        if (existsSync(`${CORE_ROOT}src/api/factory`)) {
            const resolved = resolveViaNode("@novel-master/core/factory");
            assert.ok(
                resolved.includes("/dist/api/factory/"),
                `并存期 @novel-master/core/factory 应解析到 dist/api/factory，实际：${resolved}`
            );
        } else {
            let threw = false;
            try {
                resolveViaNode("@novel-master/core/factory");
            } catch {
                threw = true;
            }
            assert.ok(threw, "@novel-master/core/factory 已随 api/factory 目录删除，./factory 键必须同时撤——import/resolve 仍成功说明撤键不彻底");
        }
        // ③ service/* 各域桶零 CoreServices 转出（域清单从 service 快照文件派生，随域增删自动跟上）。
        const serviceDomains = readdirSync(`${CORE_ROOT}test/package-exports/snapshots`)
            .filter((f) => /^public-service-.+-allowlist\.json$/.test(f))
            .map((f) => f.replace(/^public-service-/, "").replace(/-allowlist\.json$/, ""))
            .filter((domain) => existsSync(`${CORE_ROOT}src/api/service/${domain}`));
        // 阈值 17：llm-protocol / message-checkpoint 两个死域及 session-run-state（run 状态收进会话行）快照已随撤桶删除，
        // persistent-preferences 等已撤服务的遗留空快照按 src 目录过滤掉（在役域 17 个）。
        //  tripwire 本意不变——快照文件再大面积丢失照样红。project / session / session-cache /
        // session-kkv / template / model 六个新 service 目录尚无快照（覆盖缺口，另行补）。
        assert.ok(serviceDomains.length >= 17, `service 域快照清单只有 ${serviceDomains.length} 个——扫描面失真时红，不静默空扫`);
        for (const domain of serviceDomains) {
            const mod = (await import(pathToFileURL(resolveViaNode(`@novel-master/core/service/${domain}`)).href)) as Record<string, unknown>;
            const named = Object.keys(mod).filter((k) => k !== "default");
            assert.equal(
                named.includes("CoreServices"),
                false,
                `@novel-master/core/service/${domain} 不应转出 CoreServices（登记表出口只有 ./registry），实际导出：${named.join(", ")}`
            );
        }
    });
});
