// Base test setup — environment-agnostic helpers loaded first by every
// Vitest project (`setupFiles[0]`). Keep this file free of `node:*` and of
// `document` / `window` / Vue.

import type { EmitterInterface } from '@orkestrel/emitter'
import type {
	CheckResult,
	Definition,
	EvaluatorInterface,
	QuantitativeDefinition,
	QuantitativeResult,
	ReasonEventMap,
	ReasonerInterface,
	ReasonInterface,
	ReasonRefusalCause,
	ReasonResult,
	ReasonValidationResult,
	Subject,
} from '@orkestrel/reason'
import type {
	LineDefinition,
	LineResult,
	RaterInterface,
	RatingDefinition,
	RatingResult,
	TotalHandler,
	Worksheet,
} from '@src/core'
import type { MatrixCase, MatrixSubject, StateScenario } from '@orkestrel/test'
import { createEmitter } from '@orkestrel/emitter'
import { createContract, isArray, isRecord, numberShape, objectShape } from '@orkestrel/contract'
import {
	AGGREGATIONS,
	CHECK_STATES,
	COMPARISONS,
	REASON_REFUSAL_CAUSES,
	checkResultShape,
	createCheck,
	createFactorGroup,
	createFieldFactor,
	createLogicalReasoner,
	createLookupFactor,
	createQuantitativeDefinition,
	createQuantitativeReasoner,
	createReason,
	createStaticFactor,
	isCheckResult,
	projectValue,
} from '@orkestrel/reason'
import {
	WORKSHEET_STAGES,
	buildLineDefinition,
	buildRatingDefinition,
	createRater,
	lineDefinitionShape,
	ratingDefinitionContract,
	ratingResultContract,
	worksheetFactorShape,
	worksheetGroupShape,
	worksheetStepShape,
	worksheetShape,
	lineResultShape,
	isLineDefinition,
	isRatingDefinition,
	isRatingResult,
	isWorksheetFactor,
	isWorksheetGroup,
	isStep,
	isWorksheet,
	isLineResult,
	isRaterError,
	settleResult,
} from '@src/core'
import { captureError, createRecorder, invokeUnchecked, requireValue } from '@orkestrel/test'

// ---------------------------------------------------------------------------
// General primitives
// ---------------------------------------------------------------------------

/** Records the lines it was called with and returns a fixed sentinel, shaped for a {@link TotalHandler}. */
export interface TestTotalRecorderInterface {
	readonly calls: ReadonlyArray<readonly LineResult[]>
	readonly count: number
	readonly handler: TotalHandler
}

/** Builds a {@link TestTotalRecorderInterface} that always resolves to `sentinel`. */
export function createTotalRecorder(sentinel: number): TestTotalRecorderInterface {
	const recorder = createRecorder<readonly [readonly LineResult[]]>()
	return {
		get calls(): ReadonlyArray<readonly LineResult[]> {
			return recorder.calls.map(([lines]) => lines)
		},
		get count(): number {
			return recorder.count
		},
		handler: (lines: readonly LineResult[]): number => {
			recorder.handler(lines)
			return sentinel
		},
	}
}

/** Builds a nested array around a leaf for metadata guard cases. */
export function buildNestedMetadata(leaf: unknown, depth: number): unknown {
	return Array.from({ length: depth }).reduce<unknown>((value) => [value], leaf)
}

/** Freezes a value and every object or array it reaches, through repeated `Object.freeze` calls. */
export function deepFreeze<T>(value: T): T {
	if (isArray(value)) {
		for (const item of value) deepFreeze(item)
		return Object.freeze(value)
	}
	if (isRecord(value)) {
		for (const key of Object.keys(value)) deepFreeze(value[key])
		return Object.freeze(value)
	}
	return value
}

/** Lists finite numbers whose accumulation overflows to `Infinity`. */
export const EXTREME_NUMBERS: readonly number[] = Object.freeze([
	Number.MAX_VALUE,
	Number.MAX_VALUE,
	Number.MIN_VALUE,
	-Number.MAX_VALUE,
])

// ---------------------------------------------------------------------------
// Rater scenario builders
// ---------------------------------------------------------------------------

/** Builds a minimal rating subject carrying `id` and `seats`, overridable. */
export function createSubject(overrides?: Readonly<Record<string, unknown>>): Subject {
	return { id: 'subject-1', seats: 10, ...overrides }
}

/** Builds a quantitative definition that always resolves to `value`, regardless of the subject. */
export function createStaticRate(id: string, value: number): QuantitativeDefinition {
	return createQuantitativeDefinition(id, id, [
		createFactorGroup('group', 'sum', [createStaticFactor('value', value)]),
	])
}

