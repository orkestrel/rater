import type { QuantitativeResult } from '@orkestrel/reason'
import { types } from 'node:util'
import {
	createCheck,
	createFactorGroup,
	createQuantitativeDefinition,
	createStaticFactor,
	isQuantitativeResult,
} from '@orkestrel/reason'
import {
	buildLineDefinition,
	buildLineResult,
	buildMalformedResult,
	buildRatingDefinition,
	buildWorksheet,
	buildWorksheetFactor,
	buildWorksheetGroup,
	buildWorksheetStep,
	buildWorksheetSteps,
	copyResult,
	extendRatingDefinition,
	findRepeatedLines,
	findRepeatedParts,
	findUnansweredParts,
	isLineDefinition,
	isRatingDefinition,
	settleResult,
	sumAmounts,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	EXTREME_NUMBERS,
	createAnsweredResult,
	createEngine,
	createLine,
	createLineResult,
	createLookupFailureLine,
	createLyingResult,
	createQuantitativeResult,
	createQuoteRate,
	createSubject,
	hasNamedCause,
} from '../../setup.js'

describe('helpers — worksheet joins', () => {
	it('joins a factor and a group to their evaluated results', () => {
		const engine = createEngine()
		const definition = createQuoteRate()
		const result = engine.reason(createSubject({ seats: 10 }), definition)
		if (result.reasoning !== 'quantitative') throw new Error('expected a quantitative result')
		const group = definition.groups[0]
		if (group === undefined) throw new Error('expected a group')
		const factor = group.factors[1]
		if (factor === undefined) throw new Error('expected a factor')
		expect(buildWorksheetFactor(factor, result.groups[0]?.factors ?? [])).toMatchObject({
			id: 'seats',
			applied: true,
			value: 10,
		})
		expect(buildWorksheetGroup(group, result.groups)).toMatchObject({
			id: 'charge',
			applied: true,
			value: 110,
		})
		engine.destroy()
	})

	it('joins a factor to its checks beside what they read, and to what its source read', () => {
		const engine = createEngine()
		const definition = createQuoteRate()
		const result = engine.reason(createSubject({ seats: 10 }), definition)
		if (result.reasoning !== 'quantitative') throw new Error('expected a quantitative result')
		const group = definition.groups[0]
		const factor = group?.factors[1]
		if (factor === undefined) throw new Error('expected a factor')
		const joined = buildWorksheetFactor(factor, result.groups[0]?.factors ?? [])
		expect(joined.checks).toEqual([
			{ check: createCheck('seats', 'above', 0), state: 'met', actual: 10 },
		])
		expect(joined).toMatchObject({ raw: 10, actual: 10, fallback: false })
		engine.destroy()
	})

	it('defaults a group with no matching result', () => {
		const group = createFactorGroup('empty', 'sum', [])
		const joined = buildWorksheetGroup(group, [])
		expect(joined.applied).toBe(false)
		expect(Object.hasOwn(joined, 'value')).toBe(false)
		expect(joined.factors).toEqual([])
	})

	it('defaults a factor with no matching result to no checks, no source value, and no fallback', () => {
		const definition = createQuoteRate()
		const group = definition.groups[0]
		const factor = group?.factors[1]
		if (factor === undefined) throw new Error('expected a factor')
		const joined = buildWorksheetFactor(factor, [])
		expect(joined.applied).toBe(false)
		expect(Object.keys(joined)).toEqual(['id', 'name', 'applied', 'fallback', 'checks'])
		expect(joined.fallback).toBe(false)
		expect(joined.checks).toEqual([])
	})
})

describe('helpers — buildWorksheetStep and buildWorksheetSteps', () => {
	it('builds a single step row', () => {
		expect(buildWorksheetStep('total', 'quote', 'Quote', 110)).toEqual({
			stage: 'total',
			id: 'quote',
			name: 'Quote',
			value: 110,
		})
	})

	it('orders steps as applied factors, then the group, then the total', () => {
		const engine = createEngine()
		const definition = createQuoteRate()
		const result = engine.reason(createSubject({ seats: 10 }), definition)
		if (result.reasoning !== 'quantitative') throw new Error('expected a quantitative result')
		const groups = definition.groups.map((group) => buildWorksheetGroup(group, result.groups))
		const steps = buildWorksheetSteps(definition, result, groups)
		expect(steps.map((step) => step.stage)).toEqual(['factor', 'factor', 'group', 'total'])
		expect(steps.at(-1)).toMatchObject({ stage: 'total', value: 110 })
		engine.destroy()
	})

	it('emits factor rows only for applied, valued factors', () => {
		const definition = createQuantitativeDefinition('quote', 'Quote', [
			createFactorGroup('charge', 'sum', [createStaticFactor('base', 100)]),
		])
		const group = buildWorksheetGroup(
			definition.groups[0] ?? createFactorGroup('charge', 'sum', []),
			[],
		)
		const result = {
			reasoning: 'quantitative' as const,
			value: 0,
			groups: [],
			count: 0,
			success: false,
			trace: [],
			refusals: [],
			faults: [],
			repairs: [],
			defaulted: [],
		}
		const steps = buildWorksheetSteps(definition, result, [group])
		expect(steps.some((step) => step.stage === 'factor')).toBe(false)
		expect(steps.map((step) => step.stage)).toEqual(['total'])
	})
})

