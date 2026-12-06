# VFS 路径接口整改 — 待办方案

> 状态：**待办**。排在核心层四层重构收尾、两条线（`ui-tuning` / `refactor/mobile`）合并之后开工。
> 本文记录已经和用户对齐的边界与做法，以及已知事实；开工前按当时的代码再核对。
> 核心层内部路径在重构中会变，本文按角色描述位置。

## 1. 起因

统一路径重构之后，文件在库里住在 `/projects/<项目编号>/workplace/...` 这样的绝对路径下。重构只做了「存储层统一」，没有同步做「接口层收口」，结果内部结构从两个口子漏到了前端：

- **显示漏了**：项目工作区的面包屑直接把整条路径切开显示，用户看到「项目名 / projects / 项目名 / workplace / 设定」。这一处已在手机端修掉（`ef2070ecd`：只显示根以下各级），但修法是在前端算的，治标。
- **拼接漏了**：前端拿着项目编号、会话编号，自己按约定拼根路径。手机端数到十一处，例如

  ```ts
  const rootPath = `/projects/${projectId}/workplace`;
  runtime.workplace(`/projects/${projectId}/sessions/${sessionId}/workplace`);
  ```

## 2. 边界（用户 2026-12-06 定）

- 前端**可以**看到绝对路径，也**可以**把绝对路径回传给核心层（文件工具返回的就是绝对路径；列目录、读文件等操作都用绝对路径）。
- 前端**不可以**自己对绝对路径做拼接、截取、换算。这类计算一律由核心层做。
- 根路径要按**业务编号**向核心层要：给项目编号（或项目编号加会话编号），拿到根的绝对路径和相对路径。
- 列目录返回的每个条目同时带绝对路径和相对路径。

一句话：前端知道「项目」是合理的，前端知道「项目住在库里的哪个目录」不合理。

## 3. 用户的诊断

整个文件系统接口当初没有参考 Node 的 `fs` / `path`，所以路径操作是一个个具体需要冒出来才零散加的。对照如下：

| Node 里的 | 现状 |
|---|---|
| `path.join(a, b)` | 没有，各处用字符串模板拼 |
| `path.relative(from, to)` | 没有，前端只能自己切 |
| `path.dirname(p)` | 换了名字放在别处 |
| `path.resolve(base, p)` | 只有「规范化」，没有「相对某个根来解析」 |
| `fs.readdir` 返回名字 | 只返回绝对路径 |

核心层现有的路径工具只有：取末段名字、去掉或补上尾斜杠、把路径改挂到另一个目录下、判断是否在某前缀下、子树范围上界。核心层内部也有直接写死 `"/meta/skills/"`、`"projects/"` 字符串的地方。

## 4. 已知事实（2026-12-06 查于 `ui-tuning`）

对外的两个列目录接口：

```ts
// 工作区服务：创建时绑定一个根
interface WorkplaceService {
    readonly rootPath: string;                 // 如 /projects/<编号>/workplace
    listDir(dir: string): Promise<Result<WorkplaceDirEntry[], AppError>>;
}
type WorkplaceDirEntry =
    | { kind: "file"; path: string; mtimeMs: number; inclusionMode: InclusionMode; displayState: DisplayState }
    | { kind: "dir";  path: string; mtimeMs: number; rule: WorkplaceDirRule | undefined; fileCount: number };

// 文件系统服务：单树，入参是全树绝对路径
interface VfsService {
    list(dir: string, options?): Promise<Result<VfsListEntry[], AppError>>;
    // read / write / replace / glob / grep / mkdir / delete / renamePath / renamePrefix / resetHeadToVersion / hardDelete …
}
interface VfsListEntry { path: string; kind: VfsEntryKind; label?: string; version?: number }
```

- 入参不是项目编号，是「我要看哪个目录」的绝对路径；返回值只有绝对路径。
- `label` 是先例：统一路径后发现编号段不能直接给用户看，就在条目上加了一个「只用于展示、不许当路径用」的字段。本次需求是同一类事。
- 手机端拿服务的方式是 `runtime.workplace(<绝对路径>)`——工厂收绝对路径，正是泄露的入口。

## 5. 做法

### 5.1 路径工具向 Node 看齐

在核心层的路径工具里补齐 `join`、`relative`、`dirname`（以及需要的话 `resolve`），命名和语义照 Node 的 `path` 来。两端和核心层内部都用它，不再出现手拼的路径字符串；核心层里写死的 `/meta/skills/` 之类一并收掉。

### 5.2 按业务编号取根

服务工厂不再收绝对路径，改成收业务编号：

```ts
// 现在
runtime.workplace(`/projects/${projectId}/workplace`);

// 改成
runtime.workplace.forProject(projectId);
runtime.workplace.forSession(projectId, sessionId);
```

返回的对象里带着根路径，前端要用时从对象上取。手机端现有十一处拼接全部改成这种调用；桌面端还没盘点，开工时先数一遍。

### 5.3 列目录条目带相对路径

```ts
{ kind: "dir", path: "/projects/<编号>/workplace/设定", relativePath: "设定", … }
```

绝对路径留着给后续的读、改名、删除、移动等调用回传；相对路径给界面显示用。面包屑、路径卡片、文件历史标题、搜索结果里的路径、提示文字里带的文件名，都改用相对路径。

### 5.4 立规矩并用测试守住

「前端不许自己算绝对路径」写成一条守卫测试：两端的 `apps/` 下搜到 `/projects/${`、`/sessions/${` 这类拼接就报错。

## 6. 开工时的核对清单

- [ ] 桌面端的文件浏览器路径导航是不是也露出了 `workplace` 前缀（没看过）
- [ ] 两端除了面包屑，还有哪些地方会显示完整路径：文件历史标题、搜索结果、提示文字
- [ ] 桌面端自己拼根路径的地方有几处
- [ ] `ef2070ecd` 里手机端那段「取根以下各级」的内联逻辑，换成调用核心层的 `relative`
- [ ] 核心层内部写死的路径片段清单
- [ ] 列目录以外的方法（搜索结果、版本历史等）返回的路径要不要也带相对路径，逐个看用途

## 7. 时机说明

路径工具文件在核心层重构里没有被搬动，理论上可以提前加；但前端那十一处是实打实的改动，和重构有交叠，所以整体排在合并之后。
