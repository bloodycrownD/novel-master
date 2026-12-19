# MCP 建表与整域重写

负责人 2026-12-20 拍板：MCP 不再靠 KKV 存配置，给一张自己的表；从仓储开始，整个 MCP 域按 `nm-tmp-rule` / `nm-code-style` 重写，
方法名照模型域的写法（`queryByParams`、`updateByParams` 这一类）。

## 1. 表

源文件 `packages/core/resources/sql/schema/mcp.sql`（建表语句经 `npm run gen:sql-mapper -w @novel-master/core` 进生成物）：

```sql
CREATE TABLE IF NOT EXISTS mcp_server (
    id TEXT NOT NULL PRIMARY KEY,
    description TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    transport_type TEXT NOT NULL,
    url TEXT NOT NULL,
    auth_type TEXT NOT NULL,
    secret_ref TEXT,
    config_json TEXT NOT NULL,
    tools_json TEXT NOT NULL DEFAULT '{}',
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL
);
```

- 没有 stdio，`transport_type` 只有 `http`、`sse`，所以地址必填。
- 一个服务器一种鉴权，`auth_type` 说明是哪种，`secret_ref` 一列指向密钥表里的 bearer 或请求头；`none` 时为空。
- `config_json` 放配置项（现在是 `{"timeoutMs": 120000}`），以后加配置项往里放，不加列。
- `tools_json` 按工具名索引，值里带状态：`{"read": {"status": "enabled"}, "write": {"status": "disabled"}}`。
  只存用户动过的工具，没记录的按启用处理。
- 约束只留非空和主键，枚举值、JSON 合法性不在库里卡（归一与校验在代码里）。

## 2. 迁移

新增 `packages/core/src/internal/bootstrap/schema-migrations/mcp-v1.ts`，登记进同目录 `index.ts`，照 `skill-register-v1.ts` 的写法。
在一个事务里：读 KKV 模块 `nm-mcp` 的 `servers` 与 `disabledTools` 两份 JSON → 按数组顺序逐行写入 `mcp_server`
（`disabledTools[serverId]` 里每个名字写成 `{"status": "disabled"}`）→ 删掉这两个 KKV 键。任何一步失败整体回滚。
表里已经有行时跳过搬运。服务器编号不变，所以 `mcp/{id}/bearer|headers|oauth` 这些密钥引用不用动。
迁移只做搬运和删除，不改用户数据。

## 3. 模型（`packages/core/src/api/model/mcp/`）

只有构造的类（构造函数重载区分「已有的一行」和「新建」），照 `Project` 的写法：

- `McpServer`：`id`、`description`、`enabled`、`transportType: "http" | "sse"`、`url`、`authType: "none" | "bearer" | "oauth"`、
  `secretRef: string | null`、`settings: McpServerSettings`（`{timeoutMs}`）、`tools: Readonly<Record<string, {status: McpToolStatus}>>`、
  `createdAtMs`、`updatedAtMs`。
- `McpToolStatus = "enabled" | "disabled"`。
- 原来的 `McpServerConfig`（传输、鉴权的联合类型）、`McpServerConfigInput`、`McpDisabledTools`、`mcp-server-upsert.ts` 里的类型
  在整域重写完成时删除，调用方全部改用 `McpServer`。

## 4. 仓储（`packages/core/src/internal/domain/repository/mcp/`）

- 端口 `port/mcp-server.port.ts`：`McpServerPort`。实现 `impl/mcp-server.repository.ts`：`McpServerRepository`（不带 `Sqlite` 前缀）。
- 语句 `packages/core/resources/sql/mapper/mcp-server.mapper.xml`，namespace `mcp_server`，在 `scripts/gen-sql-mapper.mjs` 的
  `NAMESPACE_TARGETS` 登记落点 `internal/generated/sql/mcp-server`，生成物由脚本产出，不手写。
- 登记成具名行 `mcpServerRepository`：`core-rows.ts` 的行与 `CORE_SCOPE_KEYS`、`core-set.port.ts` 的类型；`test/registry/core-rows.test.ts` 的行名清单同步。
- 方法照模型仓储（`repository/model/port/model.port.ts`）：

  | 方法 | 说明 |
  |---|---|
  | `queryByParams(params: McpQueryParams)` | 可选条件 `id`、`ids`、`enabled`；按 `created_at_ms` 排序 |
  | `queryById(params)` | 点查，不存在返回 `null` |
  | `insert(server: McpServer)` | 选择性插入 |
  | `updateByParams(changes: McpChanges)` | 只改传了值的列；`authType` 与 `secretRef` 一起给一起写（改鉴权必须同时给新的 `secretRef`，可为 `null`）；返回改到的行数 |
  | `deleteByParams(params: McpDeleteParams)` | `id` 或 `ids` |
  | 备份三件 `dumpBackupRows` / `scrubBackupRows` / `restoreBackupRows` | 照模型仓储，让 `mcp_server` 进数据库备份 |

- 旧的 `mcp-config-store.repository.ts` 与它的端口在整域重写完成时删除；`mcp-connection.port.ts` 不是存储，保留。

## 5. 管理器与服务

- 管理器层（`internal/domain/manager/mcp/`）：对仓储的原子能力 + 密钥读写 + 校验归一，类形态、继承 `BaseManager`、
  依赖全部写成私有取值属性、可进事务。行名 = 类名首字母小写：`mcpManager`。
  现在「管理器却叫 `mcpConfigService`」的名字改掉；保存编排（`save-mcp-server`）、换编号编排（`rename-mcp-server`）
  并进管理器或留作管理器目录下的类，不再是对象命名空间。
- 服务层（`api/service/mcp/`）：`port/mcp.port.ts` 的 `McpService` 是两端唯一的入口，`impl/mcp.service.ts` 只做转手；
  行名 `mcpService`。方法名与管理器一致：`queryByParams`、`queryById`、`insert`、`updateByParams`、`deleteById`、
  `updateToolStatus(serverId, toolName, status)`、`renameById(oldId, server)`，加上运行时需要的连接、状态、OAuth、密钥几个。
- 连接管理器、OAuth、运行时、工具适配这几个文件行为不变，只改成用 `McpServer`、按私有取值属性取依赖。
- 备份：`mcp_server` 加进数据库备份的表清单（见 `db-backup` 下的管理器与 `provider-backup.mapper.xml` 的先例）。

## 6. 两端

- 桌面：`apps/desktop/src/main/ipc/handlers/mcp.ts`、运行时装配、`test/mcp-handlers-mock-runtime.ts` 跟着新端口改。
- 手机：按「一个功能只有一个服务」的新规范，只留 `apps/mobile/src/api/mcp/mcp.service.ts` 一个类，`implements` 核心包的 `McpService`，
  行名 `mcpService`；`lib/repository/mcp-config`、`lib/service/mcp` 整个删除，容器登记、`service-set.port.ts`、`runtime.port.ts`、启动装配同步。

## 7. 测试

- 核心 `test/mcp/` 按新形态重写；迁移要有测试（有旧数据 → 搬进表并删键；没旧数据 → 空操作；重跑幂等）。
- 两端现有 MCP 测试跟着改，断言只因为名字、路径变才动。

## 8. 分工

分三波，前一波核实过再做下一波：

1. 表、迁移、模型、仓储、登记、备份表清单（旧的 KKV 存储先留着不动，保证能编译）。
2. 管理器、服务、运行时几个文件改用新仓储与模型，删除旧的 KKV 存储和旧类型。
3. 桌面端与手机端分两个子代理并行，连同各自的测试。
