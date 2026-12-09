import type { ContractShape } from '@orkestrel/contract'
import type {
	LogicalResult,
	QuantitativeDefinition,
	QuantitativeResult,
	ReasonEventMap,
} from '@orkestrel/reason'
import type { LineDefinition, LineResult, RaterEventMap } from '@src/core'
import {
	isContractError,
	isRecord,
	numberShape,
	objectShape,
	optionalShape,
	seededRandom,
	stringShape,
} from '@orkestrel/contract'
import {
	createCheck,
	createFactorGroup,
	createFieldFactor,
	createLookupFactor,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createReason,
	createStaticFactor,
} from '@orkestrel/reason'
import * as core from '@src/core'
import {
	buildLineDefinition,
	buildRatingDefinition,
	createRater,
	isRaterError,
	isRatingDefinition,
	projectRatingResult,
	ratingDefinitionContract,
	ratingResultContract,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { captureError, createRecorder, invokeUnchecked } from '@orkestrel/test'
import {
	createAnsweredResult,
	createCheckFailureLine,
	createEngine,
	createLine,
	createLookupFailureLine,
	createLyingResult,
	createQuantitativeResult,
	createQuoteRate,
	createStubEngine,
	createSubject,
	createTotalRecorder,
	deepFreeze,
	hasNamedCause,
} from '../../setup.js'

describe('Rater — line selection', () => {
	it('evaluates only the supplied lines, exactly once per line', () => {
		const engine = createEngine()
		const recorder = createRecorder<ReasonEventMap['reason']>()
		engine.emitter.on('reason', recorder.handler)
		const rater = createRater({ engine })
		const a = createLine('a', 10)
		const b = createLine('b', 20)
		const result = rater.rate([a, b], createSubject())
		expect(result.lines.map((line) => line.id)).toEqual(['a', 'b'])
		expect(recorder.count).toBe(2)
		expect(
			recorder.calls.map((call) =>
				call[0].reasoning === 'quantitative' ? call[0].value : undefined,
			),
		).toEqual([10, 20])
		rater.destroy()
		engine.destroy()
	})

	it('never evaluates an omitted line, even one authored alongside the rated ones', () => {
		const engine = createEngine()
		const recorder = createRecorder<ReasonEventMap['reason']>()
		engine.emitter.on('reason', recorder.handler)
		const rater = createRater({ engine })
		const rated = createLine('rated', 10)
		const omitted = createLine('omitted', 999)
		const catalog = buildRatingDefinition('catalog', 'Catalog', [rated, omitted])
		const result = rater.rate([rated], createSubject())
		expect(catalog.lines.map((line) => line.id)).toEqual(['rated', 'omitted'])
		expect(result.lines.map((line) => line.id)).toEqual(['rated'])
		expect(recorder.count).toBe(1)
		expect(
			recorder.calls.some((call) => call[0].reasoning === 'quantitative' && call[0].value === 999),
		).toBe(false)
		rater.destroy()
		engine.destroy()
	})
})

describe('Rater — result shape', () => {
	it('carries id, name, worksheet, and amount only on a successful worksheet in LineResult', () => {
		const rater = createRater()
		const result = rater.rate(
			[createLine('ok', 10), createLookupFailureLine('bad')],
			createSubject({ region: 'north' }),
		)
		const ok = result.lines.find((line) => line.id === 'ok')
		const bad = result.lines.find((line) => line.id === 'bad')
		if (ok === undefined || bad === undefined) throw new Error('expected both line results')
		expect(Object.keys(ok)).toEqual(['id', 'name', 'amount', 'worksheet'])
		expect(Object.keys(bad)).toEqual(['id', 'name', 'worksheet'])
		rater.destroy()
	})

	it('carries its channels and total only when defined in RatingResult', () => {
		const rater = createRater()
		const withTotal = rater.rate([createLine('a', 10)], createSubject())
		const withoutTotal = rater.rate(
			[createLookupFailureLine('bad')],
			createSubject({ region: 'north' }),
		)
		expect(Object.keys(withTotal)).toEqual([
			'lines',
			'total',
			'success',
			'refusals',
			'faults',
			'repairs',
			'defaulted',
		])
		expect(Object.keys(withoutTotal)).toEqual([
			'lines',
			'success',
			'refusals',
			'faults',
			'repairs',
			'defaulted',
		])
		rater.destroy()
	})

	it('exposes none of the removed program-era symbols from the barrel', () => {
		const removed = [
			'buildEvidence',
			'buildEvidenceRows',
			'isEvidence',
			'evidenceShape',
			'combineEligibilities',
			'isEligibility',
			'deriveStatus',
			'decideEligibility',
			'aggregateSums',
			'tallySubject',
			'passDefinition',
			'noticeDefinition',
			'aggregateDefinition',
			'interpolateMessage',
			'rulingDefinition',
			'isRuling',
			'isNotice',
			'isPassDefinition',
			'isAggregateDefinition',
			'isRulings',
			'isDecision',
			'isStatus',
			'isEffect',
			'isProgramDefinition',
			'describeComparison',
			'describeValue',
			'describePremise',
			'describeExpression',
			'logicalPremises',
			'findRule',
			'rulesToDeterminations',
			'authorityToDeterminations',
			'noticesToDeterminations',
			'filterLineDeterminations',
			'filterProgramDeterminations',
			'deriveDeterminationEligibility',
			'hasReservedKey',
			'assertSubject',
			'aggregateGroups',
			'aggregateProjection',
			'aggregateRecord',
			'emptySums',
			'emptyTallies',
			'completeTallies',
			'Program',
			'ProgramManager',
			'premiseCheck',
			'checkPremises',
		]
		for (const name of removed) {
			expect(Object.hasOwn(core, name)).toBe(false)
		}
	})
})

describe('Rater — quantitative-only dispatch', () => {
	it('dispatches only quantitative definitions when the injected engine also carries a logical reasoner', () => {
		const engine = createEngine({ logical: true })
		const recorder = createRecorder<ReasonEventMap['reason']>()
		engine.emitter.on('reason', recorder.handler)
		const rater = createRater({ engine })
		rater.rate([createLine('a', 10), createLine('b', 20)], createSubject())
		expect(recorder.count).toBe(2)
		expect(recorder.calls.every((call) => call[0].reasoning === 'quantitative')).toBe(true)
		rater.destroy()
		engine.destroy()
	})

	it('rates with a self-owned rater when no logical reasoner exists anywhere in the process', () => {
		const rater = createRater()
		const result = rater.rate([createLine('a', 10)], createSubject())
		expect(result.success).toBe(true)
		expect(result.total).toBe(10)
		rater.destroy()
	})
})

describe('Rater — rating failures', () => {
	it('fails the line and rating on a missing lookup key with no fallback on a required factor', () => {
		const rater = createRater()
		const result = rater.rate([createLookupFailureLine('line')], createSubject({ region: 'north' }))
		const line = result.lines[0]
		if (line === undefined) throw new Error('expected a line result')
		expect(line.worksheet.success).toBe(false)
		expect(line.amount).toBeUndefined()
		expect(line.worksheet.refusals.map((refusal) => refusal.cause)).toEqual(['source'])
		expect(result.refusals.map((refusal) => refusal.cause)).toEqual(['source'])
		expect(result.success).toBe(false)
		rater.destroy()
	})

	it('fails the line and rating on a failed required check factor', () => {
		const rater = createRater()
		const result = rater.rate([createCheckFailureLine('line')], createSubject({ age: 25 }))
		const line = result.lines[0]
		if (line === undefined) throw new Error('expected a line result')
		expect(line.worksheet.success).toBe(false)
		expect(line.amount).toBeUndefined()
		expect(line.worksheet.refusals.map((refusal) => refusal.cause)).toEqual(['required'])
		expect(result.refusals.map((refusal) => refusal.cause)).toEqual(['required'])
		expect(result.success).toBe(false)
		rater.destroy()
	})
})

describe('Rater — totals', () => {
	it('leaves the total undefined when any line failed', () => {
		const rater = createRater()
		const result = rater.rate(
			[createLine('good', 10), createLookupFailureLine('bad')],
			createSubject({ region: 'north' }),
		)
		expect(result.total).toBeUndefined()
		expect(result.success).toBe(false)
		rater.destroy()
	})

	it('leaves total undefined when every line fails', () => {
		const rater = createRater()
		const result = rater.rate(
			[createLookupFailureLine('bad1'), createCheckFailureLine('bad2')],
			createSubject({ region: 'north', age: 25 }),
		)
		expect(result.total).toBeUndefined()
		expect(result.success).toBe(false)
		rater.destroy()
	})

	it('overrides the default total with a custom total handler receiving rated lines', () => {
		const recorder = createTotalRecorder(999)
		const rater = createRater({ total: recorder.handler })
		const result = rater.rate([createLine('a', 10)], createSubject())
		expect(result.total).toBe(999)
		expect(recorder.count).toBe(1)
		expect(recorder.calls[0]).toBe(result.lines)
		rater.destroy()
	})

	it('rates an empty line list successfully with an undefined total', () => {
		const rater = createRater()
		const result = rater.rate([], createSubject())
		expect(result).toEqual({
			lines: [],
			success: true,
			refusals: [],
			faults: [],
			repairs: [],
			defaulted: [],
		})
		rater.destroy()
	})
})

describe('Rater — immutability', () => {
	it('never mutates a frozen subject, frozen line definitions, or a frozen rating definition', () => {
		const subject = deepFreeze(createSubject({ region: 'north' }))
		const line = deepFreeze(createLookupFailureLine('line'))
		const rating = deepFreeze(buildRatingDefinition('r', 'R', [line]))
		const beforeSubject = structuredClone(subject)
		const beforeRating = structuredClone(rating)
		const rater = createRater()
		expect(() => rater.rate(rating, subject)).not.toThrow()
		expect(subject).toEqual(beforeSubject)
		expect(rating).toEqual(beforeRating)
		rater.destroy()
	})
})

describe('Rater — engine ownership and destroy', () => {
	it('ignores repeated destroy calls idempotently', () => {
		const rater = createRater()
		rater.destroy()
		expect(() => rater.destroy()).not.toThrow()
	})

	it('throws DESTROYED when rate is called after destroy', () => {
		const rater = createRater()
		rater.destroy()
		const error = captureError(() => rater.rate([], createSubject()))
		if (!isRaterError(error)) throw new Error('expected a RaterError')
		expect(error.code).toBe('DESTROYED')
	})

	it('keeps an injected engine alive after the rater is destroyed', () => {
		const engine = createEngine()
		const rater = createRater({ engine })
		rater.destroy()
		const result = engine.reason(createSubject(), createLine('a', 10).rate)
		expect(result.success).toBe(true)
		engine.destroy()
	})

	it('leaves no way to rate with a self-owned rater once destroyed', () => {
		const rater = createRater()
		rater.destroy()
		const error = captureError(() => rater.rate([createLine('a', 10)], createSubject()))
		if (!isRaterError(error)) throw new Error('expected a RaterError')
		expect(error.code).toBe('DESTROYED')
	})

	it('delivers rate to construction hooks once before destroy tears down the emitter', () => {
		const recorder = createRecorder<RaterEventMap['rate']>()
		const rater = createRater({ on: { rate: recorder.handler } })
		rater.rate([createLine('a', 10)], createSubject())
		expect(recorder.count).toBe(1)
		rater.destroy()
		expect(recorder.count).toBe(1)
	})

	it('keeps the emitter getter accessible after destroy while the underlying emitter is destroyed', () => {
		const rater = createRater()
		rater.destroy()
		const emitter = rater.emitter
		expect(emitter.destroyed).toBe(true)
	})
})

describe('Rater — rate overloads', () => {
	it('produces equal results for array-of-lines and rating-definition overloads', () => {
		const lines = [createLine('a', 10), createLine('b', 20)]
		const definition = buildRatingDefinition('r', 'R', lines)
		const subject = createSubject()
		const rater = createRater()
		const fromArray = rater.rate(lines, subject)
		const fromDefinition = rater.rate(definition, subject)
		expect(fromArray).toEqual(fromDefinition)
		rater.destroy()
	})
})

describe('Rater — errors', () => {
	it('throws DEFINITION for an input that is neither a line array nor a rating definition', () => {
		const rater = createRater()
		const rate: unknown = rater.rate
		if (typeof rate !== 'function') throw new TypeError('rate is not callable')
		const error = captureError(() => Reflect.apply(rate, rater, [{ bogus: true }, createSubject()]))
		if (!isRaterError(error)) throw new Error('expected a RaterError')
		expect(error.code).toBe('DEFINITION')
		rater.destroy()
	})

	it('throws MISMATCH for a non-record subject', () => {
		const rater = createRater()
		const rate: unknown = rater.rate
		if (typeof rate !== 'function') throw new TypeError('rate is not callable')
		const error = captureError(() => Reflect.apply(rate, rater, [[], 'not-a-record']))
		if (!isRaterError(error)) throw new Error('expected a RaterError')
		expect(error.code).toBe('MISMATCH')
		rater.destroy()
	})
})

describe('Rater — events', () => {
	it('fires the rate event exactly once per rate() call, carrying the subject and the result', () => {
		const rater = createRater()
		const recorder = createRecorder<RaterEventMap['rate']>()
		rater.emitter.on('rate', recorder.handler)
		const subject = createSubject()
		const result = rater.rate([createLine('a', 10)], subject)
		expect(recorder.count).toBe(1)
		expect(recorder.calls[0]).toEqual([subject, result])
		rater.destroy()
	})
})

describe('Rater — what a factor read', () => {
	it('joins each check beside what it read, and the source value a factor took', () => {
		const line = buildLineDefinition(
			'line',
			'Line',
			createQuantitativeDefinition('quote', 'Quote', [
				createFactorGroup('group', 'sum', [
					createStaticFactor('flag', 10, { checks: [createCheck('age', 'above', 18)] }),
					createFieldFactor('seats', 'seats'),
					createLookupFactor('region', 'region', { east: 1 }, { fallback: 7 }),
				]),
			]),
		)
		const rater = createRater()
		const result = rater.rate([line], createSubject({ age: 25, region: 'north' }))
		const [flag, seats, region] = result.lines[0]?.worksheet.groups[0]?.factors ?? []
		expect(flag?.checks).toEqual([
			{ check: createCheck('age', 'above', 18), state: 'met', actual: 25 },
		])
		expect(flag?.fallback).toBe(false)
		expect([seats?.raw, seats?.actual, seats?.fallback, seats?.checks]).toEqual([10, 10, false, []])
		expect([region?.raw, region?.actual, region?.fallback]).toEqual([7, 'north', true])
		rater.destroy()
	})
})

describe('Rater — defensive engine contract', () => {
	it('routes a non-quantitative engine result through the defensive fallback', () => {
		const stub = createStubEngine<LogicalResult>({
			reasoning: 'logical',
			conclusion: 'unmet',
			rules: [],
			count: 0,
			success: false,
			trace: [],
			refusals: [{ cause: 'depth', depth: 3 }],
			faults: [],
			repairs: [],
			defaulted: [],
		})
		const rater = createRater({ engine: stub })
		const result = rater.rate([createLine('a', 10)], createSubject())
		const line = result.lines[0]
		if (line === undefined) throw new Error('expected a line result')
		expect(line.worksheet.success).toBe(false)
		expect(Object.hasOwn(line, 'amount')).toBe(false)
		expect(line.worksheet.refusals).toEqual([{ cause: 'malformed' }])
		expect(result.refusals).toEqual([{ cause: 'malformed', path: ['a'] }])
		expect(result.success).toBe(false)
		expect(Object.hasOwn(result, 'total')).toBe(false)
		rater.destroy()
	})

	it('tolerates an engine result missing the refusals array through the defensive fallback', () => {
		const stub = invokeUnchecked<ReturnType<typeof createStubEngine>>(undefined, createStubEngine, [
			{ reasoning: 'logical' },
		])
		const rater = createRater({ engine: stub })
		const result = rater.rate([createLine('a', 10)], createSubject())
		const line = result.lines[0]
		if (line === undefined) throw new Error('expected a line result')
		expect(line.worksheet.success).toBe(false)
		expect(Object.hasOwn(line, 'amount')).toBe(false)
		expect(line.worksheet.refusals).toEqual([{ cause: 'malformed' }])
		expect(result.success).toBe(false)
		expect(Object.hasOwn(result, 'total')).toBe(false)
		rater.destroy()
	})
})

describe('Rater — finite guarantees', () => {
	it('never yields a non-finite amount on a successful rating', () => {
		const line = buildLineDefinition(
			'line',
			'Line',
			createQuantitativeDefinition('line', 'Line', [
				createFactorGroup('g', 'sum', [
					createStaticFactor('a', Number.MAX_VALUE),
					createStaticFactor('b', Number.MAX_VALUE),
				]),
			]),
		)
		const rater = createRater()
		const result = rater.rate([line], createSubject())
		const lineResult = result.lines[0]
		if (lineResult === undefined) throw new Error('expected a line result')
		expect(lineResult.worksheet.success).toBe(false)
		expect(Object.hasOwn(lineResult, 'amount')).toBe(false)
		expect(lineResult.worksheet.value).toBe(Number.POSITIVE_INFINITY)
		rater.destroy()
	})

	it('surfaces NaN in the worksheet while omitting amount', () => {
		const line = buildLineDefinition(
			'line',
			'Line',
			createQuantitativeDefinition(
				'line',
				'Line',
				[
					createFactorGroup('g', 'sum', [
						createStaticFactor('s', 5, { checks: [createCheck('seats', 'above', 999)] }),
					]),
				],
				{ aggregation: 'minimum' },
			),
		)
		const rater = createRater()
		const result = rater.rate([line], createSubject())
		const lineResult = result.lines[0]
		if (lineResult === undefined) throw new Error('expected a line result')
		expect(Number.isNaN(lineResult.worksheet.value)).toBe(true)
		expect(lineResult.worksheet.success).toBe(false)
		expect(Object.hasOwn(lineResult, 'amount')).toBe(false)
		expect(lineResult.worksheet.refusals.map((refusal) => refusal.cause)).toEqual(['value'])
		rater.destroy()
	})

	it('refuses a total that overflows across finite lines while keeping its lines', () => {
		// precision: 0 keeps roundTo's Math.round(value * 10 ** 0) finite for
		// MAX_VALUE, so each line succeeds and the overflow happens only when
		// rater sums the two MAX_VALUE amounts together.
		const lines = [
			buildLineDefinition(
				'a',
				'A',
				createQuantitativeDefinition(
					'a',
					'A',
					[createFactorGroup('g', 'sum', [createStaticFactor('a', Number.MAX_VALUE)])],
					{ precision: 0 },
				),
			),
			buildLineDefinition(
				'b',
				'B',
				createQuantitativeDefinition(
					'b',
					'B',
					[createFactorGroup('g', 'sum', [createStaticFactor('b', Number.MAX_VALUE)])],
					{ precision: 0 },
				),
			),
		]
		const rater = createRater()
		const result = rater.rate(lines, createSubject())
		for (const lineResult of result.lines) {
			expect(lineResult.worksheet.success).toBe(true)
			expect(lineResult.amount).toBe(Number.MAX_VALUE)
		}
		expect(result.success).toBe(false)
		expect(result.total).toBeUndefined()
		expect(result.refusals).toEqual([{ cause: 'value', actual: Number.POSITIVE_INFINITY }])
		rater.destroy()
	})
})

describe('Rater — duplicates and scale', () => {
	it('refuses a repeated line id and names the line while still rating every line', () => {
		const lines = [
			createLine('x', 10),
			createLine('y', 1),
			createLine('x', 10),
			createLine('x', 10),
		]
		const rater = createRater()
		const result = rater.rate(lines, createSubject())
		expect(result.lines.map((line) => line.id)).toEqual(['x', 'y', 'x', 'x'])
		expect(result.lines.every((line) => line.worksheet.success)).toBe(true)
		expect(result.refusals).toEqual([
			{ cause: 'definition', path: ['x'], index: 2 },
			{ cause: 'definition', path: ['x'], index: 3 },
		])
		expect(result.success).toBe(false)
		expect(result.total).toBeUndefined()
		rater.destroy()
	})

	it('reports both the line refusal and the duplicate refusal on a repeated line', () => {
		const lines = [createLookupFailureLine('dup'), createLine('dup', 1)]
		const rater = createRater()
		const result = rater.rate(lines, createSubject({ region: 'north' }))
		expect(result.refusals.map((refusal) => [refusal.cause, refusal.path, refusal.index])).toEqual([
			['source', ['dup'], undefined],
			['definition', ['dup'], 1],
		])
		rater.destroy()
	})

	it('rates thousands of identical lines deterministically', () => {
		const lines = Array.from({ length: 5000 }, (_unused, index) => createLine(`line-${index}`, 2))
		const rater = createRater()
		const first = rater.rate(lines, createSubject())
		expect(first.lines.length).toBe(5000)
		expect(first.total).toBe(10000)
		const second = rater.rate(lines, createSubject())
		expect(second).toEqual(first)
		rater.destroy()
	}, 30_000)
})

describe('Rater — error isolation', () => {
	it('isolates a throwing rate listener through the error handler', () => {
		const recorder = createRecorder<[error: unknown, event: string]>()
		const rater = createRater({
			on: {
				rate: (): void => {
					throw new Error('boom')
				},
			},
			error: recorder.handler,
		})
		expect(() => rater.rate([createLine('a', 10)], createSubject())).not.toThrow()
		expect(recorder.count).toBe(1)
		expect(recorder.calls[0]?.[1]).toBe('rate')
		rater.destroy()
	})
})

describe('Rater — hostile subject', () => {
	it('rates a subject carrying a __proto__ key without polluting or failing', () => {
		const subject: unknown = JSON.parse('{"__proto__": {"polluted": true}, "amount": 5}')
		if (!isRecord(subject)) throw new Error('expected a record subject')
		const line = buildLineDefinition(
			'line',
			'Line',
			createQuantitativeDefinition('line', 'Line', [
				createFactorGroup('g', 'sum', [createFieldFactor('amount', 'amount')]),
			]),
		)
		const rater = createRater()
		const result = rater.rate([line], subject)
		expect(result.success).toBe(true)
		expect(result.lines[0]?.amount).toBe(5)
		expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false)
		rater.destroy()
	})
})