describe('helpers — buildWorksheet', () => {
	it('joins a definition and its result into the full audit trail, passing through trace/refusals/success', () => {
		const engine = createEngine()
		const definition = createQuoteRate()
		const result = engine.reason(createSubject({ seats: 10 }), definition)
		if (result.reasoning !== 'quantitative') throw new Error('expected a quantitative result')
		const worksheet = buildWorksheet(definition, result)
		expect(worksheet.id).toBe('quote')
		expect(worksheet.value).toBe(110)
		expect(worksheet.groups).toHaveLength(1)
		expect(worksheet.trace).toEqual(result.trace)
		expect(worksheet.refusals).toEqual(result.refusals)
		expect(worksheet.success).toBe(result.success)
		engine.destroy()
	})

	it('surfaces precision only when the definition sets it', () => {
		const engine = createEngine()
		const withPrecision = createQuantitativeDefinition(
			'quote',
			'Quote',
			[createFactorGroup('charge', 'sum', [createStaticFactor('base', 100)])],
			{ precision: 2 },
		)
		const withoutPrecision = createQuantitativeDefinition('quote', 'Quote', [
			createFactorGroup('charge', 'sum', [createStaticFactor('base', 100)]),
		])
		const withResult = engine.reason(createSubject(), withPrecision)
		const withoutResult = engine.reason(createSubject(), withoutPrecision)
		if (withResult.reasoning !== 'quantitative') throw new Error('expected a quantitative result')
		if (withoutResult.reasoning !== 'quantitative')
			throw new Error('expected a quantitative result')
		expect('precision' in buildWorksheet(withPrecision, withResult)).toBe(true)
		expect('precision' in buildWorksheet(withoutPrecision, withoutResult)).toBe(false)
		engine.destroy()
	})
})

describe('helpers — buildLineResult', () => {
	it('carries an amount only when the evaluation succeeds', () => {
		const engine = createEngine()
		const definition = createQuoteRate()
		const line = buildLineDefinition('line', 'Line', definition)
		const result = engine.reason(createSubject({ seats: 10 }), definition)
		if (result.reasoning !== 'quantitative') throw new Error('expected a quantitative result')
		const rated = buildLineResult(line, result)
		expect(rated).toMatchObject({ id: 'line', name: 'Line', amount: 110 })
		expect(rated.worksheet.success).toBe(true)
		engine.destroy()
	})

	it('omits amount on a failed evaluation', () => {
		const engine = createEngine()
		const line = createLookupFailureLine('line')
		const result = engine.reason(createSubject({ region: 'north' }), line.rate)
		if (result.reasoning !== 'quantitative') throw new Error('expected a quantitative result')
		const rated = buildLineResult(line, result)
		expect(rated.worksheet.success).toBe(false)
		expect('amount' in rated).toBe(false)
		engine.destroy()
	})
})

