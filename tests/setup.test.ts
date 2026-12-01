// Proof of `tests/setup.ts` — the host-independent test infrastructure every project loads
// first. Its subject is what the consuming suites rely on: the recorder's bookkeeping, the
// freeze's reach, the overflow table's arithmetic, and the claim each scenario builder's
// documentation makes about what it rates to. Every rating expectation is taken through
// `@orkestrel/reason`'s engine and compared against a value computed from the builder's own
// arguments, so no expectation travels the route that produced it. Production behavior is
// `tests/src/core/**`'s subject and is not re-proven here.

import type { LineResult } from '@src/core'
import { REASON_REFUSAL_CAUSES } from '@orkestrel/reason'
import { captureError } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import {
	buildNestedMetadata,
	buildRaterContractCases,
	buildRaterLifecycleCases,
	buildRaterLifecycleScenarios,
	buildRatingMatrixCases,
	buildSettlementMatrixCases,
	collectStrings,
	createAnsweredResult,
	createLyingResult,
	createRaterLifecycleContext,
	hasNamedCause,
	createCheckFailureLine,
	createEngine,
	createLargeLine,
	createLine,
	createLineResult,
	createLookupFailureLine,
	createOverflowLine,
	createQuantitativeResult,
	createQuoteRate,
	createStaticRate,
	createStubEngine,
	createSubject,
	createTotalRecorder,
	createWorksheet,
	deepFreeze,
	EVALUATOR_FAILURE,
	EXTREME_NUMBERS,
	FailingEvaluator,
	listCauses,
	listUnowned,
	observeRaterLifecycleOutcome,
	observeRatingCase,
	observeSettlementCase,
	RATER_CAUSES,
	RATER_VOCABULARY,
	runRaterFixtures,
	runRating,
	selectRun,
	StubEngine,
} from './setup.js'
import { createRater } from '@src/core'

describe('setup — standing contract table', () => {
	it('includes every definition and result object shape', () => {
		const table = buildRaterContractCases()
		expect(table.definitions.map((row) => row.name)).toEqual(['line', 'rating'])
		expect(table.results.map((row) => row.name)).toEqual([
			'rating',
			'line',
			'worksheet',
			'factor',
			'group',
			'step',
			'check',
		])
	})
})

describe('setup — general primitives', () => {
	it('records every handler call in order and answers with the sentinel', () => {
		const recorder = createTotalRecorder(42)
		const first: readonly LineResult[] = [createLineResult('a', 10)]
		const second: readonly LineResult[] = [createLineResult('b', 20), createLineResult('c', 30)]
		expect(recorder.count).toBe(0)
		expect(recorder.handler(first)).toBe(42)
		expect(recorder.handler(second)).toBe(42)
		expect(recorder.calls).toEqual([first, second])
		expect(recorder.count).toBe(recorder.calls.length)
	})

	it('freezes every object and array the value reaches and refuses a nested write', () => {
		const value = { name: 'root', child: { count: 1 }, list: [{ count: 2 }] }
		const frozen = deepFreeze(value)
		expect(frozen).toBe(value)
		expect([
			Object.isFrozen(frozen),
			Object.isFrozen(frozen.child),
			Object.isFrozen(frozen.list),
			Object.isFrozen(frozen.list[0]),
		]).toEqual([true, true, true, true])
		expect(() => {
			frozen.child.count = 99
		}).toThrow(TypeError)
	})

	it('returns a leaf value untouched', () => {
		expect(deepFreeze(7)).toBe(7)
		expect(deepFreeze(undefined)).toBeUndefined()
	})

	it('offers finite numbers that overflow to Infinity once accumulated', () => {
		expect(EXTREME_NUMBERS.every((entry) => Number.isFinite(entry))).toBe(true)
		expect(EXTREME_NUMBERS.reduce((total, entry) => total + entry, 0)).toBe(
			Number.POSITIVE_INFINITY,
		)
		expect(Object.isFrozen(EXTREME_NUMBERS)).toBe(true)
	})
})