describe('Rater — aggregation edges', () => {
	it('refuses an empty-groups definition before rating', () => {
		const line = buildLineDefinition(
			'line',
			'Line',
			createQuantitativeDefinition('line', 'Line', []),
		)
		const rater = createRater()
		expect(captureError(() => rater.rate([line], createSubject()))).toMatchObject({
			code: 'DEFINITION',
		})
		rater.destroy()
	})

	it('fails the line on a zero-total-weight average', () => {
		const line = buildLineDefinition(
			'line',
			'Line',
			createQuantitativeDefinition('line', 'Line', [
				createFactorGroup('g', 'average', [
					createStaticFactor('a', 5, { weight: 0 }),
					createStaticFactor('b', 10, { weight: 0 }),
				]),
			]),
		)
		const rater = createRater()
		const result = rater.rate([line], createSubject())
		const lineResult = result.lines[0]
		if (lineResult === undefined) throw new Error('expected a line result')
		expect(lineResult.worksheet.groups[0]?.value).toBeNaN()
		expect(Object.hasOwn(lineResult, 'amount')).toBe(false)
		expect(lineResult.worksheet.success).toBe(false)
		expect(result.total).toBeUndefined()
		rater.destroy()
	})
})

describe('Rater — errors table', () => {
	it('throws DEFINITION for a rating-shaped input carrying one invalid line', () => {
		const rater = createRater()
		const rate: unknown = rater.rate
		if (typeof rate !== 'function') throw new TypeError('rate is not callable')
		const error = captureError(() =>
			Reflect.apply(rate, rater, [{ id: 'r', name: 'R', lines: [{ id: 'bad' }] }, createSubject()]),
		)
		if (!isRaterError(error)) throw new Error('expected a RaterError')
		expect(error.code).toBe('DEFINITION')
		rater.destroy()
	})

	it.each([null, undefined, 42, 's', []])(
		'throws MISMATCH for the non-record subject %p',
		(subject) => {
			const rater = createRater()
			const rate: unknown = rater.rate
			if (typeof rate !== 'function') throw new TypeError('rate is not callable')
			const error = captureError(() => Reflect.apply(rate, rater, [[], subject]))
			if (!isRaterError(error)) throw new Error('expected a RaterError')
			expect(error.code).toBe('MISMATCH')
			rater.destroy()
		},
	)
})