describe('helpers — sumAmounts', () => {
	it('sums defined amounts and returns undefined when none are defined', () => {
		expect(sumAmounts([])).toBeUndefined()
		expect(sumAmounts([createLineResult('a')])).toBeUndefined()
		expect(sumAmounts([createLineResult('a', 10), createLineResult('b', 5)])).toBe(15)
	})

	it('accumulates -0 as positive zero', () => {
		expect(Object.is(sumAmounts([createLineResult('a', -0)]), 0)).toBe(true)
	})

	it('overflows finite extreme numbers to Infinity', () => {
		const lines = EXTREME_NUMBERS.map((amount, index) => createLineResult(`s${index}`, amount))
		expect(sumAmounts(lines)).toBe(Number.POSITIVE_INFINITY)
	})

	// Helper-level pin only — the shared engine fails a non-finite value before Rater
	// ever builds a LineResult, so a NaN amount cannot arise on the real rating path.
	it('poisons the sum to NaN when any line carries a NaN amount', () => {
		const lines = [createLineResult('a', 10), createLineResult('b', Number.NaN)]
		expect(sumAmounts(lines)).toBeNaN()
	})

	// Helper-level pin only — opposing infinities never arise on the real rating
	// path; this pins the actual arithmetic (Infinity + -Infinity = NaN).
	it('poisons the sum to NaN when opposing infinities are summed', () => {
		const lines = [
			createLineResult('a', Number.POSITIVE_INFINITY),
			createLineResult('b', Number.NEGATIVE_INFINITY),
		]
		expect(Number.isNaN(sumAmounts(lines))).toBe(true)
	})
})

describe('helpers — buildLineDefinition', () => {
	it('merges overrides over the required id, name, and rate', () => {
		const rate = createLine('line', 10).rate
		const definition = buildLineDefinition('line', 'Line', rate, {
			description: 'd',
			metadata: { a: 1 },
		})
		expect(definition).toEqual({
			id: 'line',
			name: 'Line',
			rate,
			description: 'd',
			metadata: { a: 1 },
		})
	})

	it('omits optional fields when overrides are absent', () => {
		const rate = createLine('line', 10).rate
		const definition = buildLineDefinition('line', 'Line', rate)
		expect(definition).toEqual({ id: 'line', name: 'Line', rate })
	})
})

describe('helpers — buildRatingDefinition', () => {
	it('merges overrides over the required id, name, and lines', () => {
		const line = buildLineDefinition('line', 'Line', createLine('line', 10).rate)
		const definition = buildRatingDefinition('r', 'R', [line], {
			description: 'd',
			metadata: { a: 1 },
		})
		expect(definition).toEqual({
			id: 'r',
			name: 'R',
			lines: [line],
			description: 'd',
			metadata: { a: 1 },
		})
	})

	it('omits optional fields when overrides are absent', () => {
		const line = buildLineDefinition('line', 'Line', createLine('line', 10).rate)
		const definition = buildRatingDefinition('r', 'R', [line])
		expect(definition).toEqual({ id: 'r', name: 'R', lines: [line] })
	})
})

describe('helpers — validator round-trip', () => {
	it('satisfies isLineDefinition for a built line definition', () => {
		const line = buildLineDefinition('line', 'Line', createLine('line', 10).rate, {
			description: 'd',
		})
		expect(isLineDefinition(line)).toBe(true)
	})

	it('satisfies isRatingDefinition for a built rating definition', () => {
		const line = buildLineDefinition('line', 'Line', createLine('line', 10).rate)
		const rating = buildRatingDefinition('r', 'R', [line], { description: 'd' })
		expect(isRatingDefinition(rating)).toBe(true)
	})
})

describe('sumAmounts — a line that refused', () => {
	it('leaves no total, even beside lines that rated', () => {
		const rated = buildLineResult(
			buildLineDefinition('a', 'A', createQuantitativeDefinition('a', 'A', [])),
			createQuantitativeResult({ success: true }),
		)
		const refused = buildLineResult(
			buildLineDefinition('b', 'B', createQuantitativeDefinition('b', 'B', [])),
			createQuantitativeResult({ value: 0, refusals: [{ cause: 'required' }] }),
		)
		expect(sumAmounts([rated])).toBe(5)
		expect(sumAmounts([rated, refused])).toBeUndefined()
		expect(sumAmounts([])).toBeUndefined()
	})
})

