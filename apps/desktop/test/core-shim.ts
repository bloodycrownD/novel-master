/**
 * Desktop test shim for `@novel-master/core` internals.
 *
 * @remarks
 * 撤桶导出（layout 方案四 4.2）后，仅测试使用的符号不再从 core 桶流出；
 * package.json exports 无 dist 通配键，深 subpath import 会被 Node 拒，
 * 故测试经本 shim 以相对路径直连 dist 深文件（形态对齐
 * apps/mobile/test-utils/core-shim.ts）。只补有引用的符号。
 */

export { Release } from "../../../packages/core/dist/internal/common/release.js";
export { promptWholeCache } from "../../../packages/core/dist/internal/domain/repo/tokenizer/prompt-whole-cache.js";
export { sessionApiPromptTokenCache } from "../../../packages/core/dist/internal/domain/repo/tokenizer/session-api-prompt-token-cache.js";
export { ATTACH_PROMPT_CHAR_BUDGET } from "../../../packages/core/dist/internal/domain/component/chat/attachment/attach-budget.js";
export { RuleSnapshotCodec } from "../../../packages/core/dist/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
// VfsZipBuild / VfsZipParse 生产零消费已撤面（layer-exports §4-T）：仅测试仍需，
// 经本 shim 直连 dist 深文件（对齐 apps/mobile/test-utils/core-shim.ts 同名条目）。
export { VfsZipBuild } from "../../../packages/core/dist/internal/domain/component/zip/vfs-zip-build.js";
export { VfsZipParse } from "../../../packages/core/dist/internal/domain/component/zip/vfs-zip-parse.js";
// userVfsTurnStorage / USER_VFS_TURN_ACK_TEXT 生产零消费已撤面（layer-exports §4-31 T）：
// 仅测试仍需，经本 shim 直连 dist 深文件（对齐 apps/mobile/test-utils/core-shim.ts 同名条目）。
export { userVfsTurnStorage, USER_VFS_TURN_ACK_TEXT } from "../../../packages/core/dist/internal/domain/component/chat/vfs-turn/user-vfs-turn-constants.js";