describe('Rater — precision', () => {
	it('rounds the amount and surfaces worksheet.precision when precision is set', () => {
		const line = buildLineDefinition(
			'line',
			'Line',
			createQuantitativeDefinition(
				'line',
				'Line',
				[
					createFactorGroup('g', 'sum', [
						createStaticFactor('a', 0.1),
						createStaticFactor('b', 0.2),
					]),
				],
				{ precision: 2 },
			),
		)
		const rater = createRater()
		const result = rater.rate([line], createSubject())
		const lineResult = result.lines[0]
		if (lineResult === undefined) throw new Error('expected a line result')
		expect(lineResult.amount).toBe(0.3)
		expect(lineResult.worksheet.precision).toBe(2)
		rater.destroy()
	})

	it('rounds float drift at the definition level while keeping group values exact', () => {
		const line = buildLineDefinition(
			'line',
			'Line',
			createQuantitativeDefinition(
				'line',
				'Line',
				[
					createFactorGroup('g', 'sum', [
						createStaticFactor('a', 0.1),
						createStaticFactor('b', 0.2),
					]),
				],
				{ precision: 2 },
			),
		)
		const rater = createRater()
		const result = rater.rate([line], createSubject())
		const lineResult = result.lines[0]
		if (lineResult === undefined) throw new Error('expected a line result')
		expect(lineResult.amount).toBe(0.3)
		expect(lineResult.worksheet.groups[0]?.value).not.toBe(0.3)
		rater.destroy()
	})
})