describe('helpers — settleResult', () => {
	const fault = { reason: 'missing', path: 'a', expected: 'number' } as const
	const rate = createLine('answered', 5).rate

	it('returns an owned copy of a result that is what it claims', () => {
		const succeeded = createAnsweredResult()
		const failed = createQuantitativeResult({ refusals: [{ cause: 'required' }] })
		const unread = createQuantitativeResult({ faults: [fault] })
		for (const answer of [succeeded, failed, unread]) {
			const settled = settleResult(answer, rate)
			expect(settled).toEqual(answer)
			expect(settled).not.toBe(answer)
		}
	})

	it('says silent for a failure that names no refusal and no fault', () => {
		expect(settleResult(createQuantitativeResult(), rate).refusals).toEqual([{ cause: 'silent' }])
	})

	it.each<[string, Partial<QuantitativeResult>, ReadonlyArray<Record<string, unknown>>]>([
		[
			'a refusal',
			{ refusals: [{ cause: 'required' }] },
			[{ cause: 'required' }, { cause: 'malformed' }],
		],
		['a fault', { faults: [fault] }, [{ cause: 'malformed' }]],
		[
			'a value that is not a number',
			{ value: Number.NaN },
			[{ cause: 'malformed', actual: Number.NaN }],
		],
		[
			'an infinite value',
			{ value: Number.POSITIVE_INFINITY },
			[{ cause: 'malformed', actual: Number.POSITIVE_INFINITY }],
		],
		['a group the answer omits', { groups: [] }, [{ cause: 'malformed', group: 'group' }]],
	])('fails closed on a success beside %s', (_name, overrides, refusals) => {
		const settled = settleResult(createAnsweredResult(overrides), rate)
		expect(settled.success).toBe(false)
		expect(settled.refusals).toEqual(refusals)
	})

	it.each<[string, unknown]>([
		['null', null],
		['a string', 'no'],
		['an empty record', {}],
		['a logical result', { ...createQuantitativeResult(), reasoning: 'logical' }],
	])('fails an answer that is %s as malformed alone', (_name, answer) => {
		expect(settleResult(answer, rate)).toEqual(buildMalformedResult())
	})

	it('reads each member of the answer once, whatever a proxy answers on a later read', () => {
		const lying = createLyingResult(createAnsweredResult(), 'success', [true, false])
		const settled = settleResult(lying, rate)
		expect(settled.success).toBe(!hasNamedCause(settled))
		expect(settled).not.toBe(lying)
		expect(types.isProxy(settled)).toBe(false)
	})
})

describe('helpers — repeated ids in an answer', () => {
	const rate = createLine('answered', 5).rate
	const factor = { id: 'value', applied: true, value: 17, fallback: false }
	const group = { id: 'group', applied: true, value: 17, factors: [factor] }
	const contradicting = { ...group, applied: false, value: 999 }

	it.each([
		['a contradicting repeat', [group, contradicting]],
		['an identical repeat', [group, group]],
		['three entries', [group, contradicting, group]],
	])('names a group listed as %s once, and settles the answer as malformed', (_name, groups) => {
		const answer = createAnsweredResult({ groups })
		expect(findRepeatedParts(answer)).toEqual([{ group: 'group' }])
		const settled = settleResult(answer, rate)
		expect(settled.success).toBe(false)
		expect(settled.refusals).toEqual([{ cause: 'malformed', group: 'group' }])
	})

	it.each([
		['a contradicting repeat', [factor, { ...factor, applied: false, value: 999 }]],
		['an identical repeat', [factor, factor]],
		['three entries', [factor, { ...factor, value: 999 }, factor]],
	])('names a factor listed as %s once, and settles the answer as malformed', (_name, factors) => {
		const answer = createAnsweredResult({ groups: [{ ...group, factors }] })
		expect(findRepeatedParts(answer)).toEqual([{ group: 'group', factor: 'value' }])
		const settled = settleResult(answer, rate)
		expect(settled.success).toBe(false)
		expect(settled.refusals).toEqual([{ cause: 'malformed', group: 'group', factor: 'value' }])
	})

	it('names a factor repeated in each entry of a repeated group once', () => {
		const twice = { ...group, factors: [factor, factor] }
		expect(findRepeatedParts(createAnsweredResult({ groups: [twice, twice] }))).toEqual([
			{ group: 'group' },
			{ group: 'group', factor: 'value' },
		])
	})

	it('finds nothing in an answer whose ids are distinct', () => {
		expect(findRepeatedParts(createAnsweredResult())).toEqual([])
		expect(settleResult(createAnsweredResult(), rate).success).toBe(true)
	})
})

describe('helpers — copyResult', () => {
	it('copies the groups, the factors, and the checks it reads, and shares none of them', () => {
		const engine = createEngine()
		const result = engine.reason(createSubject({ seats: 10 }), createQuoteRate())
		if (result.reasoning !== 'quantitative') throw new Error('expected a quantitative result')
		const copy = copyResult(result)
		expect(copy).toEqual(result)
		expect(copy.groups).not.toBe(result.groups)
		expect(copy.groups[0]).not.toBe(result.groups[0])
		expect(copy.groups[0]?.factors[1]).not.toBe(result.groups[0]?.factors[1])
		expect(copy.groups[0]?.factors[1]?.checks).not.toBe(result.groups[0]?.factors[1]?.checks)
		engine.destroy()
	})
})

