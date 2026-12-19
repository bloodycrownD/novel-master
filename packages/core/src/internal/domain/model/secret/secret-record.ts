/**
 * secret 表的一行：一个名字对应一段密文。
 *
 * @module domain/model/secret/secret-record
 */

export class SecretRecord {
    /** 密钥的名字，如 `provider/<服务商编号>/apiKey`。 */
    readonly ref: string;
    /** 密文，一段文本；怎么加密由 algo 说明。 */
    readonly ciphertext: string;
    /** 这一行是用哪种方式加密的。 */
    readonly algo: string;
    readonly updatedAtMs: number;

    constructor(ref: string, ciphertext: string, algo: string, updatedAtMs: number) {
        this.ref = ref;
        this.ciphertext = ciphertext;
        this.algo = algo;
        this.updatedAtMs = updatedAtMs;
    }
}