describe('Rater — refusing what it cannot read', () => {
	const field = buildLineDefinition(
		'field',
		'Field',
		createQuantitativeDefinition('field', 'Field', [
			createFactorGroup('g', 'sum', [createFieldFactor('f', 'points')]),
		]),
	)
	const fixed = buildLineDefinition(
		'fixed',
		'Fixed',
		createQuantitativeDefinition('fixed', 'Fixed', [
			createFactorGroup('g', 'sum', [createStaticFactor('s', 5)]),
		]),
	)

	it('omits amount and total while naming the missing field when a field is absent', () => {
		const rater = createRater()
		const result = rater.rate([field, fixed], {})
		expect(result.success).toBe(false)
		expect(result.lines[0]?.amount).toBeUndefined()
		expect(result.lines[1]?.amount).toBe(5)
		expect(result.total).toBeUndefined()
		expect(result.faults).toEqual([{ reason: 'missing', path: 'points', expected: 'number' }])
		expect(result.refusals).toEqual([])
		rater.destroy()
	})

	it('never invokes the total handler when any line refused', () => {
		const calls = createRecorder<[readonly LineResult[]]>()
		const rater = createRater({
			total: (lines) => {
				calls.handler(lines)
				return 99
			},
		})
		expect(rater.rate([field, fixed], {}).total).toBeUndefined()
		expect(calls.count).toBe(0)
		expect(rater.rate([field, fixed], { points: 1 }).total).toBe(99)
		expect(calls.count).toBe(1)
		rater.destroy()
	})

	it('marks a check unread when the subject lacks its field', () => {
		const gated = buildLineDefinition(
			'gated',
			'Gated',
			createQuantitativeDefinition('gated', 'Gated', [
				createFactorGroup('g', 'sum', [
					createStaticFactor('s', 5, { checks: [createCheck('flood', 'equals', true)] }),
				]),
			]),
		)
		const rater = createRater()
		const result = rater.rate([gated], {})
		expect(result.success).toBe(false)
		const row = result.lines[0]?.worksheet.groups[0]?.factors[0]?.checks[0]
		expect(row?.state).toBe('unread')
		rater.destroy()
	})

	it('resolves an unapplied factor to the aggregation identity without failing', () => {
		const gated = buildLineDefinition(
			'gated',
			'Gated',
			createQuantitativeDefinition(
				'gated',
				'Gated',
				[
					createFactorGroup('g', 'sum', [
						createStaticFactor('s', 5, { checks: [createCheck('flood', 'equals', true)] }),
					]),
				],
				{ base: 10 },
			),
		)
		const rater = createRater()
		const result = rater.rate([gated], { flood: false })
		expect(result.success).toBe(true)
		expect(result.lines[0]?.amount).toBe(10)
		expect(result.total).toBe(10)
		rater.destroy()
	})

	it('throws DEFINITION for an invalid line definition', () => {
		const empty = buildLineDefinition(
			'empty',
			'Empty',
			createQuantitativeDefinition('empty', 'Empty', []),
		)
		const rater = createRater()
		const error = captureError(() => rater.rate([empty], {}))
		expect(isRaterError(error) && error.code).toBe('DEFINITION')
		rater.destroy()
	})
})