/** Builds a line whose rate always resolves to `value` — for line-selection and dispatch proofs. */
export function createLine(id: string, value: number): LineDefinition {
	return buildLineDefinition(id, id, createStaticRate(id, value))
}

/** Builds a quantitative definition rating `base` (100) plus `seats`, with a checked field factor. */
export function createQuoteRate(): QuantitativeDefinition {
	return createQuantitativeDefinition('quote', 'Quote', [
		createFactorGroup('charge', 'sum', [
			createStaticFactor('base', 100),
			createFieldFactor('seats', 'seats', {
				checks: [createCheck('seats', 'above', 0)],
			}),
		]),
	])
}

/** Builds a line whose required lookup factor fails: the subject's `region` is absent from the table and has no fallback. */
export function createLookupFailureLine(id: string): LineDefinition {
	return buildLineDefinition(
		id,
		id,
		createQuantitativeDefinition(id, id, [
			createFactorGroup('group', 'sum', [
				createLookupFactor('region', 'region', { east: 10, west: 20 }, { required: true }),
			]),
		]),
	)
}

/** Builds a line whose required factor fails its own check (subject `age` never clears the threshold). */
export function createCheckFailureLine(id: string): LineDefinition {
	return buildLineDefinition(
		id,
		id,
		createQuantitativeDefinition(id, id, [
			createFactorGroup('group', 'sum', [
				createStaticFactor('flag', 5, {
					checks: [createCheck('age', 'above', 65)],
					required: true,
				}),
			]),
		]),
	)
}

/** Builds the shared reasoning engine a {@link RaterOptions.engine} is injected with — quantitative-only unless `logical` is requested. */
export function createEngine(options?: { readonly logical?: boolean }): ReasonInterface {
	return createReason({
		reasoners: options?.logical
			? [createQuantitativeReasoner(), createLogicalReasoner()]
			: [createQuantitativeReasoner()],
		bail: false,
	})
}

/** Implements a {@link ReasonInterface} whose `reason()` always resolves to the result it was built with. */
export class StubEngine implements ReasonInterface {
	readonly #result: ReasonResult
	readonly #emitter = createEmitter<ReasonEventMap>()

	constructor(result: ReasonResult) {
		this.#result = result
	}

	get emitter(): EmitterInterface<ReasonEventMap> {
		return this.#emitter
	}

