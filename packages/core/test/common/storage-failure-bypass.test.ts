/**
 * C1-6 I5（双向，有牙）+ c1 P2-6：YAML 导入通道的错误标签反转判据。
 *
 * ①DB 故障不被贴「YAML 无效」标签；②YAML 语法错 / schema 违规**仍**贴「YAML 无效」。
 * ②是反转判据的牙齿——按旧的正向白名单实现时它必红。
 *
 * 纯函数级，不起 Electron / RN。
 *
 * ⚠️ **c1 P2-6：这里测的是 `normalizeSmartSortImportError` 本身，不是「重演」一遍
 * 判据**。此前本文件断言的是 `isStorageFailure` 与 `normalizeYamlError` 两个纯函数
 * 各自的行为，两端 app catch 里那对三元的组合是**测试里抄的一份**——谁把
 * `apps/mobile/.../smart-sort-rule-yaml.service.ts`（或 desktop 那份）的
 * `if (isStorageFailure(error)) throw error;` 删掉，本文件照样全绿，而它守的恰恰是
 * C1-6 I5 的一半（DB 故障误报成「YAML 无效」）。
 * 现在两端 app 调的是同一个 core 函数（desktop + mobile 两份字面量已收敛成一处），
 * 本文件直接测它 ⇒ 测的**就是**真正被执行的那段逻辑，任一端把它换成不绕过的实现
 * 就会红（接线牙齿）。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { SerializationParseText } from "@novel-master/core/common";
import {  SmartSortRuleIo  } from "../../src/internal/domain/model/smart-sort-rule/smart-sort-rule-io.js";
// TdbcError 与 Errors.normalizeSmartSortImport 同源（src）：barrel 走 dist 副本，
// 跨模块副本 instanceof 会漏判、DB 故障会被误套「YAML 无效」标签（本文件 D1 的牙齿）。
import {  TdbcError  } from "../../src/internal/infra/tdbc/errors.js";
import {  Errors  } from "../../src/internal/common/index.js";
import {  ErrorMessage  } from "../../src/internal/i18n/error-message.js";
import {  tCore  } from "../helpers/core-i18n.js";

describe("YAML 导入通道的错误标签反转判据（normalizeSmartSortImportError）", () => {
    it("T-SRTX-D1 DB 故障不被贴「YAML 无效」标签", () => {
        const dbFailure = new TdbcError("SQLITE_ERROR", "SQLITE_CONSTRAINT: 撞号");

        // 通道语义：命中即原样上抛，不经 normalizeYamlError。
        const surfaced = Errors.normalizeSmartSortImport(dbFailure);
        assert.equal(surfaced.message.includes("YAML 无效"), false,
            "DB 故障不得带上「YAML 无效」标签");
        // 且必须是**原对象**：端上 `throw` 出去后调用方要能按 TdbcError 拿到 code，
        // 包一层新 Error 会把 code 丢掉（端上错误分类依赖它）。
        assert.equal(surfaced, dbFailure,
            "存储类故障必须原样返回（不得包装），否则端上拿不到 TdbcError.code");
        assert.equal((surfaced as TdbcError).code, "SQLITE_ERROR",
            "原样返回 ⇒ code 仍在（这条守住「不包装」）");
    });

    it("T-SRTX-D2 YAML 语法错 / schema 违规仍贴「YAML 无效」标签", () => {
        // YAML 语法错（四期签名：parseText 失败沿 Result.err 回传，不再 throw）。
        const syntaxParsed = SerializationParseText.parse("rules: [", "yaml");
        const syntaxErr: unknown = syntaxParsed.ok ? null : syntaxParsed.error;
        assert.ok(syntaxErr != null, "夹具必须真的失败（否则本条无牙齿）");
        // 迁移后标签走 descriptor：message 是 key 原文，中文经 userMessageOf +
        // tCore 渲染（顺带钉住「带 messageKey 的错误能被边界翻译通道识别」）。
        const syntaxDescriptor = ErrorMessage.userOf(Errors.normalizeSmartSortImport(syntaxErr));
        assert.ok(syntaxDescriptor != null, "产品错误必须带 messageKey（否则边界翻译拿不到）");
        assert.match(tCore(syntaxDescriptor), /YAML 无效/);

        // schema 违规（缺 rules 字段）。四期签名：decode 失败沿 Result.err 回传，不再 throw。
        const schemaParsed = SmartSortRuleIo.decodeBundle({ nope: 1 });
        const schemaErr: unknown = schemaParsed.ok ? null : schemaParsed.error;
        assert.ok(schemaErr != null, "夹具必须真的失败（否则本条无牙齿）");
        const schemaDescriptor = ErrorMessage.userOf(Errors.normalizeSmartSortImport(schemaErr));
        assert.ok(schemaDescriptor != null, "产品错误必须带 messageKey");
        assert.match(tCore(schemaDescriptor), /YAML 无效/);
    });

    /**
   * 接线牙齿的补充：判据一旦被写成**正向白名单**（只让列举到的错误绕过），
   * 未列举的普通 Error 会被误判成 DB 类 ⇒「YAML 无效」标签从主路径消失。
   * 本条钉住「非 Error 的抛出值也照套前缀」（反转判据的兜底边界）。
   */
    it("T-SRTX-D3 非 Error 抛出值照套前缀（不因判据放宽而漏标签）", () => {
        const thrown: unknown = "裸字符串";
        const surfaced = Errors.normalizeSmartSortImport(thrown);
        const descriptor = ErrorMessage.userOf(surfaced);
        assert.ok(descriptor != null, "非 Error 抛出值的产品也必须带 messageKey");
        // reason = String(裸字符串)，渲染成「标签：裸字符串」（不拼 ": undefined"）
        assert.equal(
            tCore(descriptor),
            "智能排序规则 YAML 无效：裸字符串",
        );
    });
});