describe('Rater — the door', () => {
	const line = buildLineDefinition(
		'line',
		'Line',
		createQuantitativeDefinition('line', 'Line', [
			createFactorGroup('g', 'sum', [createFieldFactor('f', 'points')]),
		]),
	)
	const shape = objectShape({
		points: numberShape(),
		note: optionalShape(stringShape(), { default: 'none' }),
	})
	const definition = buildRatingDefinition('r', 'R', [line], { shape })

	it('rates no line when the definition shape refuses the subject', () => {
		const rater = createRater()
		const result = rater.rate(definition, { points: 1, pointz: 2 })
		expect(result.success).toBe(false)
		expect(result.lines).toEqual([])
		expect(result.total).toBeUndefined()
		expect(result.faults).toEqual([{ reason: 'extra', path: ['pointz'] }])
		rater.destroy()
	})

	it('forwards door repairs and defaults to lines and reports them', () => {
		const rater = createRater()
		const result = rater.rate(definition, { points: '7' })
		expect(result.total).toBe(7)
		expect(result.repairs.map((fault) => fault.path)).toEqual([['points']])
		expect(result.defaulted).toEqual([['note']])
		rater.destroy()
	})

	it('passes a door-filled default value to the line', () => {
		const rater = createRater()
		const reading = buildRatingDefinition(
			'r',
			'R',
			[
				buildLineDefinition(
					'line',
					'Line',
					createQuantitativeDefinition('line', 'Line', [
						createFactorGroup('g', 'sum', [createFieldFactor('f', 'bonus')]),
					]),
				),
			],
			{ shape: objectShape({ bonus: optionalShape(numberShape(), { default: 3 }) }) },
		)
		const result = rater.rate(reading, {})
		expect(result.total).toBe(3)
		expect(result.defaulted).toEqual([['bonus']])
		rater.destroy()
	})

	it('leaves no lines and reports the fault when the door refuses a value', () => {
		const rater = createRater()
		const result = rater.rate(definition, { points: 'seven' })
		expect(result.success).toBe(false)
		expect(result.lines).toEqual([])
		expect(result.faults.map((fault) => fault.path)).toEqual([['points']])
		expect(result.refusals).toEqual([])
		rater.destroy()
	})

	it('throws DEFINITION when a shape omits a field a line reads', () => {
		const rater = createRater()
		const typo = buildRatingDefinition('r', 'R', [line], {
			shape: objectShape({ pointz: numberShape() }),
		})
		const error = captureError(() => rater.rate(typo, { pointz: 1 }))
		expect(isRaterError(error) && error.code).toBe('DEFINITION')
		rater.destroy()
	})

	it('throws DEFINITION when the definition shape cannot stand', () => {
		const rater = createRater()
		const unstood = buildRatingDefinition('r', 'R', [line], {
			shape: objectShape({ points: numberShape(), code: stringShape({ pattern: /x/ }) }),
		})
		const error = captureError(() => rater.rate(unstood, { points: 1, code: 'x' }))
		expect(isRaterError(error) && error.code).toBe('DEFINITION')
		rater.destroy()
	})

	it("reports a line's own door repairs and defaults on both worksheet and rating", () => {
		const rater = createRater()
		const owned = buildLineDefinition(
			'line',
			'Line',
			createQuantitativeDefinition(
				'line',
				'Line',
				[createFactorGroup('g', 'sum', [createFieldFactor('f', 'points')])],
				{
					shape: objectShape({
						points: numberShape(),
						note: optionalShape(stringShape(), { default: 'none' }),
					}),
				},
			),
		)
		const result = rater.rate([owned], { points: '7' })
		expect(result.total).toBe(7)
		expect(result.repairs.map((fault) => fault.path)).toEqual([['points']])
		expect(result.defaulted).toEqual([['note']])
		expect(result.lines[0]?.worksheet.repairs.map((fault) => fault.path)).toEqual([['points']])
		expect(result.lines[0]?.worksheet.defaulted).toEqual([['note']])
		rater.destroy()
	})

	it('reports a repair shared by two lines once', () => {
		const rater = createRater()
		const owned = createQuantitativeDefinition(
			'line',
			'Line',
			[createFactorGroup('g', 'sum', [createFieldFactor('f', 'points')])],
			{ shape: objectShape({ points: numberShape() }) },
		)
		const result = rater.rate(
			[buildLineDefinition('a', 'A', owned), buildLineDefinition('b', 'B', owned)],
			{ points: '7' },
		)
		expect(result.total).toBe(14)
		expect(result.repairs.map((fault) => fault.path)).toEqual([['points']])
		rater.destroy()
	})

	it('carries what was rated on the rate event', () => {
		const events = createRecorder<RaterEventMap['rate']>()
		const rater = createRater({ on: { rate: events.handler } })
		rater.rate(definition, { points: '7' })
		expect(events.calls[0]?.[0]).toEqual({ points: 7, note: 'none' })
		rater.destroy()
	})

	it('runs a plain line list with no subject door', () => {
		const rater = createRater()
		expect(rater.rate([line], { points: 1, other: 2 }).total).toBe(1)
		rater.destroy()
	})
})

describe('Rater — published contracts', () => {
	const line = buildLineDefinition(
		'line',
		'Line',
		createQuantitativeDefinition('line', 'Line', [
			createFactorGroup('g', 'sum', [
				createFieldFactor('f', 'points', { checks: [createCheck('a', 'above', 1)] }),
			]),
		]),
	)

	it('admits nested shapes through the guard whenever is admits them', () => {
		for (const seed of Array.from({ length: 40 }, (_, index) => index + 1)) {
			const generated = ratingDefinitionContract.generate(seededRandom(seed))
			expect(ratingDefinitionContract.is(generated)).toBe(true)
			expect(isRatingDefinition(generated)).toBe(true)
		}
	})

	it('crosses a line carrying metadata like any other', () => {
		const carrying = buildLineDefinition('line', 'Line', line.rate, { metadata: { x: 1 } })
		const definition = buildRatingDefinition('r', 'R', [carrying])
		expect(ratingDefinitionContract.is(definition)).toBe(true)
		expect(isRatingDefinition(definition)).toBe(true)
	})

	it('crosses a refused result and a repaired result as their projections', () => {
		const rater = createRater()
		const shape = objectShape({
			points: numberShape(),
			note: optionalShape(stringShape(), { default: 'none' }),
		})
		const plain = buildLineDefinition(
			'plain',
			'Plain',
			createQuantitativeDefinition('plain', 'Plain', [
				createFactorGroup('g', 'sum', [createFieldFactor('f', 'points')]),
			]),
		)
		const definition = buildRatingDefinition('r', 'R', [plain], { shape })
		const refused = rater.rate(definition, { points: 'seven' })
		expect(refused.success).toBe(false)
		expect(ratingResultContract.audit(projectRatingResult(refused))).toEqual([])
		const repaired = rater.rate(definition, { points: '7' })
		expect(repaired.repairs).not.toEqual([])
		expect(ratingResultContract.audit(projectRatingResult(repaired))).toEqual([])
		rater.destroy()
	})

	it('crosses the contract on is for a rating definition', () => {
		const definition = buildRatingDefinition('r', 'R', [line])
		expect(ratingDefinitionContract.is(definition)).toBe(true)
		expect(isRatingDefinition(definition)).toBe(true)
		expect(ratingDefinitionContract.is({ ...definition, extra: 1 })).toBe(false)
	})

	it('refuses a malformed nested shape at both boundaries', () => {
		const definition = buildRatingDefinition('r', 'R', [line])
		for (const shape of [42, null, {}, { type: 'nonsense' }]) {
			expect(ratingDefinitionContract.is({ ...definition, shape })).toBe(false)
			expect(isRatingDefinition({ ...definition, shape })).toBe(false)
		}
	})

	it('crosses the contract as its projection regardless of what the subject held', () => {
		const rater = createRater()
		for (const a of [undefined, 5, Number.NaN, 'x', 1n, { b: Number.NaN }]) {
			const result = rater.rate([line], { a, points: 1 })
			expect(ratingResultContract.audit(projectRatingResult(result))).toEqual([])
		}
		rater.destroy()
	})
})

