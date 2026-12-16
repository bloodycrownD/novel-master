/**
 * 按仓储类取仓储的取件口（旧写法，仓储逐个迁成行之后撤）：登记表内部行 `repos` 是它，
 * 管理器经 `this.repos.get(仓储类)` 按类取绑当代连接的仓储。开事务不在这里，在
 * `infra/tdbc/transactional.ts` 的 Transactional。
 *
 * @module infra/tdbc/logic/repository-manager
 */

import { CoreContainer } from "@/api/registry/core-container.js";
import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "./tdbc-template.js";
import type { RepositoryConstructor, RepositoryManagerPort, RepositoryRestArgs, TxRepositories } from "../ports/repository-manager.port.js";

/** 绑定一条连接（或事务连接）的模板上的按类取件口：仓储构造器的第一个参数一律是这个模板；带其余构造参数的每次现取一份。 */
export const Repositories = {
    on(owner: TdbcTemplate): TxRepositories {
        const made = new Map<RepositoryConstructor, unknown>();
        return {
            get: (ctor, ...rest) => {
                const dependency = owner;
                const target = ctor as unknown as new (dependency: never, ...rest: never[]) => unknown;
                // rest 是按该构造器自己的剩余参数表提取的（RepositoryRestArgs<C>），条件类型展开直不过构造签名的 never[]，按 TS 提示经 unknown 桥接（编译期断言，运行时同一调用）。
                if (rest.length > 0) {
                    return new target(dependency as never, ...(rest as unknown as never[])) as never;
                }
                let repo = made.get(ctor);
                if (repo === undefined) {
                    repo = new target(dependency as never);
                    made.set(ctor, repo);
                }
                return repo as never;
            },
        };
    },
};

/** 当代连接的按类取件口（登记内部行 repos，构造零参：连接在用的时候才取）。 */
export class RepositoryManager implements RepositoryManagerPort {
    /** 连接只在用的时候才取（对象装配拍板②）：install 换代换了 conn 条目，下一次取值拿到的就是新连接。 */
    private get conn(): TdbcConnection {
        return CoreContainer.get("conn");
    }

    /** 当代连接那套取件口，连同造它时用的连接：get 发现当前连接不是它就整批重造（换代后旧仓储作废）。 */
    private outside?: { readonly conn: TdbcConnection; readonly repos: TxRepositories };

    get<C extends RepositoryConstructor>(ctor: C, ...rest: RepositoryRestArgs<C>): InstanceType<C> {
        const conn = this.conn;
        if (this.outside?.conn !== conn) {
            this.outside = { conn, repos: Repositories.on(new TdbcTemplate(conn)) };
        }
        return this.outside.repos.get(ctor, ...rest);
    }
}
