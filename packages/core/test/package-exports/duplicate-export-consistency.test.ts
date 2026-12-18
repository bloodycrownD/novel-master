import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import * as registry from "@novel-master/core/registry";
// api/internal 重组：DepthSliceParser 已随 /compaction 桶收窄退出公开面，「重复 re-export
// 同源」命题先换到保留符号 DefaultCompactionRunService 上；对象装配「不许模块级导出
// 实例」拍板后各服务子入口只剩 type 导出（单例全数进登记表），值承载符号再换到
// registry 出口的 CoreServices——出口实例与实现源（core-services.ts）必须来自同一
// 文件（plan §7），登记表不得存在第二实例。
import {  CoreServices  } from "../../src/api/registry/core-services.js";

describe("重复 re-export 一致性", () => {
    it("registry 子入口与 core-services 源同源", () => {
        assert.equal(registry.CoreServices, CoreServices);
    });
});
