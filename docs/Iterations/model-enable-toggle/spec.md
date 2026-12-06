# 模型启用开关 — 待办方案

> 状态：**待办**。排在核心层四层重构收尾、两条线（`ui-tuning` / `refactor/mobile`）合并之后开工。
> 本文只记录已经和用户对齐的决定和已知事实，开工前要按当时的代码再核对一遍。
> 写于核心层重构进行期间，核心层内部路径会变，本文按「仓储 / 管理器 / 服务」的角色描述位置，不写死路径。

## 1. 需求

用户可以在模型管理里把某个已保存的模型**关掉**。关掉后：

- 这个模型不出现在任何「选模型」的地方（对话的模型选择、智能体的模型选择、采样配置页、子智能体等）；
- 如果它正被某处选中（如当前会话、某个智能体的配置），要有一个明确的回落，不能让发送失败；
- 模型本身不删除，重新打开就恢复；
- 开关是**模型自身的属性**：手机端和桌面端都有，跟着云同步走。

## 2. 已定的决定

| 事项 | 决定 | 说明 |
|---|---|---|
| 存哪 | 跟着模型走，不存手机端本地偏好 | 用户 2026-12-06 否决「只存本地偏好」的路线，理由是开关是模型自己的属性，要双端一致、要同步 |
| 时机 | 等核心层重构和分词器收敛提交完、两条线合并后 | 模型表、模型类型、服务商编辑接口这些文件都在重构的搬家范围内，现在改必冲突 |
| 流程 | 先出正式方案再做 | 本文只是备忘，不是正式方案 |

## 3. 已知事实（2026-12-06 查于 `ui-tuning`）

模型表 `llm_saved_model` 没有启用字段：

```sql
CREATE TABLE IF NOT EXISTS llm_saved_model (
  id TEXT NOT NULL PRIMARY KEY,
  provider_id TEXT NOT NULL,
  vendor_model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  settings_json TEXT NOT NULL CHECK (settings_json IS NULL OR json_valid(settings_json)),
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  FOREIGN KEY (provider_id) REFERENCES llm_provider(id) ON DELETE CASCADE
);
```

对应的类型是 `SavedModel`（`id / providerId / vendorModelId / modelName / settings / createdAtMs / updatedAtMs`），设置在 `settings: SavedModelSettings` 里，整体以 JSON 存在 `settings_json` 一列。仓储接口是 `listByProvider / findById / insert / updateById / deleteById / deleteByProvider`。

## 4. 开工前要先定的一件事：加列还是放进设置

之前讨论时说的是「给表加字段、写迁移」。核对之后有一个更省的做法，开工时二选一：

**做法 A：放进 `settings_json`**（`settings.enabled`，不填视为启用）。
不用改表结构，不用写数据库迁移，不用升结构版本；设置本来就随模型走，同步、导出、导入都自动带上。代价是旧版本应用读到新字段要能忽略（取决于设置的解析对未知字段是否宽容，要查）。

**做法 B：表上加一列 `enabled`**。
语义最清楚、可以直接按列查询。代价是要改五份建表定义、写一次结构迁移、升结构版本，手机真库又要做一次不可逆的升级。

我倾向做法 A，除非设置的解析对未知字段不宽容、或者云同步不带设置。

## 5. 范围清单（开工时逐项核对）

1. **模型类型与仓储**：加 `enabled`，读写贯通。
2. **过滤口径**：所有「列出可选模型」的读口默认只给启用的；模型管理页要看到全部（含关掉的），需要一个不带过滤的读口。要分清哪些调用方该过滤、哪些不该。
3. **回落规则**：当前选中的模型被关掉时怎么办——退到同服务商的下一个启用模型，还是退到全局默认。这条要和用户确认。
4. **界面**：
   - 手机端模型管理列表每行加开关（沿用现有的开关行样式）；
   - 桌面端模型管理对应位置加同样的开关；
   - 已关掉的模型在管理页要有灰化或标记。
5. **服务商被停用时的联动**：服务商关了，下面的模型应该一起不可选，看现有逻辑是否已经覆盖，别和模型开关打架。
6. **测试**：关掉的模型不出现在各选择器；回落规则；旧数据（没有该字段）读出来是启用。

## 6. 不在范围

远程拉取页的列表不用加开关（拉下来的还没保存，谈不上启用）。