describe('helpers — findUnansweredParts', () => {
	const rate = createQuoteRate()

	it('finds an enabled group the answer omits, once, and none of its factors', () => {
		expect(findUnansweredParts(rate, createQuantitativeResult({ groups: [] }))).toEqual([
			{ group: 'charge' },
		])
	})

	it('finds each enabled factor an answered group omits', () => {
		const answer = createQuantitativeResult({
			groups: [{ id: 'charge', applied: true, value: 1, factors: [] }],
		})
		expect(findUnansweredParts(rate, answer)).toEqual([
			{ group: 'charge', factor: 'base' },
			{ group: 'charge', factor: 'seats' },
		])
	})

	it('finds nothing for a disabled group or factor, nor for a complete answer', () => {
		const definition = createQuantitativeDefinition('d', 'D', [
			createFactorGroup('a', 'sum', [
				createStaticFactor('x', 1),
				createStaticFactor('y', 1, { enabled: false }),
			]),
			createFactorGroup('b', 'sum', [createStaticFactor('z', 1)], { enabled: false }),
		])
		const answer = createQuantitativeResult({
			groups: [
				{
					id: 'a',
					applied: true,
					value: 1,
					factors: [{ id: 'x', applied: true, value: 1, fallback: false }],
				},
			],
		})
		expect(findUnansweredParts(definition, answer)).toEqual([])
	})
})

describe('helpers — findRepeatedLines', () => {
	it('finds each line whose id an earlier line holds, by its index', () => {
		const lines = ['a', 'b', 'a', 'c', 'b', 'a'].map((id) => createLine(id, 1))
		expect(findRepeatedLines(lines)).toEqual([
			{ cause: 'definition', path: ['a'], index: 2 },
			{ cause: 'definition', path: ['b'], index: 4 },
			{ cause: 'definition', path: ['a'], index: 5 },
		])
	})

	it('finds nothing in distinct lines, one line, or none', () => {
		expect(findRepeatedLines([])).toEqual([])
		expect(findRepeatedLines([createLine('a', 1)])).toEqual([])
		expect(findRepeatedLines([createLine('a', 1), createLine('b', 1)])).toEqual([])
	})
})

describe('helpers — buildMalformedResult', () => {
	it('fails with one malformed refusal and reads no value', () => {
		const result = buildMalformedResult()
		expect(result.success).toBe(false)
		expect(result.refusals).toEqual([{ cause: 'malformed' }])
		expect(isQuantitativeResult(result)).toBe(true)
	})
})

describe('helpers — extendRatingDefinition', () => {
	it('replaces matching lines in place, appends new lines, preserves omitted fields, and leaves inputs unmutated', () => {
		const base = buildLineDefinition(
			'base',
			'Base',
			createQuantitativeDefinition('base', 'Base', [
				createFactorGroup('g', 'sum', [createStaticFactor('flat', 100)]),
			]),
		)
		const fee = buildLineDefinition(
			'fee',
			'Fee',
			createQuantitativeDefinition('fee', 'Fee', [
				createFactorGroup('g', 'sum', [createStaticFactor('flat', 10)]),
			]),
		)
		const baseUpdated = buildLineDefinition(
			'base',
			'Base Updated',
			createQuantitativeDefinition('base', 'Base Updated', [
				createFactorGroup('g', 'sum', [createStaticFactor('flat', 150)]),
			]),
		)
		const origin = Object.freeze(
			buildRatingDefinition('r1', 'Original', Object.freeze([base, fee]), {
				description: 'Orig desc',
			}),
		)

		const extended = extendRatingDefinition(origin, {
			name: 'Extended',
			lines: [
				baseUpdated,
				buildLineDefinition('tax', 'Tax', createQuantitativeDefinition('tax', 'Tax', [])),
			],
		})

		expect(extended.id).toBe('r1')
		expect(extended.name).toBe('Extended')
		expect(extended.description).toBe('Orig desc')
		expect('metadata' in extended).toBe(false)
		expect('shape' in extended).toBe(false)
		expect(extended.lines.map((entry) => entry.id)).toEqual(['base', 'fee', 'tax'])
		expect(extended.lines[0]?.name).toBe('Base Updated')
		expect(isRatingDefinition(extended)).toBe(true)
		expect(origin.lines.length).toBe(2)
		expect(origin.lines[0]?.name).toBe('Base')
	})
})
