/**
 * 登记表的类型契约（spec di §总体方案「引擎」）：RegistryAccessor 是行体内取依赖的
 * 唯一通道（可调用现取 + pick 懒载体两形态），RegistryRow 是单行工厂签名。核心包
 * 行表与手机端行表（手机端的 ServiceAccessor / RowFactory 即这两个类型的端内别名）
 * 共用此契约；本文件只有类型，不含运行时逻辑。
 *
 * @module api/common/registry
 */

/** 取件器：可调用（现取），pick 返回带 getter 的懒载体。 */
export type RegistryAccessor<TSet> = {
    /** 行体内现取条目：get('name') 直调（组装侧现取与行体读条目共用的直调形态）。 */
    <K extends keyof TSet>(name: K): TSet[K];
    /** 懒解析依赖：pick(...) 返回 getter 对象，impl 方法体读 deps.X 的那一刻才查表拿当前那套（懒解析主通道）。 */
    pick<K extends readonly (keyof TSet)[]>(...names: K): Pick<TSet, K[number]>;
};

/** 行工厂签名：行表强类型之外的查表面（rowMap 与测试访问函数用）。 */
export type RegistryRow<TSet, K extends keyof TSet> = (get: RegistryAccessor<TSet>) => TSet[K];

/** 仓储行：实例 = new 仓储类(conn 行)。与别的行是同一个工厂形态，只是多带上仓储类——事务范围容器造事务内实例时不走工厂，改用事务连接现造。 */
export const repositoryRow = <C extends new (conn: never) => InstanceType<C>>(repository: C): (<TSet extends { readonly conn: ConstructorParameters<C>[0] }>(get: RegistryAccessor<TSet>) => InstanceType<C>) & { readonly repository: C } =>
    Object.assign(<TSet extends { readonly conn: ConstructorParameters<C>[0] }>(get: RegistryAccessor<TSet>): InstanceType<C> => new repository(get("conn")), { repository });
