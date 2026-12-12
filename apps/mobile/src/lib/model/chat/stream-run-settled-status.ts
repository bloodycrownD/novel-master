/**
 * run 终态（事件收尾路径驱动）：事件面只产 finished / failed，interrupted 只来自
 * 重启水合、不经事件路径。原随 manager 端口文件收编；构造参数整改守卫（
 * constructor-form-static-guard）按 import 来源目录判 options 成员——端口文件在
 * lib/service 下、单元构造 options 的 onSettled 引用即红，纯数据联合按跨层数据
 * 类型惯例归 model 层，端口文件与两端实现改引此处。
 *
 * @module lib/model/chat/stream-run-settled-status
 */
export type SessionStreamRunSettledStatus = 'finished' | 'failed';
