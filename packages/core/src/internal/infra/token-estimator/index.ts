/**
 * 启发式 token 估算的拟合层出口（core 内部消费，不进公开面）。
 *
 * @module internal/infra/token-estimator
 */

export { TokenEstimatorAccumulator, type TokenEstimatorState } from "./logic/token-estimator-accumulator.js";
export { TokenEstimatorSolver } from "./logic/token-estimator-solver.js";
export { TokenEstimatorJson } from "./logic/token-estimator-json.js";
