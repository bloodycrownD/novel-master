/**
 * api/registry 布局守卫：根下只许有最终项目结构列出的六个文件。
 *
 * di 登记表落地（api/factory 整目录退役）后，装配面收进 api/registry，既定形态
 * 是根下六个 .ts：core-services.ts、core-rows.ts、core-set.port.ts、
 * sksp-startup.ts、index.ts、core-container.ts（引擎另住 api/common/registry）。
 * 第六个 core-container.ts 是对象装配方案的内部取件口（拍板⑤：持有者形态住
 * api/registry/core-container.ts，不进 index.ts 出口）。根下再出现名单外的
 * .ts 即红。
 *
 * 夹具用例往临时目录写同一形态的树跑同一套收集器，证明守卫有牙
 * （service-layer-boundary.test.ts 同款做法）。
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

const REGISTRY_ROOT = join(import.meta.dirname, "../../src/api/registry");

/** 登记表出口根下允许的六个文件（di 方案 §最终项目结构 + 对象装配拍板⑤的内部取件口）。
 * sksp-startup.ts 已更名为 secret-cipher-startup.ts（src 侧改名）；旧条目按「不删已有条目」保留。 */
const REGISTRY_ROOT_FILES: readonly string[] = ["core-services.ts", "core-rows.ts", "core-set.port.ts", "sksp-startup.ts", "secret-cipher-startup.ts", "index.ts", "core-container.ts"];

/** 名单外 .ts 收集器：registry 目录一级（不递归）不在允许名单内的 .ts 文件名。 */
function flatRootTsFiles(registryDir: string): string[] {
    return readdirSync(registryDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(".ts") && !REGISTRY_ROOT_FILES.includes(e.name))
        .map((e) => e.name)
        .sort();
}

describe("api/registry 布局守卫", () => {
    it("根下只许有最终项目结构列出的六个文件", () => {
        const offenders = flatRootTsFiles(REGISTRY_ROOT);
        assert.deepEqual(
            offenders,
            [],
            `api/registry 根下出现名单外的 .ts 文件：\n${offenders.join("\n")}\n——登记表出口收进既定六文件，新增出口先改方案再落目录`,
        );
    });

    it("守卫有牙（夹具）：根下名单外 .ts 被报出，名单内文件与子目录放行", () => {
        const root = mkdtempSync(join(tmpdir(), "nm-registry-layout-"));
        try {
            mkdirSync(join(root, "sub"), { recursive: true });
            writeFileSync(join(root, "index.ts"), "export {};\n");
            writeFileSync(join(root, "core-services.ts"), "export {};\n");
            writeFileSync(join(root, "sub", "core-rows.ts"), "export {};\n");
            writeFileSync(join(root, "stray.ts"), "export {};\n");
            assert.deepEqual(
                flatRootTsFiles(root),
                ["stray.ts"],
                "根下名单外 .ts 必须被收集器拦下——真实目录检查走同一收集器",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
