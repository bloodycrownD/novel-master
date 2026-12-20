/**
 * 幂等种入内置技能（当前仅 agent-config，global 域）。
 *
 * {@link BUILTIN_SKILL_NAMES} 是"内置技能名"的单一来源：服务层的新建拦截
 * （skills.service）与本 seed 共用同一份名单。global
 * 域内置名不可删门已拆除——用户或智能体删掉 agent-config 后，由本 seed 的
 * 快路径「目录缺失时补种」在下次启动兜回（删除行为本身不再拦）。
 *
 * 注意与 BuiltinProviders.seed 的差异：技能没有数据行记录（存 VFS 文件），
 * 幂等与升级语义靠 kkv 版本台账实现（与 schema_migrations 的 applied
 * 记录同构）：
 *
 * - 全新库：首种当前文案；
 * - 台账版本落后：无条件重种当前文案——内置保留名技能（不可同名新建）
 *   是官方资产而非用户数据，官方文案即权威，与 migration
 *   「版本落后就执行、不比对行内容」语义一致。想定制指南的用户可复制
 *   成新技能（内置名之外的名字），路径不受影响；
 * - 台账已当前版：仍探测 agent-config 目录——缺失（被删）即补种当前文案，
 *   其余单次 kkv 读早退。
 *
 * 文案变更流程：改 AGENT_CONFIG_SKILL_MD、AGENT_CONFIG_SEED_VERSION +1。
 *
 * @module bootstrap/skills/seed-builtin-skills
 */

import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { KkvSql } from "@/internal/generated/sql/kkv/kkv.mapper.generated.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { SKILL_ENTRY_FILE } from "@/api/model/skills/skill-entry-file.js";
import { SKILLS_ROOT } from "@/api/model/vfs/vfs-roots.js";

/**
 * 内置 agent-config 技能正文：智能体定义文件（meta/agents/*.yaml）管理指南。
 *
 * 正文里的代码块用缩进式（4 空格）而非 fenced code block，行内强调用
 * 「」——整篇避开反引号与 ${，让 TS template string 无需转义（D5）。
 *
 * 末尾 `.trimStart()` 是 no-op（首字符为 "-"）：多行字面量作为调用表达式值，
 * 避免 check-signatures 把声明误判成 RHS 拆行，文案逐字不变。
 */
