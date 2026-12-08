import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import * as compaction from "@novel-master/core/service/compaction-conditions";
// api/internal 重组：DepthSlice 已随 /compaction 桶收窄退出公开面，「重复 re-export
// 同源」命题换到保留符号 DefaultCompactionRunService 上——出口服务与内部实现
// （run-compaction.service.ts 的转调体）必须来自同一文件（plan §7）。
import {  DefaultCompactionRunService  } from "../../src/api/service/compaction-conditions/impl/run-compaction.service.js";

describe("重复 re-export 一致性", () => {
    it("compaction 子入口与 run-compaction 源同源", () => {
        assert.equal(compaction.DefaultCompactionRunService, DefaultCompactionRunService);
    });
});
