import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { assertProperty, replayParameters } from "./helpers/property.mjs";

async function runFailingProperty(env) {
    const inputs = [];
    const property = fc.property(fc.array(fc.integer()), (values) => {
        inputs.push(values);
        assert(values.every((value) => value < 10));
    });
    const error = await assertProperty(property, env).then(
        () => assert.fail("失敗するはずの性質が成功しました"),
        (reason) => reason,
    );
    const report = error.message.match(
        /\{ seed: (-?\d+), path: "([\d:]+)".*\}\nCounterexample: (.+)\n/,
    );
    assert(report, error.message);
    const [, seed, path, counterexample] = report;
    return { seed, path, counterexample, inputs };
}

test("性質が失敗するとシード・path・縮小後の入力を表示する", async () => {
    const { counterexample, inputs } = await runFailingProperty({});
    const failingInputs = inputs.filter((values) =>
        values.some((value) => value >= 10),
    );
    assert.equal(counterexample, fc.stringify([failingInputs.at(-1)]));
});

test("表示されたシードだけで同じ反例にたどり着く", async () => {
    const first = await runFailingProperty({});
    assert.deepEqual(await runFailingProperty({ FC_SEED: first.seed }), first);
});

test("表示されたシードとpathで反例だけを再実行する", async () => {
    const first = await runFailingProperty({});
    const replayed = await runFailingProperty({
        FC_SEED: first.seed,
        FC_PATH: first.path,
    });
    assert.equal(replayed.counterexample, first.counterexample);
    assert.equal(replayed.inputs.length, 1);
    assert.equal(fc.stringify(replayed.inputs), first.counterexample);
});

test("再現用の環境変数が無ければシードを固定せず、不正な指定は拒否する", () => {
    assert.deepEqual(replayParameters({}), {});
    assert.throws(() => replayParameters({ FC_PATH: "0:1" }), /FC_SEED/);
    assert.throws(() => replayParameters({ FC_SEED: "abc" }), /FC_SEED/);
});