describe('Rater — an injected engine it cannot trust', () => {
	const line = buildLineDefinition(
		'line',
		'Line',
		createQuantitativeDefinition('line', 'Line', [
			createFactorGroup('g', 'sum', [createStaticFactor('s', 5)]),
		]),
	)

	it('marks a failed line that named nothing as silent on its worksheet and rating', () => {
		const stub = createStubEngine<QuantitativeResult>({
			reasoning: 'quantitative',
			value: 5,
			groups: [],
			count: 0,
			success: false,
			trace: [],
			refusals: [],
			faults: [],
			repairs: [],
			defaulted: [],
		})
		const rater = createRater({ engine: stub })
		const result = rater.rate([line], createSubject())
		expect(result.success).toBe(false)
		expect(result.lines[0]?.worksheet.refusals).toEqual([{ cause: 'silent' }])
		expect(result.refusals).toEqual([{ cause: 'silent', path: ['line'] }])
		expect(result.total).toBeUndefined()
		rater.destroy()
	})

	it('nests a refusal the engine already located under the line', () => {
		const stub = createStubEngine<QuantitativeResult>({
			reasoning: 'quantitative',
			value: 5,
			groups: [],
			count: 0,
			success: false,
			trace: [],
			refusals: [{ cause: 'required', path: ['inner'], factor: 'f' }],
			faults: [],
			repairs: [],
			defaulted: [],
		})
		const rater = createRater({ engine: stub })
		const result = rater.rate([line], createSubject())
		expect(result.refusals).toEqual([{ cause: 'required', path: ['line', 'inner'], factor: 'f' }])
		rater.destroy()
	})

	it.each<[string, unknown]>([
		['null', null],
		['undefined', undefined],
		['a string', 'no'],
		['an empty record', {}],
	])('refuses an engine answering %s as malformed rather than TypeError', (_name, answer) => {
		const engine = invokeUnchecked<ReturnType<typeof createStubEngine>>(
			undefined,
			createStubEngine,
			[answer],
		)
		const rater = createRater({ engine })
		const result = rater.rate([line], createSubject())
		expect(result.success).toBe(false)
		expect(result.total).toBeUndefined()
		expect(result.refusals).toEqual([{ cause: 'malformed', path: ['line'] }])
		rater.destroy()
	})

	it.each<[string, Record<string, unknown>, readonly string[]]>([
		['beside a refusal', { refusals: [{ cause: 'required' }] }, ['required', 'malformed']],
		[
			'beside a fault',
			{ faults: [{ reason: 'missing', path: 'a', expected: 'number' }] },
			['malformed'],
		],
		['on a value that is no number', { value: Number.NaN }, ['malformed']],
	])('fails closed as malformed when an engine claims success %s', (_name, overrides, causes) => {
		const stub = createStubEngine<QuantitativeResult>({
			reasoning: 'quantitative',
			value: 5,
			groups: [
				{
					id: 'g',
					applied: true,
					value: 5,
					factors: [{ id: 's', applied: true, value: 5, fallback: false }],
				},
			],
			count: 1,
			success: true,
			trace: [],
			refusals: [],
			faults: [],
			repairs: [],
			defaulted: [],
			...overrides,
		})
		const rater = createRater({ engine: stub })
		const result = rater.rate([line], createSubject())
		expect(result.success).toBe(false)
		expect(result.total).toBeUndefined()
		expect(result.refusals.map((refusal) => refusal.cause)).toEqual(causes)
		expect(Object.hasOwn(result.lines[0] ?? {}, 'amount')).toBe(false)
		rater.destroy()
	})

	it.each<[string, keyof QuantitativeResult, readonly unknown[]]>([
		['a success that flips', 'success', [true, false]],
		['a failure that flips', 'success', [false, true]],
		['a refusal list that comes and goes', 'refusals', [[], [{ cause: 'silent' }]]],
		['a value that stops being a number', 'value', [17, Number.NaN]],
		['groups that vanish', 'groups', [createAnsweredResult().groups, []]],
	])(
		'reads an engine answer for %s once so every member agrees with the verdict',
		(_name, member, values) => {
			const answer = createLyingResult(createAnsweredResult(), member, values)
			const rater = createRater({ engine: createStubEngine(answer) })
			const result = rater.rate([createLine('answered', 5)], createSubject())
			const rated = result.lines[0]
			if (rated === undefined) throw new Error('expected a line result')
			expect(rated.worksheet.success).toBe(!hasNamedCause(rated.worksheet))
			expect(result.success).toBe(!hasNamedCause(result))
			expect(rated.amount !== undefined).toBe(rated.worksheet.success)
			expect(result.total !== undefined).toBe(result.success)
			rater.destroy()
		},
	)

	it('marks a success omitting a defined group as malformed for that group', () => {
		const stub = createStubEngine(createAnsweredResult({ groups: [] }))
		const rater = createRater({ engine: stub })
		const result = rater.rate([createLine('answered', 5)], createSubject())
		const worksheet = result.lines[0]?.worksheet
		expect(result.success).toBe(false)
		expect(result.total).toBeUndefined()
		expect(worksheet?.refusals).toEqual([{ cause: 'malformed', group: 'group' }])
		expect(result.refusals).toEqual([{ cause: 'malformed', group: 'group', path: ['answered'] }])
		const group = worksheet?.groups[0]
		expect(group?.applied).toBe(false)
		expect(group !== undefined && Object.hasOwn(group, 'value')).toBe(false)
		expect(group?.factors[0]).toEqual({
			id: 'value',
			name: 'value',
			applied: false,
			fallback: false,
			checks: [],
		})
		rater.destroy()
	})

	it('marks a success listing a group twice as malformed for that group', () => {
		const answered = createAnsweredResult()
		const [first] = answered.groups
		if (first === undefined) throw new Error('expected a group')
		const answer = createAnsweredResult({
			groups: [first, { ...first, applied: false, value: 999 }],
		})
		const rater = createRater({ engine: createStubEngine(answer) })
		const result = rater.rate([createLine('answered', 5)], createSubject())
		expect(result.success).toBe(false)
		expect(result.total).toBeUndefined()
		expect(result.refusals).toEqual([{ cause: 'malformed', group: 'group', path: ['answered'] }])
		expect(result.lines[0]?.worksheet.groups[0]?.value).toBe(17)
		rater.destroy()
	})

	it('marks a success omitting an enabled factor as malformed for that factor and group', () => {
		const quote = buildLineDefinition('quote', 'Quote', createQuoteRate())
		const answer = createAnsweredResult({
			groups: [
				{
					id: 'charge',
					applied: true,
					value: 100,
					factors: [{ id: 'base', applied: true, value: 100, fallback: false }],
				},
			],
		})
		const rater = createRater({ engine: createStubEngine(answer) })
		const result = rater.rate([quote], createSubject())
		expect(result.success).toBe(false)
		expect(result.lines[0]?.worksheet.refusals).toEqual([
			{ cause: 'malformed', group: 'charge', factor: 'seats' },
		])
		rater.destroy()
	})

	it('accepts an omitted disabled group or factor and leaves its value undefined', () => {
		const quote = buildLineDefinition(
			'quote',
			'Quote',
			createQuantitativeDefinition('quote', 'Quote', [
				createFactorGroup('charge', 'sum', [
					createStaticFactor('base', 100),
					createStaticFactor('spare', 1, { enabled: false }),
				]),
				createFactorGroup('extra', 'sum', [createStaticFactor('other', 1)], { enabled: false }),
			]),
		)
		const rater = createRater()
		const result = rater.rate([quote], createSubject())
		const [charge, extra] = result.lines[0]?.worksheet.groups ?? []
		expect(result.success).toBe(true)
		expect(result.refusals).toEqual([])
		expect(extra !== undefined && Object.hasOwn(extra, 'value')).toBe(false)
		expect(charge?.factors.map((factor) => [factor.id, factor.applied])).toEqual([
			['base', true],
			['spare', false],
		])
		rater.destroy()
	})

	it('refuses a custom total that is not a finite number', () => {
		const rater = createRater({ total: () => Number.NaN })
		const result = rater.rate([line], createSubject())
		expect(result.success).toBe(false)
		expect(result.total).toBeUndefined()
		rater.destroy()
	})
})