export const AGENT_CONFIG_SKILL_MD = `---
name: agent-config
description: 智能体定义管理指南：直接编辑 meta/agents/ 下的 YAML 定义文件（AgentDefinition 全字段说明、提示词三区布局、完整示例与文件命名约定），用通用文件工具读写即可，改完下一轮对话生效。
---

# 智能体定义管理指南

智能体定义是 YAML 文件：全局层在 meta/agents/ 下，项目层在 projects/项目编号/meta/agents/ 下。用通用文件工具直接读写这些文件即可新建、修改、删除智能体，改完下一轮对话生效，界面上的智能体管理页看到相同结果。

## 文件命名约定

- 文件名即身份：用 agent-编号 形式（如 agent-1730123456789.yaml），全树唯一，不要求可读。
- 文件内的 name 字段是展示名：可以随意取（中文即可），派发子代理按展示名查找，因此展示名需要唯一。
- 删除智能体 = 删除对应 .yaml 文件（rm 即删）。内置 general 与内置技能 agent-config 有约束：general.yaml 删掉后会在下次启动按出厂定义补回；直接删文件即可，其余文件删除后立即生效。

## AgentDefinition 字段总览

- name（必填，string）：展示名，非空且全局唯一；task 工具按它派发子代理。
- description（可选，string）：给主 agent 看的介绍——这个 agent 擅长什么、什么时候该派它；会出现在 task 工具的候选名单里。
- mode（可选，"primary" / "subagent" / "all"，缺省按 all 解释）：
  - primary：仅用于主会话，不能被 task 工具调用；
  - subagent：仅能被 task 作为子代理调用（装配时会被强制摘除 task 工具，防递归）；
  - all：主会话与子代理调用都可以。
- prompts（可选，对象）：提示词布局，见下节三区详解。可整个省略（默认空布局：无 system、无 persist / dynamic 块）；只填 name 即可创建最简 agent。
- model（可选，string）：固定模型指针。陷阱：值是 savedModelId（保存模型的 UUID），不是模型名——填模型名会在保存时校验失败。不知道该填什么就整个字段省略，会话沿用当前模型。
- runtime（可选，对象）：
  - maxSteps：单回合最大工具步数；
  - doomLoopThreshold / doomLoopCrossRoundWindow：死循环检测阈值与跨回合窗口。
- tools（可选，对象）：工具策略，allow / deny 两个数组二选一（同时给会校验失败），元素必须是已注册工具名；缺省 = 全部已注册工具可用。工具名拼错会在保存校验时报具体名字。

## prompts 三区布局

prompts 承载 agent 的全部提示词配置：

- system（可选，string，单段）：系统提示词，映射 API 的 system 字段。整个 agent 只有一段 system，不要拆多段。
- persist（可选，数组，缺省空数组）：持久区文本块，按顺序组成开场对话（user / assistant 剧本）。块形态：

      { "name": "块名", "type": "text", "role": "user", "content": "内容" }

  陷阱：persist 只收 type 为 "text" 的块。旧编辑器的过渡态 worktree 块（type 为 "worktree"）读入时会被剥成文本，但 definition 写出时必须 omit——不要带 worktree 块。
- persistEnabled（可选，boolean，缺省 false）：持久区开关；false 时 persist 数组保留但不参与组装。
- dynamic（可选，数组，缺省空数组）：动态区文本块，形态同 persist。需要按上下文动态注入的内容放这里。
- dynamicEnabled（可选，boolean，缺省 false）：动态区开关。
- workplace（可选，string）：常驻工作区的助手确认语。陷阱：这是非空字符串，不是布尔——旧格式的 true 会被兼容读成「【done】」，但写出必须是字符串（开 = 非空字符串；关 = 整个字段省略）。开启后 agent 会话带常驻工作区，助手看到工作区内容后回一句确认语。
- customAttach（可选，string）：自定义附加信息，运行时以纯文本注入；开 = trim 后非空，关 = 省略。
- skillsEnabled（可选，boolean，缺省 true）：技能能力总开关。陷阱：置 false 会联动摘除 skill 工具并不注入技能索引（用户显式 $ 引用不受影响）——这个 agent 不能再用 skill load。
- skillsPrefix（可选，string）：技能索引段前缀语；缺省用默认文案，一般不用改。

## 完整示例（YAML）

最小可用示例（仅 name + prompts）：

    schemaVersion: 1
    name: translator
    description: 把选定章节翻译成英文，保留叙事节奏
    mode: all
    prompts:
      system: 你是资深中文小说英译者，译文自然流畅，不逐字硬译。
      persistEnabled: true
      persist:
        - name: greet
          type: text
          role: user
          content: 请准备开始翻译任务。
        - name: ready
          type: text
          role: assistant
          content: 准备完毕，请提供原文。
      dynamicEnabled: false
      dynamic: []

进阶示例（workplace / runtime / tools / mode）：

    schemaVersion: 1
    name: editor
    description: 在常驻工作区里做章节级修改稿
    mode: subagent
    model: 0f9a3b2e-1c4d-4e5f-8a7b-9c0d1e2f3a4b
    prompts:
      system: 你是小说编辑，改稿保留作者声音。
      dynamicEnabled: true
      dynamic:
        - name: focus
          type: text
          role: user
          content: 本轮只处理当前章节。
      workplace: 我看到工作区了
      customAttach: 修改稿统一放 work/ 目录。
    runtime:
      maxSteps: 40
    tools:
      deny: ["curl"]

示例里的 model 值是占位 UUID，使用时换成真实 savedModelId，不要照抄。

## 操作注意事项

- 同层内两个文件的展示名重复会让 task 派发报歧义——新建文件前先列目录确认没有同名展示名；项目层与全局层的同名展示名不冲突（项目层覆盖全局层生效）。
- 文件写坏（YAML 语法错或字段不合规）时该智能体在清单中标为损坏、不参与派发，其余智能体不受影响；修正或删除该文件即可恢复。
- 智能体管理页与文件看到的是同一批文件：管理页保存 = 改文件，直接改文件 = 管理页刷新后可见。
`.trimStart();

/** 内置 agent-config 技能的 seed 内容版本（文案变更时 +1 并归档旧文案）。 */
export const AGENT_CONFIG_SEED_VERSION = 4;

