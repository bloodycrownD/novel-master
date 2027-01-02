/**
 * 增量队列：流式请求的生产端往里 push，消费端用 next 逐个取；close 之后 next 立刻结束。
 *
 * 只有一步流式请求在用：协议层把解析出来的增量推进来，运行循环在旁边一个一个取。等待中的 next
 * 在 close 那一刻结束，所以请求被按停、循环不会干等下一个增量。
 *
 * @module api/common/cancel/stream-queue
 */

export class StreamQueue<E> {
    private readonly pending: E[] = [];
    private closed = false;
    private waiter: ((result: IteratorResult<E>) => void) | null = null;

    /** 写成箭头属性：协议层把它直接交给解析器当交增量的函数，不带 `this` 也能用。 */
    readonly push = (value: E): void => {
        if (this.closed) {
            return;
        }
        const waiter = this.waiter;
        this.waiter = null;
        if (waiter != null) {
            waiter({ done: false, value });
            return;
        }
        this.pending.push(value);
    };

    /** 取下一个增量；队列空且没关时等，关了就结束。只有一个消费方。 */
    next(): Promise<IteratorResult<E>> {
        if (this.pending.length > 0) {
            return Promise.resolve({ done: false, value: this.pending.shift() as E });
        }
        if (this.closed) {
            return Promise.resolve({ done: true, value: undefined as never });
        }
        return new Promise((resolve) => {
            this.waiter = resolve;
        });
    }

    close(): void {
        this.closed = true;
        const waiter = this.waiter;
        this.waiter = null;
        waiter?.({ done: true, value: undefined as never });
    }
}
