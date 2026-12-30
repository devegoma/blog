import assert from "node:assert/strict";
import test from "node:test";
import * as fc from "fast-check";
import { createPostSchema } from "../src/data/post-schema.mjs";
import { assertProperty } from "./helpers/property.mjs";

const hour = 60 * 60 * 1000;
const day = 24 * hour;

function daysInMonth(year, month) {
    if (month === 2)
        return year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0)
            ? 29
            : 28;
    return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function formatDate(year, month, dayOfMonth) {
    return [
        String(year).padStart(4, "0"),
        String(month).padStart(2, "0"),
        String(dayOfMonth).padStart(2, "0"),
    ].join("-");
}

const year = fc.oneof(
    fc.integer({ min: 1, max: 9999 }),
    fc.constantFrom(1900, 2000, 2024, 2026, 2100),
);
const month = fc.oneof(
    { weight: 2, arbitrary: fc.integer({ min: 1, max: 12 }) },
    { weight: 1, arbitrary: fc.constant(2) },
);
const realDate = fc.tuple(year, month).chain(([y, m]) => {
    const lastDay = daysInMonth(y, m);
    return fc
        .oneof(fc.integer({ min: 1, max: lastDay }), fc.constant(lastDay))
        .map((d) => formatDate(y, m, d));
});
const dayAfterMonthEnd = fc
    .tuple(year, fc.constantFrom(2, 4, 6, 9, 11))
    .chain(([y, m]) =>
        fc
            .integer({ min: daysInMonth(y, m) + 1, max: 31 })
            .map((d) => formatDate(y, m, d)),
    );
const outOfRange = (max) =>
    fc.oneof(fc.constant(0), fc.integer({ min: max + 1, max: 99 }));
const unrealDate = fc.oneof(
    { weight: 3, arbitrary: dayAfterMonthEnd },
    {
        weight: 1,
        arbitrary: fc
            .tuple(year, outOfRange(12), fc.integer({ min: 1, max: 28 }))
            .map((parts) => formatDate(...parts)),
    },
    {
        weight: 1,
        arbitrary: fc
            .tuple(year, fc.integer({ min: 1, max: 12 }), outOfRange(31))
            .map((parts) => formatDate(...parts)),
    },
);

const timeOfDay = fc.oneof(
    fc.integer({ min: 0, max: day - 1 }),
    fc.integer({ min: 15 * hour - 2, max: 15 * hour + 2 }),
);
const now = fc
    .tuple(fc.integer({ min: 0, max: Date.UTC(2100, 0, 1) / day }), timeOfDay)
    .map(([days, time]) => new Date(days * day + time));
const daysFromToday = fc.oneof(
    { weight: 4, arbitrary: fc.integer({ min: -3, max: 1 }) },
    { weight: 1, arbitrary: fc.integer({ min: -20_000, max: 20_000 }) },
);

function tokyoDate(instant, offsetInDays) {
    return new Date(instant.getTime() + 9 * hour + offsetInDays * day)
        .toISOString()
        .slice(0, 10);
}

function validate(instant, input) {
    return createPostSchema({}, instant).safeParse({
        title: "記事",
        ...input,
    });
}

function invalidFields(result) {
    return [
        ...new Set(result.error?.issues.map((issue) => issue.path[0])),
    ].sort();
}

test("下書きは実在する日付なら前後関係や未来日を問わず受け入れて保持する", () =>
    assertProperty(
        fc.property(
            now,
            fc.record(
                { date: realDate, updated: realDate },
                { requiredKeys: [] },
            ),
            fc.constantFrom({}, { draft: true }),
            (instant, dates, state) => {
                const result = validate(instant, { ...dates, ...state });
                assert(result.success, result.error?.message);
                assert.equal(result.data.draft, true);
                assert.equal(result.data.date, dates.date);
                assert.equal(result.data.updated, dates.updated);
            },
        ),
    ));

test("公開日と更新日の実在しない年月日を公開記事でも下書きでも拒否する", () =>
    assertProperty(
        fc.property(
            now,
            fc.constantFrom("date", "updated"),
            unrealDate,
            fc.boolean(),
            (instant, field, value, draft) => {
                const result = validate(instant, {
                    date: tokyoDate(instant, 0),
                    draft,
                    [field]: value,
                });
                assert.equal(result.success, false);
                assert(invalidFields(result).includes(field));
            },
        ),
    ));

test("公開記事は公開日、更新日、日本時間の今日がこの順のときだけ受け入れる", () =>
    assertProperty(
        fc.property(
            now,
            daysFromToday,
            fc.option(daysFromToday, { nil: undefined, freq: 4 }),
            (instant, dateOffset, updatedOffset) => {
                const result = validate(instant, {
                    date: tokyoDate(instant, dateOffset),
                    updated:
                        updatedOffset === undefined
                            ? undefined
                            : tokyoDate(instant, updatedOffset),
                    draft: false,
                });
                const expected = [];
                if (dateOffset > 0) expected.push("date");
                if (updatedOffset > 0 || updatedOffset < dateOffset)
                    expected.push("updated");
                assert.deepEqual(invalidFields(result), expected);
                assert.equal(result.success, expected.length === 0);
            },
        ),
    ));
