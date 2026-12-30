import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { comparePosts } from "../src/utils/post-order.mjs";
import { assertProperty } from "./helpers/property.mjs";

const date = fc.constantFrom(
    "2025-12-31",
    "2026-01-01",
    "2026-01-02",
    "2026-10-01",
);
const id = fc
    .array(fc.constantFrom("a", "b", "a-b", "a0", "0", "index"), {
        minLength: 1,
        maxLength: 3,
    })
    .map((segments) => segments.join("/"));
const post = fc.record({
    id,
    date,
    updated: fc.option(date, { nil: undefined }),
});
const postPair = fc.oneof(
    { weight: 4, arbitrary: fc.tuple(post, post) },
    { weight: 1, arbitrary: post.map((entry) => [entry, { ...entry }]) },
);
const posts = fc.uniqueArray(post, {
    selector: (entry) => entry.id,
    maxLength: 20,
});
const postsInTwoOrders = posts.chain((entries) =>
    fc.tuple(
        fc.constant(entries),
        fc.shuffledSubarray(entries, { minLength: entries.length }),
    ),
);

function sortPosts(entries) {
    return [...entries].sort(comparePosts);
}

function sortedJson(entries) {
    return entries.map((entry) => JSON.stringify(entry)).sort();
}

test("並べ替えても記事の増減や書き換えが起きない", () =>
    assertProperty(
        fc.property(posts, (entries) => {
            const before = sortedJson(entries);
            assert.deepEqual(sortedJson(sortPosts(entries)), before);
        }),
    ));

test("同じ記事の集まりなら入力の順にかかわらず同じ並びになる", () =>
    assertProperty(
        fc.property(postsInTwoOrders, ([entries, shuffled]) => {
            const expected = sortPosts(entries);
            assert.deepEqual(sortPosts(entries), expected);
            assert.deepEqual(sortPosts(shuffled), expected);
        }),
    ));

test("比較する二つの記事を入れ替えると結果の符号だけが反転する", () =>
    assertProperty(
        fc.property(postPair, ([a, b]) => {
            const forward = Math.sign(comparePosts(a, b));
            const backward = Math.sign(comparePosts(b, a));
            assert.equal(forward + backward, 0);
            assert.equal(forward === 0, a.id === b.id && a.date === b.date);
        }),
    ));

test("三つの記事の前後関係が循環しない", () =>
    assertProperty(
        fc.property(post, post, post, (a, b, c) => {
            for (const [x, y, z] of [
                [a, b, c],
                [a, c, b],
                [b, a, c],
                [b, c, a],
                [c, a, b],
                [c, b, a],
            ]) {
                if (comparePosts(x, y) <= 0 && comparePosts(y, z) <= 0)
                    assert(comparePosts(x, z) <= 0);
            }
        }),
    ));

test("隣どうしの記事は公開日の新しい順、同日なら記事パスの昇順に並ぶ", () =>
    assertProperty(
        fc.property(posts, (entries) => {
            const sorted = sortPosts(entries);
            for (const [index, next] of sorted.slice(1).entries()) {
                const previous = sorted[index];
                assert(
                    previous.date > next.date ||
                        (previous.date === next.date && previous.id < next.id),
                );
            }
        }),
    ));
