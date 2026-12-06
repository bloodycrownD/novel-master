/**
 * NMTP driver registry (mirrors SKSP / TDBC registry semantics).
 *
 * @module domain/manager/tokenizer/registry
 */

import type { TokenizerDriver } from "../../repo/tokenizer/port/tokenizer-driver.port.js";
import { createDriverRegistry } from "@/infra/create-driver-registry.js";

/** NMTP driver registry. */
export const TokenizerRegistry = createDriverRegistry<TokenizerDriver>({
    label: "Tokenizer",
    hint: "Call registerTokenizerNodeDriver() (CLI/Electron) or registerTokenizerRnDriver() (React Native).",
});