describe('Rater — constructor options', () => {
	it('throws ContractError when given an unknown option key', () => {
		const error = captureError(() =>
			invokeUnchecked<ReturnType<typeof createRater>>(undefined, createRater, [{ bogus: 1 }]),
		)
		expect(isContractError(error)).toBe(true)
	})

	it.each<[string, unknown]>([
		['non-boolean trace', { trace: 'no' }],
		['empty engine object', { engine: {} }],
		['array engine', { engine: [] }],
		['non-function total', { total: 'sum' }],
		['non-record on hooks', { on: 'bad' }],
		['non-function error handler', { error: 123 }],
		['non-record options bag', 'not-a-record'],
	])('throws ContractError for %s', (_label, options) => {
		const error = captureError(() =>
			invokeUnchecked<ReturnType<typeof createRater>>(undefined, createRater, [options]),
		)
		expect(isContractError(error)).toBe(true)
	})

	it('accepts a callable engine carrying a reason method', () => {
		const backing = createEngine()
		const callable = Object.assign(() => undefined, {
			emitter: backing.emitter,
			reason: backing.reason.bind(backing),
			register: backing.register.bind(backing),
			reasoner: backing.reasoner.bind(backing),
			reasoners: backing.reasoners.bind(backing),
			supports: backing.supports.bind(backing),
			validate: backing.validate.bind(backing),
			destroy: backing.destroy.bind(backing),
		})
		const rater = createRater({ engine: callable })
		const result = rater.rate([createLine('a', 10)], createSubject())
		expect(result.success).toBe(true)
		expect(result.total).toBe(10)
		rater.destroy()
		backing.destroy()
	})
})

describe('Rater — trace option', () => {
	it('records trace entries by default and omits them on an owned engine when trace is false', () => {
		const withTrace = createRater()
		const withoutTrace = createRater({ trace: false })
		const line = buildLineDefinition('quote', 'Quote', createQuoteRate())
		const subject = createSubject({ seats: 4 })
		const traced = withTrace.rate([line], subject)
		const untraced = withoutTrace.rate([line], subject)
		expect(traced.lines[0]?.worksheet.trace.length).toBeGreaterThan(0)
		expect(untraced.lines[0]?.worksheet.trace).toEqual([])
		expect(untraced.total).toBe(traced.total)
		expect(untraced.lines[0]?.worksheet.steps).toEqual(traced.lines[0]?.worksheet.steps)
		withTrace.destroy()
		withoutTrace.destroy()
	})

	it('clears foreign engine trace entries when trace is false while preserving valid answers', () => {
		const stub = createStubEngine(
			createAnsweredResult({ trace: ['foreign step 1', 'foreign step 2'] }),
		)
		const tracedRater = createRater({ engine: stub, trace: true })
		const untracedRater = createRater({ engine: stub, trace: false })
		const line = createLine('answered', 5)
		const traced = tracedRater.rate([line], createSubject())
		const untraced = untracedRater.rate([line], createSubject())
		expect(traced.lines[0]?.worksheet.trace).toEqual(['foreign step 1', 'foreign step 2'])
		expect(untraced.lines[0]?.worksheet.trace).toEqual([])
		expect(untraced.success).toBe(true)
		expect(untraced.total).toBe(17)
		tracedRater.destroy()
		untracedRater.destroy()
	})

	it('refuses a foreign result carrying a malformed trace even when trace is false', () => {
		const badTraceEngine = invokeUnchecked<ReturnType<typeof createStubEngine>>(
			undefined,
			createStubEngine,
			[{ ...createAnsweredResult(), trace: [42] }],
		)
		const rater = createRater({ engine: badTraceEngine, trace: false })
		const result = rater.rate([createLine('answered', 5)], createSubject())
		expect(result.success).toBe(false)
		expect(result.total).toBeUndefined()
		expect(result.lines[0]?.worksheet.refusals).toEqual([{ cause: 'malformed' }])
		expect(result.refusals).toEqual([{ cause: 'malformed', path: ['answered'] }])
		expect(result.lines[0]?.worksheet.trace).toEqual([])
		rater.destroy()

		const throwingTrace = createAnsweredResult()
		Object.defineProperty(throwingTrace, 'trace', {
			enumerable: true,
			get(): never {
				throw new Error('trace trap')
			},
		})
		const trapRater = createRater({ engine: createStubEngine(throwingTrace), trace: false })
		const trapped = trapRater.rate([createLine('answered', 5)], createSubject())
		expect(trapped.success).toBe(false)
		expect(trapped.lines[0]?.worksheet.refusals).toEqual([{ cause: 'malformed' }])
		expect(trapped.lines[0]?.worksheet.trace).toEqual([])
		trapRater.destroy()
	})
})

