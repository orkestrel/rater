import type { QuantitativeResult } from '@orkestrel/reason'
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
	isLineDefinition,
	isRatingDefinition,
	settleResult,
	sumAmounts,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	EXTREME_NUMBERS,
	createEngine,
	createLine,
	createLineResult,
	createLookupFailureLine,
	createQuantitativeResult,
	createQuoteRate,
	createSubject,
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
		expect(joined.value).toBe(0)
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
		expect(steps.map((step) => step.stage)).toEqual(['group', 'total'])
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
	it('a built line definition satisfies isLineDefinition', () => {
		const line = buildLineDefinition('line', 'Line', createLine('line', 10).rate, {
			description: 'd',
		})
		expect(isLineDefinition(line)).toBe(true)
	})

	it('a built rating definition satisfies isRatingDefinition', () => {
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

	it('returns a result that is what it claims', () => {
		const succeeded = createQuantitativeResult({ success: true })
		const failed = createQuantitativeResult({ refusals: [{ cause: 'required' }] })
		const unread = createQuantitativeResult({ faults: [fault] })
		expect(settleResult(succeeded)).toBe(succeeded)
		expect(settleResult(failed)).toBe(failed)
		expect(settleResult(unread)).toBe(unread)
	})

	it('says silent for a failure that names no refusal and no fault', () => {
		expect(settleResult(createQuantitativeResult()).refusals).toEqual([{ cause: 'silent' }])
	})

	it.each<[string, Partial<QuantitativeResult>, readonly string[]]>([
		['a refusal', { refusals: [{ cause: 'required' }] }, ['required', 'malformed']],
		['a fault', { faults: [fault] }, ['malformed']],
		['a value that is not a number', { value: Number.NaN }, ['malformed']],
		['an infinite value', { value: Number.POSITIVE_INFINITY }, ['malformed']],
	])('fails closed on a success beside %s', (_name, overrides, causes) => {
		const settled = settleResult(createQuantitativeResult({ success: true, ...overrides }))
		expect(settled.success).toBe(false)
		expect(settled.refusals.map((refusal) => refusal.cause)).toEqual(causes)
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
