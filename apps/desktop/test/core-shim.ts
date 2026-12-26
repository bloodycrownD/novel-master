/**
 * Desktop test shim for `@novel-master/core` internals.
 *
 * @remarks
 * 撤桶导出（layout 方案四 4.2）后，仅测试使用的符号不再从 core 桶流出；
 * package.json exports 无 dist 通配键，深 subpath import 会被 Node 拒，
 * 故测试经本 shim 以相对路径直连 dist 深文件（形态对齐
 * apps/mobile/test-utils/core-shim.ts）。只补有引用的符号。
 */

export { Release } from "../../../packages/core/dist/api/common/update-check/release.js";
export { ATTACH_PROMPT_CHAR_BUDGET } from "../../../packages/core/dist/internal/domain/component/chat/attachment/attachment-budget.tracker.js";
// AttachmentXmlCodec 随对象装配搬 Component 本体（方案「带业务的零件」表：服务端口与
// 实现文件删除），仅测试仍需，经本 shim 直连 dist 深文件。
export { AttachmentXmlCodec } from "../../../packages/core/dist/internal/domain/component/chat/attachment/attachment-xml-codec.js";
// VfsZipBuild / VfsZipParse 生产零消费已撤面（layer-exports §4-T）：仅测试仍需，
// 经本 shim 直连 dist 深文件（对齐 apps/mobile/test-utils/core-shim.ts 同名条目）。
export { ZipBuild as VfsZipBuild } from "../../../packages/core/dist/api/common/zip/zip-build.js";
export { ZipParse as VfsZipParse } from "../../../packages/core/dist/api/common/zip/zip-parse.js";
// userVfsTurnStorage 已随裁定五下沉撤销（layout 重构删符号）；仅测试构造仍需的
// USER_VFS_TURN_ACK_TEXT 经本 shim 直连 dist 深文件（对齐 apps/mobile/test-utils/core-shim.ts 同名条目）。
export { USER_VFS_TURN_ACK_TEXT } from "../../../packages/core/dist/internal/domain/component/chat/vfs-turn/user-vfs-turn-view.builder.js";
