/**
 * api/factory 布局守卫：根下除 index.ts 外不许有 .ts 文件。
 *
 * api/factory 的既定形态是「一个功能一个子目录」（agent/、chat/、kkv/、provider/
 * 等），根平铺的按功能分组出口文件（abort.ts、mcp.ts、search.ts、sksp.ts、
 * tokenizer.ts、vfs.ts）已全部归位功能子目录，index.ts 是根下唯一的 .ts——
 * 根下再出现平铺 .ts 即红。
 *
 * 夹具用例往临时目录写同一形态的树跑同一套收集器，证明守卫有牙
 * （service-layer-boundary.test.ts 同款做法）。
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

const FACTORY_ROOT = join(import.meta.dirname, "../../src/api/factory");

/** 根平铺 .ts 收集器：factory 目录一级（不递归）除 index.ts 外的 .ts 文件名。 */
function flatRootTsFiles(factoryDir: string): string[] {
    return readdirSync(factoryDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(".ts") && e.name !== "index.ts")
        .map((e) => e.name)
        .sort();
}

describe("api/factory 布局守卫", () => {
    it("根下除 index.ts 外没有 .ts 文件（一个功能一个子目录）", () => {
        const offenders = flatRootTsFiles(FACTORY_ROOT);
        assert.deepEqual(
            offenders,
            [],
            `api/factory 根下出现平铺 .ts 文件：\n${offenders.join("\n")}\n——出口文件归位对应功能子目录，根下只留 index.ts`,
        );
    });

    it("守卫有牙（夹具）：根下平铺 .ts 被报出，index.ts 与子目录文件放行", () => {
        const root = mkdtempSync(join(tmpdir(), "nm-factory-layout-"));
        try {
            mkdirSync(join(root, "abort"), { recursive: true });
            writeFileSync(join(root, "index.ts"), "export {};\n");
            writeFileSync(join(root, "abort", "abort-registry-factory.ts"), "export {};\n");
            writeFileSync(join(root, "stray.ts"), "export {};\n");
            assert.deepEqual(
                flatRootTsFiles(root),
                ["stray.ts"],
                "根平铺 .ts（index.ts 除外）必须被收集器拦下——真实目录检查走同一收集器",
            );
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});
