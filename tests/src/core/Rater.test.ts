import type { LogicalResult, QuantitativeResult, ReasonEventMap } from '@orkestrel/reason'
import type { LineResult, RaterEventMap } from '@src/core'
import {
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
	it('LineResult carries exactly id, name, worksheet — amount only on a successful worksheet', () => {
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

	it('RatingResult carries exactly its channels — total only when defined', () => {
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

	it('the barrel exposes none of the removed program-era symbols', () => {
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

	it('a self-owned rater rates correctly though no logical reasoner exists anywhere in the process', () => {
		const rater = createRater()
		const result = rater.rate([createLine('a', 10)], createSubject())
		expect(result.success).toBe(true)
		expect(result.total).toBe(10)
		rater.destroy()
	})
})

describe('Rater — rating failures', () => {
	it('a missing lookup key with no fallback on a required factor fails the line and the rating', () => {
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

	it('a failed required check factor fails the line and the rating', () => {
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

	it('total is undefined when every line fails', () => {
		const rater = createRater()
		const result = rater.rate(
			[createLookupFailureLine('bad1'), createCheckFailureLine('bad2')],
			createSubject({ region: 'north', age: 25 }),
		)
		expect(result.total).toBeUndefined()
		expect(result.success).toBe(false)
		rater.destroy()
	})

	it('a custom total handler overrides the default and receives the rated lines', () => {
		const recorder = createTotalRecorder(999)
		const rater = createRater({ total: recorder.handler })
		const result = rater.rate([createLine('a', 10)], createSubject())
		expect(result.total).toBe(999)
		expect(recorder.count).toBe(1)
		expect(recorder.calls[0]).toBe(result.lines)
		rater.destroy()
	})

	it('an empty line list rates successfully with an undefined total', () => {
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
	it('destroy is idempotent', () => {
		const rater = createRater()
		rater.destroy()
		expect(() => rater.destroy()).not.toThrow()
	})

	it('rate after destroy throws DESTROYED', () => {
		const rater = createRater()
		rater.destroy()
		const error = captureError(() => rater.rate([], createSubject()))
		if (!isRaterError(error)) throw new Error('expected a RaterError')
		expect(error.code).toBe('DESTROYED')
	})

	it('an injected engine survives the rater that used it being destroyed', () => {
		const engine = createEngine()
		const rater = createRater({ engine })
		rater.destroy()
		const result = engine.reason(createSubject(), createLine('a', 10).rate)
		expect(result.success).toBe(true)
		engine.destroy()
	})

	it('a self-owned rater leaves no way to rate once destroyed', () => {
		const rater = createRater()
		rater.destroy()
		const error = captureError(() => rater.rate([createLine('a', 10)], createSubject()))
		if (!isRaterError(error)) throw new Error('expected a RaterError')
		expect(error.code).toBe('DESTROYED')
	})

	it('construction hooks receive the rate event exactly once before destroy tears the emitter down', () => {
		const recorder = createRecorder<RaterEventMap['rate']>()
		const rater = createRater({ on: { rate: recorder.handler } })
		rater.rate([createLine('a', 10)], createSubject())
		expect(recorder.count).toBe(1)
		rater.destroy()
		expect(recorder.count).toBe(1)
	})

	it('the emitter getter remains accessible after destroy, though the underlying emitter is destroyed', () => {
		const rater = createRater()
		rater.destroy()
		const emitter = rater.emitter
		expect(emitter.destroyed).toBe(true)
	})
})

describe('Rater — rate overloads', () => {
	it('the array-of-lines and rating-definition overloads produce equal results for equal lines', () => {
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
	it('a successful rating never yields a non-finite amount', () => {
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

	it('NaN is visible in the worksheet but never in an amount', () => {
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

	it('a total that overflows across finite lines refuses, and keeps its lines', () => {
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
	it('a line id an earlier line holds refuses the rating and names the line, and every line is still rated', () => {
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

	it('a refusal of a repeated line says which line refused beside the repeat', () => {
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
	it('(pin) a subject with a __proto__ key neither pollutes nor breaks rating', () => {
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
	it('an empty-groups definition refuses before it rates', () => {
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

	it('a zero-total-weight average has no answer, and the line fails', () => {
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
	it('precision override rounds the amount and surfaces worksheet.precision', () => {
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

	it('(pin) definition rounding kills float drift while the group value keeps it', () => {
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

	it('a line missing its field has no amount, names the field, and leaves no total', () => {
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

	it('a total handler never sees a line that refused', () => {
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

	it('a check on a field the subject lacks reads unread', () => {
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

	it('a factor settled as unapplied is an answer: base plus the identity', () => {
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

	it('an invalid line definition reaches the caller as DEFINITION', () => {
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

	it('a subject the shape refuses rates no line', () => {
		const rater = createRater()
		const result = rater.rate(definition, { points: 1, pointz: 2 })
		expect(result.success).toBe(false)
		expect(result.lines).toEqual([])
		expect(result.total).toBeUndefined()
		expect(result.faults).toEqual([{ reason: 'extra', path: ['pointz'] }])
		rater.destroy()
	})

	it('a repair and a fill reach the lines and are reported', () => {
		const rater = createRater()
		const result = rater.rate(definition, { points: '7' })
		expect(result.total).toBe(7)
		expect(result.repairs.map((fault) => fault.path)).toEqual([['points']])
		expect(result.defaulted).toEqual([['note']])
		rater.destroy()
	})

	it('a default a line reads reaches the line', () => {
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

	it('a value the door refuses leaves no lines, and its fault is what is reported', () => {
		const rater = createRater()
		const result = rater.rate(definition, { points: 'seven' })
		expect(result.success).toBe(false)
		expect(result.lines).toEqual([])
		expect(result.faults.map((fault) => fault.path)).toEqual([['points']])
		expect(result.refusals).toEqual([])
		rater.destroy()
	})

	it('a shape that misses what a line reads refuses as DEFINITION', () => {
		const rater = createRater()
		const typo = buildRatingDefinition('r', 'R', [line], {
			shape: objectShape({ pointz: numberShape() }),
		})
		const error = captureError(() => rater.rate(typo, { pointz: 1 }))
		expect(isRaterError(error) && error.code).toBe('DEFINITION')
		rater.destroy()
	})

	it('a shape that cannot stand refuses as DEFINITION', () => {
		const rater = createRater()
		const unstood = buildRatingDefinition('r', 'R', [line], {
			shape: objectShape({ points: numberShape(), code: stringShape({ pattern: /x/ }) }),
		})
		const error = captureError(() => rater.rate(unstood, { points: 1, code: 'x' }))
		expect(isRaterError(error) && error.code).toBe('DEFINITION')
		rater.destroy()
	})

	it("what a line's own door repairs and fills is reported on the worksheet and the rating", () => {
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

	it('a repair two lines share is reported once', () => {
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

	it('the rate event carries what was rated', () => {
		const events = createRecorder<RaterEventMap['rate']>()
		const rater = createRater({ on: { rate: events.handler } })
		rater.rate(definition, { points: '7' })
		expect(events.calls[0]?.[0]).toEqual({ points: 7, note: 'none' })
		rater.destroy()
	})

	it('a plain line list has no door', () => {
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

	it('what is admits, the guard admits including nested shapes', () => {
		for (const seed of Array.from({ length: 40 }, (_, index) => index + 1)) {
			const generated = ratingDefinitionContract.generate(seededRandom(seed))
			expect(ratingDefinitionContract.is(generated)).toBe(true)
			expect(isRatingDefinition(generated)).toBe(true)
		}
	})

	it('a line carrying metadata crosses like any other', () => {
		const carrying = buildLineDefinition('line', 'Line', line.rate, { metadata: { x: 1 } })
		const definition = buildRatingDefinition('r', 'R', [carrying])
		expect(ratingDefinitionContract.is(definition)).toBe(true)
		expect(isRatingDefinition(definition)).toBe(true)
	})

	it('a refused result and one with repairs cross as their projections', () => {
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

	it('a definition crosses on is', () => {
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

	it('a result crosses as its projection, whatever the subject held', () => {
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

	it('a line that failed and said nothing is silent, on its worksheet and on the rating', () => {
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
	])('an engine answering %s refuses as malformed, never a TypeError', (_name, answer) => {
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
	])('an engine claiming success %s fails closed as malformed', (_name, overrides, causes) => {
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
		'an engine answering %s is read once, so every member agrees with the verdict',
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

	it('a success that omits a group of the definition is malformed for that group', () => {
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

	it('a success that lists a group twice, the second contradicting the first, is malformed for that group', () => {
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

	it('a success that omits an enabled factor is malformed for that factor and its group', () => {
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

	it('a disabled group or factor the engine omits is no omission, and carries no value', () => {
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

	it('a custom total of no finite number refuses', () => {
		const rater = createRater({ total: () => Number.NaN })
		const result = rater.rate([line], createSubject())
		expect(result.success).toBe(false)
		expect(result.total).toBeUndefined()
		rater.destroy()
	})
})
