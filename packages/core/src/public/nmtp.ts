/**
 * NMTP (Novel Master Tokenizer Protocol): driver port, registry, and helpers.
 *
 * Zero platform dependencies in this module; drivers register via
 * {@link TokenizerRegistry.register}.
 *
 * @module public/nmtp
 */

export type { TokenizerDriver } from "../domain/repo/tokenizer/port/tokenizer-driver.port.js";
export { TokenizerRegistry } from "../domain/manager/tokenizer/registry.manager.js";