	// Array overload first, mirroring the shape ReasonInterface declares.
	reason(subjects: readonly Subject[], definition: Definition): readonly ReasonResult[]
	reason(subject: Subject, definition: Definition): ReasonResult
	reason(input: Subject | readonly Subject[]): ReasonResult | readonly ReasonResult[] {
		return isArray(input) ? [this.#result] : this.#result
	}

	register(): void {}

	reasoner(): ReasonerInterface | undefined {
		return undefined
	}

	reasoners(): readonly ReasonerInterface[] {
		return []
	}

	supports(): boolean {
		return false
	}

	validate(): ReasonValidationResult {
		return { valid: true, errors: [], warnings: [] }
	}

	destroy(): void {}
}

/**
 * Builds a minimal, hostile-input-friendly {@link ReasonInterface} stub whose
 * `reason()` always resolves to the caller-supplied `result` — for exercising
 * `Rater`'s defensive handling of an untrusted injected engine. Every other
 * member is a minimal conforming no-op.
 */
export function createStubEngine<T extends ReasonResult>(result: T): ReasonInterface {
	return new StubEngine(result)
}

/** Builds a minimal, type-shaped {@link Worksheet} stub — for line results that never touch the real engine. */
export function createWorksheet(overrides?: Partial<Worksheet>): Worksheet {
	return {
		id: 'worksheet',
		name: 'Worksheet',
		aggregation: 'sum',
		value: 0,
		groups: [],
		steps: [],
		trace: [],
		refusals: [],
		success: true,
		faults: [],
		repairs: [],
		defaulted: [],
		...overrides,
	}
}

/** Builds a failed quantitative result that names nothing, with `overrides` merged over it. */
export function createQuantitativeResult(
	overrides?: Partial<QuantitativeResult>,
): QuantitativeResult {
	return {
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
		...overrides,
	}
}

/** Builds a successful result that answers the group and the factor `createStaticRate` defines, with `overrides` merged over it. */
export function createAnsweredResult(overrides?: Partial<QuantitativeResult>): QuantitativeResult {
	return createQuantitativeResult({
		success: true,
		value: 17,
		count: 1,
		groups: [
			{
				id: 'group',
				applied: true,
				value: 17,
				factors: [{ id: 'value', applied: true, value: 17, fallback: false }],
			},
		],
		...overrides,
	})
}

/** Reports whether a result or a worksheet names a refusal or a fault, which is what makes it a failure. */
export function hasNamedCause(held: {
	readonly refusals: readonly unknown[]
	readonly faults: readonly unknown[]
}): boolean {
	return held.refusals.length > 0 || held.faults.length > 0
}

/** Wraps a result in a proxy whose `member` reads each of `values` in turn, so no two reads need agree. */
export function createLyingResult(
	result: QuantitativeResult,
	member: keyof QuantitativeResult,
	values: readonly unknown[],
): QuantitativeResult {
	const sequence = Array.from(
		{ length: 256 },
		(_unused, index) => values[index % values.length],
	).values()
	return new Proxy(result, {
		get(target, key): unknown {
			return key === member ? sequence.next().value : Reflect.get(target, key)
		},
	})
}

/**
 * Builds a minimal `LineResult` carrying only `amount` — for `sumAmounts` edge cases. Its
 * worksheet mirrors the real rating path: `worksheet.success` is `true` exactly when
 * an `amount` is supplied.
 */
export function createLineResult(id: string, amount?: number): LineResult {
	return {
		id,
		name: id,
		...(amount === undefined ? {} : { amount }),
		worksheet: createWorksheet({ success: amount !== undefined }),
	}
}

/** Builds the standing shape/guard table from real rating outcomes. */
export function buildRaterContractCases() {
	const line = buildLineDefinition(
		'score',
		'Score',
		createQuantitativeDefinition('score', 'Score', [
			createFactorGroup('sum', 'sum', [
				createStaticFactor('value', 5, { checks: [createCheck('x', 'equals', 1)] }),
			]),
		]),
	)
	const rater = createRater()
	const positive = rater.rate([line], { x: 1 })
	rater.destroy()
	return {
		definitions: [
			{
				name: 'line',
				wire: createContract(lineDefinitionShape),
				guard: isLineDefinition,
				positive: line,
			},
			{
				name: 'rating',
				wire: ratingDefinitionContract,
				guard: isRatingDefinition,
				positive: buildRatingDefinition('rating', 'Rating', [line]),
			},
		].map((row) => ({ ...row, direction: 'is implies guard', project: undefined, negative: {} })),
		results: [
			{
				name: 'rating',
				wire: ratingResultContract,
				guard: isRatingResult,
				positive,
				project: projectValue,
			},
			{
				name: 'line',
				wire: createContract(lineResultShape),
				guard: isLineResult,
				positive: positive.lines[0],
				project: projectValue,
			},
			{
				name: 'worksheet',
				wire: createContract(worksheetShape),
				guard: isWorksheet,
				positive: positive.lines[0]?.worksheet,
				project: projectValue,
			},
			{
				name: 'factor',
				wire: createContract(worksheetFactorShape),
				guard: isWorksheetFactor,
				positive: positive.lines[0]?.worksheet.groups[0]?.factors[0],
				project: projectValue,
			},
			{
				name: 'group',
				wire: createContract(worksheetGroupShape),
				guard: isWorksheetGroup,
				positive: positive.lines[0]?.worksheet.groups[0],
				project: projectValue,
			},
			{
				name: 'step',
				wire: createContract(worksheetStepShape),
				guard: isStep,
				positive: positive.lines[0]?.worksheet.steps[0],
				project: projectValue,
			},
			{
				name: 'check',
				wire: createContract(checkResultShape),
				guard: isCheckResult,
				positive: positive.lines[0]?.worksheet.groups[0]?.factors[0]?.checks[0],
				project: projectValue,
			},
		].map((row) => ({
			...row,
			direction: 'producer implies wire after projection',
			negative: { success: 'invalid', id: 42, state: 'invalid' },
		})),
	}
}

// ---------------------------------------------------------------------------
// The ownership proof
// ---------------------------------------------------------------------------

/** Holds the message the failing evaluator throws, which a `thrown` refusal carries as its own. */
export const EVALUATOR_FAILURE = 'The evaluator failed'

/** Implements an {@link EvaluatorInterface} whose every call throws {@link EVALUATOR_FAILURE}. */
export class FailingEvaluator implements EvaluatorInterface {
	readonly id = 'failing'

	evaluate(): CheckResult {
		throw new Error(EVALUATOR_FAILURE)
	}

