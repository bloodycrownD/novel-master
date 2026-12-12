/**
 * 事务复用方法标注（对象装配方案「事务入口」定稿）：写在管理器方法上，表示该方法
 * 可以在参数里收 TxRepositories、并且只能在别人的 execute 回调里被调用；没标的方法
 * 参数里不许出现 TxRepositories。没有运行时作用，纯粹给两条对查的守卫（参数带
 * TxRepositories 的方法必须有标注、带标注的方法参数里必须有 TxRepositories）当识别
 * 词。标准装饰器写法：本工程 tsconfig 未开 experimentalDecorators，用的是 TS 5+
 * 的标准方法装饰器形态（value + ClassMethodDecoratorContext）。
 *
 * @module infra/tdbc/transactional
 */

/** 事务复用方法标注：方法体为空，没有运行时作用。 */
export const Transactional = (_value: unknown, _context: ClassMethodDecoratorContext): void => {};
