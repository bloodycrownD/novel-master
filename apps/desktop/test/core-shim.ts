/**
 * Desktop test shim for `@novel-master/core` internals.
 *
 * @remarks
 * 撤桶导出（layout 方案四 4.2）后，仅测试使用的符号不再从 core 桶流出；
 * package.json exports 无 dist 通配键，深 subpath import 会被 Node 拒，
 * 故测试经本 shim 以相对路径直连 dist 深文件（形态对齐
 * apps/mobile/test-utils/core-shim.ts）。只补有引用的符号。
 */

export { Release } from "../../../packages/core/dist/api/common/release.js";
import { CoreContainer } from "../../../packages/core/dist/api/registry/core-container.js";
// 返回类型显式注解（TS2883）：推断类型需引 dist 深文件里的类名，经 node_modules
// 的引用不可移植，故从深文件 import 类名标注（与本文件其它行的直连形态一致）。
import type { PromptWholeCache } from "../../../packages/core/dist/internal/domain/manager/tokenizer/prompt-whole-cache.manager.js";
import type { SessionApiPromptTokenCache } from "../../../packages/core/dist/internal/domain/manager/tokenizer/session-api-prompt-token-cache.manager.js";
// promptWholeCache / sessionApiPromptTokenCache 已随分词器缓存对象化补成类并登记
// 常驻内部行（core-rows.ts），经内部取件口取行实例（行缓存同代同一实例；桌面测试
// 经本 shim 直连 dist 深文件）。
export const promptWholeCache = (): PromptWholeCache => CoreContainer.get("promptWholeCache");
export const sessionApiPromptTokenCache = (): SessionApiPromptTokenCache => CoreContainer.get("sessionApiPromptTokenCache");
export { ATTACH_PROMPT_CHAR_BUDGET } from "../../../packages/core/dist/internal/domain/component/chat/attachment/attach-budget.js";
// AttachmentXmlCodec 随对象装配搬 Component 本体（方案「带业务的零件」表：服务端口与
// 实现文件删除），仅测试仍需，经本 shim 直连 dist 深文件。
export { AttachmentXmlCodec } from "../../../packages/core/dist/internal/domain/component/chat/attachment/attachment-xml-codec.js";
export { RuleSnapshotCodec } from "../../../packages/core/dist/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
// VfsZipBuild / VfsZipParse 生产零消费已撤面（layer-exports §4-T）：仅测试仍需，
// 经本 shim 直连 dist 深文件（对齐 apps/mobile/test-utils/core-shim.ts 同名条目）。
export { VfsZipBuild } from "../../../packages/core/dist/internal/domain/component/zip/vfs-zip-build.js";
export { VfsZipParse } from "../../../packages/core/dist/internal/domain/component/zip/vfs-zip-parse.js";
// userVfsTurnStorage 已随裁定五下沉撤销（layout 重构删符号）；仅测试构造仍需的
// USER_VFS_TURN_ACK_TEXT 经本 shim 直连 dist 深文件（对齐 apps/mobile/test-utils/core-shim.ts 同名条目）。
export { USER_VFS_TURN_ACK_TEXT } from "../../../packages/core/dist/internal/domain/component/chat/vfs-turn/user-vfs-turn-constants.js";
// userVfsUnifiedToolTurnFlag 已随 service-rules §一表 31 撤桶（旗标单例只经
// UserVfsTurnService 触达）；生产断言改调服务成员，测试直断旗标本体仍经本 shim 直连 dist 深文件。
export { userVfsUnifiedToolTurnFlag } from "../../../packages/core/dist/internal/infra/config/user-vfs-unified-tool-turn.js";
// DefaultAgentDefinition 已随 service-rules R1 收进 internal（默认模板统一核心一份）；
// VfsZipArchive 已随 R3 收进 internal/component/vfs（编排内部不再暴露）。仅测试仍需，
// 经本 shim 直连 dist 深文件（对齐 apps/mobile/test-utils/core-shim.ts 同名条目）。
export { DefaultAgentDefinition } from "../../../packages/core/dist/internal/domain/component/agent/stored-config-validity/index.js";
export { VfsZipArchive } from "../../../packages/core/dist/internal/domain/component/vfs/vfs-zip-archive.js";