	batch(): readonly CheckResult[] {
		throw new Error(EVALUATOR_FAILURE)
	}
}

/** Holds one rating run beside what the ownership proof reads: the authored input, the subject, and the message its engine threw. */
export interface RaterRun {
	readonly name: string
	readonly definition: RatingDefinition
	readonly subject: Subject
	readonly result: RatingResult
	readonly thrown?: string
}

/** Names, for each refusal cause, the package that emits it and whether a fixture of this package reaches it. */
export interface RaterCause {
	readonly emitter: string
	readonly reached: boolean
}

/** Maps every refusal cause to the package that emits it, so a cause no fixture reaches is named. */
export const RATER_CAUSES: Readonly<Record<ReasonRefusalCause, RaterCause>> = Object.freeze({
	definition: {
		emitter: 'rater: a line whose id an earlier line holds, and reason: a part it cannot run',
		reached: true,
	},
	required: { emitter: 'reason: the quantitative reasoner', reached: true },
	source: { emitter: 'reason: the quantitative reasoner', reached: true },
	value: { emitter: 'reason: the quantitative reasoner, and rater for a total', reached: true },
	operator: {
		emitter: 'reason: a definition the engine validates is refused before it runs',
		reached: false,
	},
	supplied: { emitter: 'reason: the logical reasoner', reached: false },
	conflict: { emitter: 'reason: the logical reasoner', reached: false },
	order: { emitter: 'reason: the logical reasoner', reached: false },
	comparison: { emitter: 'reason: the logical reasoner', reached: false },
	depth: { emitter: 'reason: the logical and deductive reasoners', reached: false },
	unsolved: { emitter: 'reason: the symbolic reasoner', reached: false },
	thrown: {
		emitter: 'reason: the quantitative reasoner, for an evaluator that throws',
		reached: true,
	},
	malformed: { emitter: 'rater: an engine answer that contradicts its contract', reached: true },
	unread: { emitter: 'program: an authority that reads the run own projection', reached: false },
	silent: { emitter: 'rater: an engine failure that names no cause', reached: true },
})

/** Lists the vocabularies a result string can come from beyond the definition and the subject. */
export const RATER_VOCABULARY: ReadonlySet<string> = new Set([
	...WORKSHEET_STAGES,
	...AGGREGATIONS,
	...CHECK_STATES,
	...COMPARISONS,
	...REASON_REFUSAL_CAUSES,
])

/** Collects the strings under a value, its keys too when asked, and none under a skipped key. */
export function collectStrings(
	value: unknown,
	keys: boolean,
	skip: ReadonlySet<string>,
	seen: Set<unknown>,
): readonly string[] {
	if (typeof value === 'string') return [value]
	if (seen.has(value) || (!isArray(value) && !isRecord(value))) return []
	seen.add(value)
	if (isArray(value)) return value.flatMap((entry) => collectStrings(entry, keys, skip, seen))
	return Object.entries(value)
		.filter(([key]) => !skip.has(key))
		.flatMap(([key, entry]) => [...(keys ? [key] : []), ...collectStrings(entry, keys, skip, seen)])
}

/** Lists the strings of a result outside `trace` that no source of its run holds. */
export function listUnowned(run: RaterRun): readonly string[] {
	const { result } = run
	const entries = [
		result.faults,
		result.repairs,
		...result.lines.flatMap((line) => [line.worksheet.faults, line.worksheet.repairs]),
	]
	const owned = new Set([
		...collectStrings(run.definition, true, new Set(), new Set()),
		...collectStrings(run.subject, true, new Set(), new Set()),
		...collectStrings(entries, true, new Set(), new Set()),
		...RATER_VOCABULARY,
		...(run.thrown === undefined ? [] : [run.thrown]),
	])
	return collectStrings(result, false, new Set(['trace']), new Set()).filter(
		(text) => !owned.has(text),
	)
}

/** Selects the run a fixture named, and throws when none holds the name. */
export function selectRun(runs: readonly RaterRun[], name: string): RaterRun {
	return requireValue(
		runs.find((run) => run.name === name),
		`Missing run: ${name}`,
	)
}

/** Lists the cause of every refusal a result and its worksheets hold. */
export function listCauses(result: RatingResult): readonly ReasonRefusalCause[] {
	return [...result.refusals, ...result.lines.flatMap((line) => line.worksheet.refusals)].map(
		(refusal) => refusal.cause,
	)
}

/** Builds a line whose two factors sum past what a number holds. */
export function createOverflowLine(id: string): LineDefinition {
	return buildLineDefinition(
		id,
		id,
		createQuantitativeDefinition(id, id, [
			createFactorGroup('group', 'sum', [
				createStaticFactor('first', Number.MAX_VALUE),
				createStaticFactor('second', Number.MAX_VALUE),
			]),
		]),
	)
}

/** Builds a line that rates to the largest finite number, so two of them sum past what a number holds. */
export function createLargeLine(id: string): LineDefinition {
	return buildLineDefinition(
		id,
		id,
		createQuantitativeDefinition(
			id,
			id,
			[createFactorGroup('group', 'sum', [createStaticFactor('only', Number.MAX_VALUE)])],
			{ precision: 0 },
		),
	)
}

/** Configures {@link runRating}: the engine a rater is injected with, the message it throws, and the rating's shape. */
export interface RaterRunOptions {
	readonly engine?: ReasonInterface
	readonly thrown?: string
	readonly shape?: RatingDefinition['shape']
}

/** Runs one rating through a fresh rater and records the input beside the result. */
export function runRating(
	name: string,
	lines: readonly LineDefinition[],
	subject: Subject,
	options?: RaterRunOptions,
): RaterRun {
	const { engine, thrown, shape } = options ?? {}
	const definition = buildRatingDefinition(
		'rating',
		'Rating',
		lines,
		shape === undefined ? {} : { shape },
	)
	const rater = createRater(engine === undefined ? {} : { engine })
	const result = rater.rate(definition, subject)
	rater.destroy()
	return { name, definition, subject, result, ...(thrown === undefined ? {} : { thrown }) }
}

/** Runs the passing rating and one refused rating for each cause this package reaches. */
export function runRaterFixtures(): readonly RaterRun[] {
	const quote = buildLineDefinition(
		'quote',
		'Quote',
		createQuantitativeDefinition(
			'quote',
			'Quote',
			[
				createFactorGroup('charge', 'sum', [
					createStaticFactor('base', 100),
					createFieldFactor('seats', 'seats', { checks: [createCheck('seats', 'above', 0)] }),
					createLookupFactor('region', 'region', { east: 10, west: 20 }, { fallback: 5 }),
				]),
			],
			{ precision: 2 },
		),
		{ description: 'A quote' },
	)
	const failing = createReason({
		reasoners: [createQuantitativeReasoner({ evaluator: new FailingEvaluator() })],
		bail: false,
	})
	const checked = buildLineDefinition(
		'checked',
		'Checked',
		createQuantitativeDefinition('checked', 'Checked', [
			createFactorGroup('group', 'sum', [
				createStaticFactor('flag', 5, { checks: [createCheck('age', 'above', 1)] }),
			]),
		]),
	)
	const silent = createStubEngine({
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
	const contradicting = createStubEngine(
		createAnsweredResult({ refusals: [{ cause: 'required' }] }),
	)
	const lying = createStubEngine(
		createLyingResult(createAnsweredResult(), 'refusals', [[], [{ cause: 'silent' }]]),
	)
	const omitting = createStubEngine(createAnsweredResult({ groups: [] }))
	const wrong = invokeUnchecked<ReturnType<typeof createStubEngine>>(undefined, createStubEngine, [
		{ reasoning: 'logical' },
	])
	const door = objectShape({ points: numberShape() })
	const reading = buildLineDefinition(
		'reading',
		'Reading',
		createQuantitativeDefinition('reading', 'Reading', [
			createFactorGroup('group', 'sum', [createFieldFactor('points', 'points')]),
		]),
	)
	const runs = [
		runRating('passing', [quote], { id: 'subject-1', seats: 10, region: 'north' }),
		runRating('required', [createCheckFailureLine('gated')], { age: 30 }),
		runRating('source', [createLookupFailureLine('table')], { region: 'north' }),
		runRating('value', [createOverflowLine('overflow')], { id: 'subject-1' }),
		runRating('total', [createLargeLine('first'), createLargeLine('second')], {
			id: 'subject-1',
		}),
		runRating('thrown', [checked], { age: 30 }, { engine: failing, thrown: EVALUATOR_FAILURE }),
		runRating('malformed', [createLine('answered', 5)], { id: 'subject-1' }, { engine: wrong }),
		runRating(
			'contradiction',
			[createLine('answered', 5)],
			{ id: 'subject-1' },
			{ engine: contradicting },
		),
		runRating('lying', [createLine('answered', 5)], { id: 'subject-1' }, { engine: lying }),
		runRating('omitting', [createLine('answered', 5)], { id: 'subject-1' }, { engine: omitting }),
		runRating('repeated', [createLine('twin', 1), createLine('twin', 2)], { id: 'subject-1' }),
		runRating('silent', [createLine('answered', 5)], { id: 'subject-1' }, { engine: silent }),
		runRating('faults', [reading], { id: 'subject-1' }),
		runRating('door', [reading], { points: 'seven' }, { shape: door }),
	]
	failing.destroy()
	return runs
}

/** Lists the door admission values modeled by the rating matrix. */
export const RATING_DOOR_VALUES = ['admitted', 'refused'] as const

/** Lists the line success states modeled by the rating matrix. */
export const RATING_LINE_SUCCESSES = ['settled', 'refused', 'absent'] as const

/** Lists the line id uniqueness classifications modeled by the rating matrix. */
export const RATING_LINE_IDS = ['unique', 'repeated', 'absent'] as const

/** Lists the total finiteness states modeled by the rating matrix. */
export const RATING_TOTAL_FINITES = ['finite', 'overflow', 'absent'] as const

/** Lists the answer shape validities modeled by the settlement matrix. */
export const SETTLEMENT_ANSWER_SHAPES = ['valid', 'invalid'] as const

/** Lists the claimed success values modeled by the settlement matrix. */
export const SETTLEMENT_CLAIMED_SUCCESSES = ['yes', 'no'] as const

/** Lists the named cause flags modeled by the settlement matrix. */
export const SETTLEMENT_NAMED_CAUSES = ['yes', 'no'] as const

/** Lists the part completeness states modeled by the settlement matrix. */
export const SETTLEMENT_PARTS_COMPLETES = ['complete', 'missing'] as const

/** Lists the value finiteness states modeled by the settlement matrix. */
export const SETTLEMENT_VALUE_FINITES = ['finite', 'nonFinite'] as const

/** Lists the lifecycle states of a `Rater` instance. */
export const RATER_LIFECYCLE_STATES = ['active', 'destroyed'] as const

/** Lists the lifecycle events (methods) of a `Rater` instance. */
export const RATER_LIFECYCLE_EVENTS = ['rate', 'destroy'] as const

/** Represents one `Rater` lifecycle state. */
export type RaterLifecycleState = (typeof RATER_LIFECYCLE_STATES)[number]

/** Represents one `Rater` lifecycle event. */
export type RaterLifecycleEvent = (typeof RATER_LIFECYCLE_EVENTS)[number]

/** Carries the live `Rater` entity and recorded outcomes for a lifecycle scenario. */
export interface RaterLifecycleContext {
	readonly rater: RaterInterface
	readonly lines: readonly LineDefinition[]
	readonly outcomes: string[]
}

/** Projects a live `RatingResult` into the rating matrix outcome keys. */
export function observeRatingCase(result: RatingResult): MatrixSubject {
	return {
		success: result.success ? 'yes' : 'no',
		hasTotal: result.total === undefined ? 'no' : 'yes',
		ratedLines: result.lines.length > 0 ? 'present' : 'absent',
	}
}

/** Drives every rating matrix scenario through a real `Rater` and returns `MatrixCase` rows. */
export function buildRatingMatrixCases(): readonly MatrixCase[] {
	const rater = createRater()
	const undefinedTotalRater = createRater({ total: () => undefined })
	try {
		const doorDefinition = buildRatingDefinition('door', 'Door', [createLine('ok', 10)], {
			shape: objectShape({ age: numberShape() }),
		})
		return [
			{
				label: 'door refused',
				subject: {
					door: 'refused',
					lineSuccess: 'absent',
					lineIds: 'absent',
					totalFinite: 'absent',
				},
				observed: observeRatingCase(rater.rate(doorDefinition, { age: 'bad' })),
			},
			{
				label: 'empty lines',
				subject: {
					door: 'admitted',
					lineSuccess: 'absent',
					lineIds: 'absent',
					totalFinite: 'absent',
				},
				observed: observeRatingCase(rater.rate([], createSubject())),
			},
			{
				label: 'settled unique finite',
				subject: {
					door: 'admitted',
					lineSuccess: 'settled',
					lineIds: 'unique',
					totalFinite: 'finite',
				},
				observed: observeRatingCase(
					rater.rate([createLine('a', 10), createLine('b', 20)], createSubject()),
				),
			},
			{
				label: 'settled unique undefined total',
				subject: {
					door: 'admitted',
					lineSuccess: 'settled',
					lineIds: 'unique',
					totalFinite: 'absent',
				},
				observed: observeRatingCase(
					undefinedTotalRater.rate([createLine('a', 10)], createSubject()),
				),
			},
			{
				label: 'settled unique overflow total',
				subject: {
					door: 'admitted',
					lineSuccess: 'settled',
					lineIds: 'unique',
					totalFinite: 'overflow',
				},
				observed: observeRatingCase(
					rater.rate([createLargeLine('a'), createLargeLine('b')], createSubject()),
				),
			},
			{
				label: 'settled repeated lines',
				subject: {
					door: 'admitted',
					lineSuccess: 'settled',
					lineIds: 'repeated',
					totalFinite: 'absent',
				},
				observed: observeRatingCase(
					rater.rate([createLine('dup', 10), createLine('dup', 20)], createSubject()),
				),
			},
			{
				label: 'refused unique line',
				subject: {
					door: 'admitted',
					lineSuccess: 'refused',
					lineIds: 'unique',
					totalFinite: 'absent',
				},
				observed: observeRatingCase(
					rater.rate([createLine('ok', 10), createLookupFailureLine('bad')], { region: 'north' }),
				),
			},
			{
				label: 'refused repeated lines',
				subject: {
					door: 'admitted',
					lineSuccess: 'refused',
					lineIds: 'repeated',
					totalFinite: 'absent',
				},
				observed: observeRatingCase(
					rater.rate([createLookupFailureLine('dup'), createLine('dup', 10)], { region: 'north' }),
				),
			},
		]
	} finally {
		rater.destroy()
		undefinedTotalRater.destroy()
	}
}

/** Projects a `settleResult` output into the settlement matrix outcome keys. */
export function observeSettlementCase(result: QuantitativeResult): MatrixSubject {
	const causes = result.refusals.map((refusal) => refusal.cause)
	const refusalKind = result.success
		? 'absent'
		: causes.includes('malformed')
			? 'malformed'
			: causes.includes('silent')
				? 'silent'
				: 'named'
	return {
		settledSuccess: result.success ? 'yes' : 'no',
		refusalKind,
	}
}

/** Drives every settlement matrix rule through `settleResult` and returns `MatrixCase` rows. */
export function buildSettlementMatrixCases(): readonly MatrixCase[] {
	const definition = createStaticRate('rate', 17)
	return [
		{
			label: 'invalid shape',
			subject: {
				answerShape: 'invalid',
				claimedSuccess: 'no',
				namedCause: 'no',
				partsComplete: 'missing',
				valueFinite: 'nonFinite',
			},
			observed: observeSettlementCase(settleResult({ reasoning: 'logical' }, definition)),
		},
		{
			label: 'failed with named refusal',
			subject: {
				answerShape: 'valid',
				claimedSuccess: 'no',
				namedCause: 'yes',
				partsComplete: 'missing',
				valueFinite: 'finite',
			},
			observed: observeSettlementCase(
				settleResult(
					createQuantitativeResult({ success: false, refusals: [{ cause: 'required' }] }),
					definition,
				),
			),
		},
		{
			label: 'failed silently',
			subject: {
				answerShape: 'valid',
				claimedSuccess: 'no',
				namedCause: 'no',
				partsComplete: 'missing',
				valueFinite: 'finite',
			},
			observed: observeSettlementCase(
				settleResult(createQuantitativeResult({ success: false }), definition),
			),
		},
		{
			label: 'claimed success with refusal',
			subject: {
				answerShape: 'valid',
				claimedSuccess: 'yes',
				namedCause: 'yes',
				partsComplete: 'complete',
				valueFinite: 'finite',
			},
			observed: observeSettlementCase(
				settleResult(
					createAnsweredResult({ success: true, refusals: [{ cause: 'required' }] }),
					definition,
				),
			),
		},
		{
			label: 'claimed success with missing group',
			subject: {
				answerShape: 'valid',
				claimedSuccess: 'yes',
				namedCause: 'no',
				partsComplete: 'missing',
				valueFinite: 'finite',
			},
			observed: observeSettlementCase(
				settleResult(createAnsweredResult({ success: true, groups: [] }), definition),
			),
		},
		{
			label: 'claimed success with non-finite value',
			subject: {
				answerShape: 'valid',
				claimedSuccess: 'yes',
				namedCause: 'no',
				partsComplete: 'complete',
				valueFinite: 'nonFinite',
			},
			observed: observeSettlementCase(
				settleResult(createAnsweredResult({ success: true, value: Number.NaN }), definition),
			),
		},
		{
			label: 'settled complete finite',
			subject: {
				answerShape: 'valid',
				claimedSuccess: 'yes',
				namedCause: 'no',
				partsComplete: 'complete',
				valueFinite: 'finite',
			},
			observed: observeSettlementCase(settleResult(createAnsweredResult(), definition)),
		},
	]
}

/** Creates a fresh `Rater` context for lifecycle state-scenario execution. */
export function createRaterLifecycleContext(): RaterLifecycleContext {
	return {
		rater: createRater(),
		lines: [createLine('base', 10)],
		outcomes: [],
	}
}

function driveRaterLifecycleEvent(
	context: RaterLifecycleContext,
	event: RaterLifecycleEvent,
): string {
	if (event === 'destroy') {
		context.rater.destroy()
		return 'destroyed'
	}
	const thrown = captureError(() => context.rater.rate(context.lines, createSubject()))
	if (thrown !== undefined) {
		if (isRaterError(thrown) && thrown.code === 'DESTROYED') return 'refused'
		throw thrown
	}
	return 'result'
}

/** Observes one `(from, event)` pair against a fresh real `Rater` instance. */
export function observeRaterLifecycleOutcome(
	from: RaterLifecycleState,
	event: RaterLifecycleEvent,
): Readonly<{ to: RaterLifecycleState; outcome: string }> {
	const context = createRaterLifecycleContext()
	if (from === 'destroyed') context.rater.destroy()
	const outcome = driveRaterLifecycleEvent(context, event)
	const postRefusal = captureError(() => context.rater.rate(context.lines, createSubject()))
	const to: RaterLifecycleState =
		event === 'destroy' || isRaterError(postRefusal) ? 'destroyed' : 'active'
	context.rater.destroy()
	return { to, outcome }
}

/** Drives every `(from, event)` lifecycle pair through real `Rater` calls and returns `MatrixCase` rows. */
export function buildRaterLifecycleCases(): readonly MatrixCase[] {
	return RATER_LIFECYCLE_STATES.flatMap((from) =>
		RATER_LIFECYCLE_EVENTS.map((event) => ({
			label: `${from} -> ${event}`,
			subject: { from, event },
			observed: observeRaterLifecycleOutcome(from, event),
		})),
	)
}

/** Builds sequential `StateScenario` transitions proving the `Rater` lifecycle statechart. */
export function buildRaterLifecycleScenarios(): ReadonlyArray<
	StateScenario<RaterLifecycleState, RaterLifecycleEvent, RaterLifecycleContext>
> {
	return [
		{
			transition: { name: 'active rate stays active', from: 'active', event: 'rate', to: 'active' },
			arrange: () => {},
			act: (context) => {
				context.outcomes.push(driveRaterLifecycleEvent(context, 'rate'))
			},
			assert: (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'result') throw new Error(`Expected result, got ${String(last)}`)
				if (context.rater.emitter.destroyed) throw new Error('Expected emitter alive while active')
			},
		},
		{
			transition: {
				name: 'active destroy enters destroyed',
				from: 'active',
				event: 'destroy',
				to: 'destroyed',
			},
			arrange: () => {},
			act: (context) => {
				context.outcomes.push(driveRaterLifecycleEvent(context, 'destroy'))
			},
			assert: (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'destroyed') throw new Error(`Expected destroyed, got ${String(last)}`)
				if (!context.rater.emitter.destroyed) throw new Error('Expected emitter destroyed')
			},
		},
		{
			transition: {
				name: 'destroyed rate refuses and stays destroyed',
				from: 'destroyed',
				event: 'rate',
				to: 'destroyed',
			},
			arrange: (context) => {
				context.rater.destroy()
			},
			act: (context) => {
				context.outcomes.push(driveRaterLifecycleEvent(context, 'rate'))
			},
			assert: (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'refused') throw new Error(`Expected refused, got ${String(last)}`)
				if (!context.rater.emitter.destroyed) throw new Error('Expected emitter destroyed')
			},
		},
		{
			transition: {
				name: 'destroyed destroy stays destroyed idempotently',
				from: 'destroyed',
				event: 'destroy',
				to: 'destroyed',
			},
			arrange: (context) => {
				context.rater.destroy()
			},
			act: (context) => {
				context.outcomes.push(driveRaterLifecycleEvent(context, 'destroy'))
			},
			assert: (context) => {
				const last = context.outcomes.at(-1)
				if (last !== 'destroyed') throw new Error(`Expected destroyed, got ${String(last)}`)
				if (!context.rater.emitter.destroyed) throw new Error('Expected emitter destroyed')
			},
		},
	]
}