/** seed 台账的 kkv 位置（module/key）。 */
const SEEDS_MODULE = "nm-seeds";
const AGENT_CONFIG_LEDGER_KEY = "agent-config";

/**
 * 内置技能 seed 操作族。
 */
export const BuiltinSkills = {
    /**
   * 版本化种入内置技能（bootstrap 事务之后的公共路径，快/慢分支共用）。
   * 版本落后即无条件重种，不比对现存内容；台账已当前版仍探测 agent-config
   * 目录，缺失（被用户/智能体经文件工具删除）时补种——自愈路径，
   * 与 general.yaml 缺失重种同型。
   *
   * WHY 走 SkillsManager（服务门面之下的实现宿主）而非直写 VFS：多一层技能名 / 路径校验
   * 与领域语义。只能在 bootstrap 事务之外调用（技能读写经
   * VfsManager 另起连接级装配，事务内嵌套冲突）——技能正文
   * 存 VFS（vfs_entry/revision/内容寻址 blob），migration 事务内裸写等于
   * 重实现一遍 VFS 写路径，故升级逻辑挂本 seed 而非 SCHEMA_MIGRATIONS。
   *
   * 错误通道迁移四期：SkillsManager 已是 Result 通道，本函数把已知读/写
   * 失败经 `Result` 返回，决定权交给调用方——唯一调用方
   * novel-master-bootstrap 按 `!ok` 分支记日志不阻断启动（SQL 级未知异常
   * 仍走 throw，由调用方原 catch 收口）。
   *
   * nm-style: keep-public — 唯一生产调用点在 novel-master-bootstrap.ts，测试直接引用 seed 行为。
   */
    async seed(conn: TdbcConnection): Promise<Result<void, AppError>> {
        const ledgerRows = await new TdbcTemplate(conn).query<{ value: string }>(KkvSql.getValueByKey, { module: SEEDS_MODULE, key: AGENT_CONFIG_LEDGER_KEY });
        const appliedVersion = ledgerRows.length === 0 ? null : Number.parseInt(String(ledgerRows[0]!.value), 10);
        // manager 依赖已收进类内取值属性（对象装配拍板②）：repos / 单树 VFS 经
        // 内部行取，构造无参（§5.4：SkillsServiceFactory.createManager 撤公开成员，
        // core 内部装配不受公开面约束）；「管理器全部托管」——生产代码不 new 管理器类，
        // 这里经内部行 skillsManager 取（与 skills 服务行同一实例，行为与原现造一致）。
        const manager = CoreContainer.get("skillsManager");
        const existing = await manager.queryByParams({ domain: "global", name: "agent-config" }).result;
        if (existing.kind === "failed") {
            return Result.err(existing.error);
        }
        if (existing.kind === "cancelled" || existing.kind === "replaced") {
            return Result.err(new AppError("SKILL_NOT_FOUND", { detail: "builtin skill query interrupted", skillName: "agent-config" }));
        }
        const exists = existing.value.some((skill) => skill.source != null);
        // 台账已当前版且技能还在 → 快路径无事可做；技能缺失（被删）即使版本
        // 当前也落到下方补种（T-AG2 的「删除 agent-config 后启动补种」）。
        if (exists && appliedVersion != null && appliedVersion >= AGENT_CONFIG_SEED_VERSION) {
            return Result.ok(undefined);
        }
        // 版本落后或技能缺失：写当前文案（首种/补种经 VFS 直接写出内置正文；
        // 版本落后重种经管理器的 SKILL.md 原文更新通道覆盖，不保留 status）。
        if (exists) {
            const updated = await manager.updateByParams({ location: { domain: "global", name: "agent-config" }, source: AGENT_CONFIG_SKILL_MD });
            if (!updated.ok) {
                return Result.err(updated.error);
            }
        } else {
            const written = await CoreContainer.get("vfsManager").write(`${SKILLS_ROOT}/agent-config/${SKILL_ENTRY_FILE}`, AGENT_CONFIG_SKILL_MD);
            if (!written.ok) {
                return Result.err(written.error);
            }
        }
        await new TdbcTemplate(conn).execute(KkvSql.upsert, { module: SEEDS_MODULE, key: AGENT_CONFIG_LEDGER_KEY, value: String(AGENT_CONFIG_SEED_VERSION) });
        return Result.ok(undefined);
    },
} as const;