describe('setup — subjects and rates', () => {
	it('builds a fresh subject whose fields the overrides replace and extend', () => {
		expect(createSubject()).toEqual({ id: 'subject-1', seats: 10 })
		expect(createSubject({ seats: 2, region: 'east' })).toEqual({
			id: 'subject-1',
			seats: 2,
			region: 'east',
		})
		expect(createSubject()).not.toBe(createSubject())
	})

	it('rates a static rate to its value whatever the subject carries', () => {
		const engine = createEngine()
		const rate = createStaticRate('flat', 7)
		const values = [
			createSubject(),
			createSubject({ seats: 999, region: 'west' }),
			{ id: 'other' },
		].map((subject) => {
			const result = engine.reason(subject, rate)
			return result.reasoning === 'quantitative' ? result.value : undefined
		})
		expect(values).toEqual([7, 7, 7])
		engine.destroy()
	})

	it('names a line for its id and rates it to the line value', () => {
		const engine = createEngine()
		const line = createLine('seat-fee', 25)
		expect([line.id, line.name, line.rate.id]).toEqual(['seat-fee', 'seat-fee', 'seat-fee'])
		const result = engine.reason(createSubject(), line.rate)
		expect(result.reasoning === 'quantitative' ? result.value : undefined).toBe(25)
		engine.destroy()
	})

	it('adds the checked seat count to the quote base and drops it when the check fails', () => {
		const engine = createEngine()
		const rate = createQuoteRate()
		const seats = 4
		const charged = engine.reason(createSubject({ seats }), rate)
		const unchecked = engine.reason(createSubject({ seats: 0 }), rate)
		const chargedValue = charged.reasoning === 'quantitative' ? charged.value : undefined
		const baseValue = unchecked.reasoning === 'quantitative' ? unchecked.value : undefined
		expect(baseValue).toBe(100)
		expect(chargedValue).toBe(100 + seats)
		expect([charged.success, unchecked.success]).toEqual([true, true])
		engine.destroy()
	})
})

describe('setup — failure scenarios', () => {
	it('fails a lookup line off the table and succeeds on a member of it', () => {
		const engine = createEngine()
		const line = createLookupFailureLine('region-fee')
		const missing = engine.reason(createSubject({ region: 'north' }), line.rate)
		const present = engine.reason(createSubject({ region: 'west' }), line.rate)
		expect(missing.success).toBe(false)
		expect(missing.refusals).toEqual([
			{ cause: 'source', factor: 'region', group: 'group', field: 'region', actual: 'north' },
		])
		expect(present.success).toBe(true)
		expect(present.reasoning === 'quantitative' ? present.value : undefined).toBe(20)
		engine.destroy()
	})

	it('fails a checked line under the threshold and succeeds above it', () => {
		const engine = createEngine()
		const line = createCheckFailureLine('senior-fee')
		const below = engine.reason(createSubject({ age: 65 }), line.rate)
		const above = engine.reason(createSubject({ age: 66 }), line.rate)
		expect(below.success).toBe(false)
		expect(below.refusals.map((refusal) => [refusal.cause, refusal.factor])).toEqual([
			['required', 'flag'],
		])
		expect(above.success).toBe(true)
		expect(above.reasoning === 'quantitative' ? above.value : undefined).toBe(5)
		engine.destroy()
	})
})