describe('Rater — plan caching and fast path', () => {
	it('bypasses the plan cache for a mutable or shallow-frozen RatingDefinition mutated between calls', () => {
		const line = buildLineDefinition(
			'line',
			'Line',
			createQuantitativeDefinition('line', 'Line', [
				createFactorGroup('g', 'sum', [createFieldFactor('f', 'points')]),
			]),
		)
		const definition: {
			id: string
			name: string
			lines: LineDefinition[]
			shape: ContractShape
		} = {
			id: 'r',
			name: 'R',
			lines: [line],
			shape: objectShape({ points: numberShape() }),
		}
		const rater = createRater()
		expect(rater.rate(definition, { points: 5 }).total).toBe(5)
		definition.shape = objectShape({ other: numberShape() })
		const shapeError = captureError(() => rater.rate(definition, { other: 5 }))
		expect(isRaterError(shapeError) && shapeError.code).toBe('DEFINITION')

		const mutableLines = [line]
		const shallow = Object.freeze({
			id: 'shallow',
			name: 'Shallow',
			lines: mutableLines,
			shape: objectShape({ points: numberShape() }),
		})
		expect(rater.rate(shallow, { points: 3 }).total).toBe(3)
		mutableLines.push(
			buildLineDefinition(
				'extra',
				'Extra',
				createQuantitativeDefinition('extra', 'Extra', [
					createFactorGroup('g', 'sum', [createFieldFactor('f', 'missing')]),
				]),
			),
		)
		const lineError = captureError(() => rater.rate(shallow, { points: 3 }))
		expect(isRaterError(lineError) && lineError.code).toBe('DEFINITION')
		rater.destroy()
	})

	it('bypasses the plan cache for a SubclassArray even when frozen', () => {
		const line = deepFreeze(createLine('a', 10))
		const SubclassArray = class extends Array<LineDefinition> {}
		const reads: number[] = []
		const sub = new SubclassArray(line)
		Object.defineProperty(sub, 0, {
			enumerable: true,
			configurable: true,
			get(): LineDefinition {
				reads.push(1)
				return line
			},
		})
		Object.freeze(sub)
		const rater = createRater()
		expect(rater.rate(sub, createSubject()).total).toBe(10)
		const afterFirst = reads.length
		expect(afterFirst).toBeGreaterThan(0)
		expect(rater.rate(sub, createSubject()).total).toBe(10)
		expect(reads.length).toBeGreaterThan(afterFirst)
		rater.destroy()
	})

	it('reuses cached plans for frozen definitions and frozen line arrays without leaking mutable refusals', () => {
		const lineA = createLine('dup', 10)
		const lineB = createLine('dup', 20)
		const frozenLines = deepFreeze([lineA, lineB])
		const frozenDef = deepFreeze(
			buildRatingDefinition('r', 'R', [
				buildLineDefinition(
					'points',
					'Points',
					createQuantitativeDefinition('points', 'Points', [
						createFactorGroup('g', 'sum', [createFieldFactor('f', 'points')]),
					]),
				),
			]),
		)
		const rater = createRater()
		const firstDup = rater.rate(frozenLines, createSubject())
		expect(firstDup.refusals).toEqual([{ cause: 'definition', path: ['dup'], index: 1 }])
		Reflect.set(firstDup.refusals[0]?.path ?? [], 0, 'tampered')
		const secondDup = rater.rate(frozenLines, createSubject())
		expect(secondDup.refusals).toEqual([{ cause: 'definition', path: ['dup'], index: 1 }])
		expect(rater.rate(frozenDef, { points: 7 }).total).toBe(7)
		expect(rater.rate(frozenDef, { points: 9 }).total).toBe(9)
		rater.destroy()
	})

	it('validates un-frozen filtered arrays of frozen lines across owned and injected engines', () => {
		const lineA = deepFreeze(
			buildLineDefinition(
				'a',
				'A',
				createQuantitativeDefinition('a', 'A', [
					createFactorGroup('charge', 'sum', [
						createStaticFactor('base', 10),
						createStaticFactor('skip', 1, { enabled: false }),
					]),
					createFactorGroup('off', 'sum', [createStaticFactor('x', 1)], { enabled: false }),
				]),
			),
		)
		const lineB = deepFreeze(createLine('b', 20))
		const rating = deepFreeze(buildRatingDefinition('r', 'R', [lineA, lineB]))
		const owned = createRater()
		const engine = createEngine()
		const injected = createRater({ engine })
		expect(owned.rate(rating, createSubject()).total).toBe(30)
		const filtered = rating.lines.filter((entry) => entry.id === 'a')
		expect(owned.rate(filtered, createSubject())).toEqual(injected.rate(filtered, createSubject()))
		expect(owned.rate(filtered, createSubject()).total).toBe(10)

		const omittingStub = createStubEngine(
			createQuantitativeResult({
				success: true,
				value: 10,
				count: 1,
				groups: [{ id: 'charge', applied: true, value: 10, factors: [] }],
			}),
		)
		const foreign = createRater({ engine: omittingStub })
		expect(foreign.rate(filtered, createSubject()).refusals).toEqual([
			{ cause: 'malformed', group: 'charge', factor: 'base', path: ['a'] },
		])
		expect(foreign.rate(filtered, createSubject()).refusals).toEqual([
			{ cause: 'malformed', group: 'charge', factor: 'base', path: ['a'] },
		])
		owned.destroy()
		injected.destroy()
		foreign.destroy()
		engine.destroy()
	})

	it('preserves per-line shape admission, repairs, and defaults on the owned fast path', () => {
		const line = buildLineDefinition(
			'shaped',
			'Shaped',
			createQuantitativeDefinition(
				'shaped',
				'Shaped',
				[createFactorGroup('g', 'sum', [createFieldFactor('f', 'points')])],
				{
					shape: objectShape({
						points: numberShape(),
						note: optionalShape(stringShape(), { default: 'none' }),
					}),
				},
			),
		)
		const owned = createRater()
		const engine = createEngine()
		const injected = createRater({ engine })
		const ownedResult = owned.rate([line], { points: '7' })
		const injectedResult = injected.rate([line], { points: '7' })
		expect(ownedResult.total).toBe(7)
		expect(ownedResult.repairs.map((fault) => fault.path)).toEqual([['points']])
		expect(ownedResult.defaulted).toEqual([['note']])
		expect(ownedResult).toEqual(injectedResult)
		owned.destroy()
		injected.destroy()
		engine.destroy()
	})

	it('throws DEFINITION for duplicate group or factor ids on the owned fast path', () => {
		const dupGroupLine = buildLineDefinition(
			'dup-group',
			'DupGroup',
			createQuantitativeDefinition('dup-group', 'DupGroup', [
				createFactorGroup('same', 'sum', [createStaticFactor('a', 1)]),
				createFactorGroup('same', 'sum', [createStaticFactor('b', 2)]),
			]),
		)
		const dupFactorLine = buildLineDefinition(
			'dup-factor',
			'DupFactor',
			createQuantitativeDefinition('dup-factor', 'DupFactor', [
				createFactorGroup('g', 'sum', [
					createStaticFactor('same', 1),
					createStaticFactor('same', 2),
				]),
			]),
		)
		const rater = createRater()
		const groupError = captureError(() => rater.rate([dupGroupLine], createSubject()))
		const factorError = captureError(() => rater.rate([dupFactorLine], createSubject()))
		expect(isRaterError(groupError) && groupError.code).toBe('DEFINITION')
		expect(isRaterError(factorError) && factorError.code).toBe('DEFINITION')
		rater.destroy()
	})

	it('throws DEFINITION for a line with extra keys or empty id even when line.rate is valid', () => {
		const validLine = createLine('a', 10)
		const rater = createRater()
		const extraKeyError = captureError(() =>
			invokeUnchecked<unknown>(rater, rater.rate, [
				[{ ...validLine, extra: true }],
				createSubject(),
			]),
		)
		const emptyIdError = captureError(() => rater.rate([{ ...validLine, id: '' }], createSubject()))
		expect(isRaterError(extraKeyError) && extraKeyError.code).toBe('DEFINITION')
		expect(isRaterError(emptyIdError) && emptyIdError.code).toBe('DEFINITION')
		rater.destroy()
	})

	it('catches duplicate groups pushed onto a mutable line between calls on the owned fast path', () => {
		const group = createFactorGroup('g1', 'sum', [createStaticFactor('flat', 10)])
		const mutGroups = [group]
		const rate: QuantitativeDefinition = {
			id: 'mut',
			name: 'Mut',
			reasoning: 'quantitative',
			aggregation: 'sum',
			groups: mutGroups,
		}
		const line = buildLineDefinition('line1', 'Line 1', rate)
		const owned = createRater()
		const engine = createEngine()
		const injected = createRater({ engine })
		expect(owned.rate([line], createSubject()).total).toBe(10)
		expect(injected.rate([line], createSubject()).total).toBe(10)
		mutGroups.push(group)
		const ownedError = captureError(() => owned.rate([line], createSubject()))
		const injectedError = captureError(() => injected.rate([line], createSubject()))
		expect(isRaterError(ownedError) && ownedError.code).toBe('DEFINITION')
		expect(isRaterError(injectedError) && injectedError.code).toBe('DEFINITION')
		const noValEngine = createReason({
			reasoners: [createQuantitativeReasoner()],
			bail: false,
			validate: false,
		})
		const injectedNoVal = createRater({ engine: noValEngine })
		const malformed = injectedNoVal.rate([line], createSubject())
		expect(malformed.success).toBe(false)
		expect(malformed.refusals).toEqual([{ cause: 'malformed', group: 'g1', path: ['line1'] }])
		injectedNoVal.destroy()
		noValEngine.destroy()
		owned.destroy()
		injected.destroy()
		engine.destroy()
	})

	it('refuses invalid or throwing on hooks cleanly and preserves MISMATCH before shape validation', () => {
		const badHook = captureError(() =>
			invokeUnchecked<ReturnType<typeof createRater>>(undefined, createRater, [
				{ on: { rate: 123 } },
			]),
		)
		const throwingOn = Object.defineProperty({}, 'rate', {
			enumerable: true,
			get() {
				throw new Error('hook boom')
			},
		})
		const throwingHook = captureError(() =>
			invokeUnchecked<ReturnType<typeof createRater>>(undefined, createRater, [{ on: throwingOn }]),
		)
		expect(isContractError(badHook)).toBe(true)
		expect(isContractError(throwingHook)).toBe(true)

		const line = createLine('a', 10)
		const badShapeRating = buildRatingDefinition('bad', 'Bad', [line], {
			shape: objectShape({ missing: numberShape() }),
		})
		const rater = createRater()
		const subjectError = captureError(() =>
			invokeUnchecked<unknown>(rater, rater.rate, [badShapeRating, null]),
		)
		expect(isRaterError(subjectError) && subjectError.code).toBe('MISMATCH')
		rater.destroy()
	})
})
