import * as fc from "fast-check";

/**
 * @param {Record<string, string | undefined>} env
 * @returns {{seed?: number, path?: string, endOnFailure?: boolean}}
 */
export function replayParameters({ FC_SEED: seed, FC_PATH: path }) {
    if (!seed && !path) return {};
    if (!seed) throw new Error("FC_PATH は FC_SEED と一緒に指定してください。");
    if (!/^-?\d+$/.test(seed))
        throw new Error(
            `FC_SEED には失敗時に表示された seed の整数を指定してください: ${seed}`,
        );
    return path
        ? { seed: Number(seed), path, endOnFailure: true }
        : { seed: Number(seed) };
}

/**
 * @param {import("fast-check").Property<any>} property
 * @param {Record<string, string | undefined>} [env]
 */
export function assertProperty(property, env = process.env) {
    return fc.assert(property, { numRuns: 200, ...replayParameters(env) });
}