describe('setup — engines', () => {
	it('registers the quantitative reasoner alone unless logical is requested', () => {
		const quantitative = createEngine()
		const both = createEngine({ logical: true })
		expect(quantitative.reasoners().map((reasoner) => reasoner.reasoning)).toEqual(['quantitative'])
		expect(quantitative.supports('logical')).toBe(false)
		expect(both.reasoners().map((reasoner) => reasoner.reasoning)).toEqual([
			'quantitative',
			'logical',
		])
		expect(both.supports('logical')).toBe(true)
		quantitative.destroy()
		both.destroy()
	})

	it('answers every stub reason call with the supplied result and stays inert elsewhere', () => {
		const engine = createEngine()
		const rate = createStaticRate('flat', 7)
		const canned = engine.reason(createSubject(), rate)
		engine.destroy()
		const stub = createStubEngine(canned)
		expect(stub.reason(createSubject({ seats: 1 }), createQuoteRate())).toBe(canned)
		expect(stub.reason([createSubject(), createSubject()], createQuoteRate())).toEqual([canned])
		expect(stub.reasoners()).toEqual([])
		expect(stub.reasoner('quantitative')).toBeUndefined()
		expect(stub.supports('quantitative')).toBe(false)
		expect(stub.validate(rate)).toEqual({ valid: true, errors: [], warnings: [] })
	})

	it('answers both stub overloads from the class and leaves its emitter alive on destroy', () => {
		const engine = createEngine()
		const canned = engine.reason(createSubject(), createStaticRate('flat', 7))
		engine.destroy()
		const stub = new StubEngine(canned)
		expect(createStubEngine(canned)).toBeInstanceOf(StubEngine)
		expect(stub.reason(createSubject({ seats: 1 }), createQuoteRate())).toBe(canned)
		expect(stub.reason([createSubject(), createSubject()], createQuoteRate())).toEqual([canned])
		stub.destroy()
		expect(stub.emitter.destroyed).toBe(false)
	})
})

describe('setup — result stubs', () => {
	it('builds a successful empty worksheet whose overrides replace only the named fields', () => {
		expect(createWorksheet()).toEqual({
			id: 'worksheet',
			name: 'Worksheet',
			aggregation: 'sum',
			value: 0,
			groups: [],
			steps: [],
			trace: [],
			refusals: [],
			faults: [],
			repairs: [],
			defaulted: [],
			success: true,
		})
		const overridden = createWorksheet({ value: 3, success: false })
		expect([overridden.value, overridden.success, overridden.id]).toEqual([3, false, 'worksheet'])
	})

	it('derives the stub worksheet success from the presence of an amount', () => {
		const rated = createLineResult('rated', 5)
		const unrated = createLineResult('unrated')
		expect([rated.amount, rated.worksheet.success]).toEqual([5, true])
		expect('amount' in unrated).toBe(false)
		expect(unrated.worksheet.success).toBe(false)
	})

	it('builds a failed quantitative result that names nothing, and lets overrides replace it', () => {
		const result = createQuantitativeResult()
		expect([result.success, result.refusals, result.faults, result.value]).toEqual([
			false,
			[],
			[],
			5,
		])
		expect(createQuantitativeResult({ success: true, value: 1 })).toMatchObject({
			success: true,
			value: 1,
		})
	})
})

describe('setup — answers that lie', () => {
	it('builds a successful answer that covers the group and the factor of a static rate', () => {
		const answer = createAnsweredResult()
		expect([answer.success, answer.value, answer.groups[0]?.factors[0]?.id]).toEqual([
			true,
			17,
			'value',
		])
		expect(createAnsweredResult({ groups: [] }).groups).toEqual([])
	})

	it('reads each value the proxy holds in turn, and every other member as it is', () => {
		const lying = createLyingResult(createAnsweredResult(), 'success', [true, false, 'third'])
		expect([lying.success, lying.success, lying.success, lying.success]).toEqual([
			true,
			false,
			'third',
			true,
		])
		expect(lying.value).toBe(17)
		expect(lying.reasoning).toBe('quantitative')
	})

	it('names a result or a worksheet that holds a refusal or a fault', () => {
		expect(hasNamedCause({ refusals: [], faults: [] })).toBe(false)
		expect(hasNamedCause({ refusals: [{}], faults: [] })).toBe(true)
		expect(hasNamedCause({ refusals: [], faults: [{}] })).toBe(true)
	})
})

describe('setup — the ownership proof', () => {
	it('collects the strings under a value, its keys when asked, and none under a skipped key', () => {
		const value = { name: 'a', trace: ['t'], nested: [{ id: 'b' }], count: 3 }
		expect(collectStrings(value, false, new Set(), new Set())).toEqual(['a', 't', 'b'])
		expect(collectStrings(value, false, new Set(['trace']), new Set())).toEqual(['a', 'b'])
		expect(collectStrings(value, true, new Set(['trace']), new Set())).toEqual([
			'name',
			'a',
			'nested',
			'id',
			'b',
			'count',
		])
	})

	it('reads a cycle once and a leaf that is no string as nothing', () => {
		const cycle: Record<string, unknown> = { name: 'a' }
		cycle.self = cycle
		expect(collectStrings(cycle, false, new Set(), new Set())).toEqual(['a'])
		expect(collectStrings(7, false, new Set(), new Set())).toEqual([])
	})

	it('runs a rating beside its input, and flags a string no source holds', () => {
		const run = runRating('plain', [createLine('a', 10)], createSubject())
		expect(listUnowned(run)).toEqual([])
		const foreign = {
			...run,
			result: { ...run.result, refusals: [{ cause: 'malformed' as const, message: 'a sentence' }] },
		}
		expect(listUnowned(foreign)).toEqual(['a sentence'])
		expect(listUnowned({ ...foreign, thrown: 'a sentence' })).toEqual([])
	})

	it('names each cause once, in the vocabulary, with the emitter and whether a fixture reaches it', () => {
		expect(Object.keys(RATER_CAUSES).toSorted()).toEqual([...REASON_REFUSAL_CAUSES].toSorted())
		expect(RATER_VOCABULARY.has('malformed')).toBe(true)
		expect(RATER_VOCABULARY.has('a sentence')).toBe(false)
	})

	it('runs every fixture to the causes its name claims', () => {
		const runs = runRaterFixtures()
		const named = ['passing', 'required', 'source', 'total', 'faults'].map((name) =>
			listCauses(selectRun(runs, name).result),
		)
		expect(named).toEqual([[], ['required', 'required'], ['source', 'source'], ['value'], []])
		expect(selectRun(runs, 'faults').result.faults).toHaveLength(1)
		expect(captureError(() => selectRun(runs, 'absent'))).toBeInstanceOf(Error)
	})

	it('overflows two lines past what a number holds and throws one message from every call', () => {
		const engine = createEngine()
		const overflowed = engine.reason(createSubject(), createOverflowLine('big').rate)
		expect(overflowed.refusals.map((refusal) => refusal.cause)).toEqual(['value'])
		const large = engine.reason(createSubject(), createLargeLine('big').rate)
		expect([large.success, large.reasoning === 'quantitative' ? large.value : undefined]).toEqual([
			true,
			Number.MAX_VALUE,
		])
		engine.destroy()
		const evaluator = new FailingEvaluator()
		expect(captureError(() => evaluator.evaluate())).toHaveProperty('message', EVALUATOR_FAILURE)
		expect(captureError(() => evaluator.batch())).toHaveProperty('message', EVALUATOR_FAILURE)
	})
})

describe('setup — nested metadata and matrix helpers', () => {
	it('wraps a leaf in nested arrays to the requested depth', () => {
		expect(buildNestedMetadata('leaf', 0)).toBe('leaf')
		expect(buildNestedMetadata('leaf', 3)).toEqual([[['leaf']]])
	})

	it('observes rating, settlement, and lifecycle cases and builds scenario tables', () => {
		const rater = createRater()
		const result = rater.rate([createLine('a', 10)], createSubject())
		rater.destroy()

		expect(observeRatingCase(result)).toEqual({
			success: 'yes',
			hasTotal: 'yes',
			ratedLines: 'present',
		})
		expect(buildRatingMatrixCases().length).toBeGreaterThanOrEqual(8)

		expect(observeSettlementCase(createAnsweredResult())).toEqual({
			settledSuccess: 'yes',
			refusalKind: 'absent',
		})
		expect(buildSettlementMatrixCases()).toHaveLength(7)

		const context = createRaterLifecycleContext()
		expect(context.lines).toHaveLength(1)
		context.rater.destroy()

		expect(observeRaterLifecycleOutcome('active', 'rate')).toEqual({
			to: 'active',
			outcome: 'result',
		})
		expect(observeRaterLifecycleOutcome('destroyed', 'rate')).toEqual({
			to: 'destroyed',
			outcome: 'refused',
		})
		expect(buildRaterLifecycleCases()).toHaveLength(4)
		expect(buildRaterLifecycleScenarios()).toHaveLength(4)
	})
})
