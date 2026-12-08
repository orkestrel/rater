import type { JSONValue } from '@orkestrel/contract'
import type {
	Factor,
	FactorResult,
	GroupResult,
	QuantitativeDefinition,
	QuantitativeResult,
	ReasonRefusal,
} from '@orkestrel/reason'
import type {
	LineDefinition,
	LineResult,
	RatingDefinition,
	RatingExtension,
	RatingResult,
	Step,
	Worksheet,
	WorksheetFactor,
	WorksheetGroup,
	WorksheetStage,
} from './types.js'
import { attempt, isFiniteNumber, isSuccess, pickDefined } from '@orkestrel/contract'
import {
	findDuplicates,
	isQuantitativeResult,
	projectCheck,
	projectRefusal,
	projectValue,
} from '@orkestrel/reason'

/**
 * Builds a fresh {@link LineDefinition} from a line id, a display name, and the
 * line's quantitative rating definition, with `overrides` merged over those
 * defaults.
 *
 * @param id - The line id
 * @param name - The display name
 * @param rate - The line's quantitative rating definition
 * @param overrides - Optional {@link LineDefinition} fields merged over the defaults
 * @returns A fresh line definition
 *
 * @example
 * ```ts
 * import { createQuantitativeDefinition } from '@orkestrel/reason'
 * import { buildLineDefinition } from '@orkestrel/rater'
 *
 * buildLineDefinition('base', 'Base Amount', createQuantitativeDefinition('base', 'Base', []))
 * ```
 */
export function buildLineDefinition(
	id: string,
	name: string,
	rate: QuantitativeDefinition,
	overrides?: Partial<Omit<LineDefinition, 'id' | 'name' | 'rate'>>,
): LineDefinition {
	return { id, name, rate, ...overrides }
}

/**
 * Builds a fresh {@link RatingDefinition} from a rating id, a display name, and
 * the rating's ordered lines, with `overrides` merged over those defaults.
 *
 * @param id - The rating id
 * @param name - The display name
 * @param lines - The rating's ordered lines
 * @param overrides - Optional {@link RatingDefinition} fields merged over the defaults
 * @returns A fresh rating definition
 *
 * @example
 * ```ts
 * import { buildLineDefinition, buildRatingDefinition } from '@orkestrel/rater'
 * import { createQuantitativeDefinition } from '@orkestrel/reason'
 *
 * buildRatingDefinition('r1', 'Rating', [
 * 	buildLineDefinition('base', 'Base Amount', createQuantitativeDefinition('base', 'Base', [])),
 * ])
 * ```
 */
export function buildRatingDefinition(
	id: string,
	name: string,
	lines: readonly LineDefinition[],
	overrides?: Partial<Omit<RatingDefinition, 'id' | 'name' | 'lines'>>,
): RatingDefinition {
	return { id, name, lines, ...overrides }
}

/**
 * Joins one authored quantitative factor to its evaluated {@link FactorResult}.
 *
 * @param definition - The authored factor
 * @param results - The group's factor results
 * @returns A fresh worksheet factor, its `checks` empty for a factor that never ran
 *
 * @example
 * ```ts
 * import { createFieldFactor } from '@orkestrel/reason'
 * import { buildWorksheetFactor } from '@orkestrel/rater'
 *
 * const factor = createFieldFactor('seats', 'seats')
 * buildWorksheetFactor(factor, [{ id: 'seats', applied: true, value: 10, fallback: false }])
 * ```
 */
export function buildWorksheetFactor(
	definition: Factor,
	results: readonly FactorResult[],
): WorksheetFactor {
	const result = results.find((entry) => entry.id === definition.id)
	return {
		id: definition.id,
		name: definition.name,
		...(definition.description === undefined ? {} : { description: definition.description }),
		applied: result?.applied ?? false,
		...(result?.value === undefined ? {} : { value: result.value }),
		...(result?.raw === undefined ? {} : { raw: result.raw }),
		...(result?.actual === undefined ? {} : { actual: result.actual }),
		fallback: result?.fallback ?? false,
		checks: result?.checks ?? [],
	}
}

/**
 * Joins one authored quantitative group to its evaluated {@link GroupResult}.
 *
 * @param definition - The authored group
 * @param results - The definition's group results
 * @returns A fresh worksheet group
 *
 * @example
 * ```ts
 * import { createFactorGroup, createStaticFactor } from '@orkestrel/reason'
 * import { buildWorksheetGroup } from '@orkestrel/rater'
 *
 * const group = createFactorGroup('charge', 'sum', [createStaticFactor('base', 100)])
 * buildWorksheetGroup(group, [{ id: 'charge', applied: true, value: 100, factors: [] }])
 * ```
 */
export function buildWorksheetGroup(
	definition: QuantitativeDefinition['groups'][number],
	results: readonly GroupResult[],
): WorksheetGroup {
	const result = results.find((entry) => entry.id === definition.id)
	return {
		id: definition.id,
		name: definition.name,
		...(definition.description === undefined ? {} : { description: definition.description }),
		applied: result?.applied ?? false,
		...(result === undefined ? {} : { value: result.value }),
		factors: definition.factors.map((factor) =>
			buildWorksheetFactor(factor, result?.factors ?? []),
		),
	}
}

/**
 * Builds one display-neutral {@link Step} row.
 *
 * @param stage - The step's stage
 * @param id - The stage's authored id, when it has one
 * @param name - The stage's authored name, when it has one
 * @param value - The stage's resolved value
 * @returns A fresh step
 *
 * @example
 * ```ts
 * import { buildWorksheetStep } from '@orkestrel/rater'
 *
 * buildWorksheetStep('total', 'quote', 'Quote', 110)
 * // { stage: 'total', id: 'quote', name: 'Quote', value: 110 }
 * ```
 */
export function buildWorksheetStep(
	stage: WorksheetStage,
	id: string | undefined,
	name: string | undefined,
	value: number,
): Step {
	return {
		stage,
		...(id === undefined ? {} : { id }),
		...(name === undefined ? {} : { name }),
		value,
	}
}

/**
 * Builds the ordered {@link Step} rows for a resolved {@link Worksheet}.
 *
 * @param definition - The authored quantitative definition
 * @param result - The evaluated quantitative result
 * @param groups - The definition's already-joined worksheet groups
 * @returns A fresh, ordered list of steps: applied factors, then groups, then the total
 *
 * @example
 * ```ts
 * import { createFactorGroup, createQuantitativeDefinition, createQuantitativeReasoner, createReason, createStaticFactor } from '@orkestrel/reason'
 * import { buildWorksheetGroup, buildWorksheetSteps } from '@orkestrel/rater'
 *
 * const definition = createQuantitativeDefinition('base', 'Base', [createFactorGroup('g', 'sum', [createStaticFactor('flat', 100)])])
 * const result = createReason({ reasoners: [createQuantitativeReasoner()] }).reason({}, definition)
 * if (result.reasoning === 'quantitative') {
 * 	buildWorksheetSteps(definition, result, definition.groups.map((group) => buildWorksheetGroup(group, result.groups)))
 * }
 * ```
 */
export function buildWorksheetSteps(
	definition: QuantitativeDefinition,
	result: QuantitativeResult,
	groups: readonly WorksheetGroup[],
): readonly Step[] {
	const output: Step[] = []
	for (const group of groups) {
		for (const factor of group.factors) {
			if (factor.applied && factor.value !== undefined) {
				output.push(buildWorksheetStep('factor', factor.id, factor.name, factor.value))
			}
		}
		if (group.value !== undefined) {
			output.push(buildWorksheetStep('group', group.id, group.name, group.value))
		}
	}
	output.push(buildWorksheetStep('total', definition.id, definition.name, result.value))
	return output
}

/**
 * Joins a {@link QuantitativeDefinition} and its {@link QuantitativeResult} into
 * a {@link Worksheet} — the rating audit trail.
 *
 * @param definition - The authored quantitative definition
 * @param result - The evaluated quantitative result
 * @returns A fresh worksheet
 *
 * @example
 * ```ts
 * import { createFactorGroup, createQuantitativeDefinition, createQuantitativeReasoner, createReason, createStaticFactor } from '@orkestrel/reason'
 * import { buildWorksheet } from '@orkestrel/rater'
 *
 * const definition = createQuantitativeDefinition('base', 'Base', [createFactorGroup('g', 'sum', [createStaticFactor('flat', 100)])])
 * const result = createReason({ reasoners: [createQuantitativeReasoner()] }).reason({}, definition)
 * if (result.reasoning === 'quantitative') buildWorksheet(definition, result) // the full audit trail
 * ```
 */
export function buildWorksheet(
	definition: QuantitativeDefinition,
	result: QuantitativeResult,
): Worksheet {
	const groups = definition.groups.map((group) => buildWorksheetGroup(group, result.groups))
	return {
		id: definition.id,
		name: definition.name,
		aggregation: definition.aggregation,
		...(definition.precision === undefined ? {} : { precision: definition.precision }),
		value: result.value,
		groups,
		steps: buildWorksheetSteps(definition, result, groups),
		trace: result.trace,
		refusals: result.refusals,
		success: result.success,
		faults: result.faults,
		repairs: result.repairs,
		defaulted: result.defaulted,
	}
}

/**
 * Builds a rated {@link LineResult} from a line's evaluated
 * {@link QuantitativeResult}.
 *
 * @param definition - The authored line definition
 * @param result - The evaluated quantitative result
 * @returns A fresh line result
 *
 * @example
 * ```ts
 * import { createQuantitativeDefinition, createQuantitativeReasoner, createReason } from '@orkestrel/reason'
 * import { buildLineDefinition, buildLineResult } from '@orkestrel/rater'
 *
 * const line = buildLineDefinition('base', 'Base', createQuantitativeDefinition('base', 'Base', []))
 * const result = createReason({ reasoners: [createQuantitativeReasoner()] }).reason({}, line.rate)
 * if (result.reasoning === 'quantitative') buildLineResult(line, result) // amount present only on a successful worksheet
 * ```
 */
export function buildLineResult(
	definition: LineDefinition,
	result: QuantitativeResult,
): LineResult {
	return {
		id: definition.id,
		name: definition.name,
		...(result.success ? { amount: result.value } : {}),
		worksheet: buildWorksheet(definition.rate, result),
	}
}

/**
 * Copies a quantitative result into plain objects and arrays this package owns, reading each
 * member of it once.
 *
 * @remarks
 * The copy reaches the result's groups, their factors, and each factor's checks. A check's own
 * `check` and `actual`, and the entries of `refusals`, `faults`, and `repairs`, are carried as
 * they were read.
 *
 * @param result - The quantitative result to copy
 * @returns A fresh result that holds each member as it read
 *
 * @example
 * ```ts
 * import { copyResult } from '@orkestrel/rater'
 *
 * const answer = {
 * 	reasoning: 'quantitative',
 * 	value: 5,
 * 	groups: [],
 * 	count: 0,
 * 	success: true,
 * 	trace: [],
 * 	refusals: [],
 * 	faults: [],
 * 	repairs: [],
 * 	defaulted: [],
 * } as const
 * copyResult(answer) === answer // false
 * ```
 */
export function copyResult(result: QuantitativeResult): QuantitativeResult {
	const { reasoning, value, groups, count, success, trace, refusals, faults, repairs, defaulted } =
		result
	return {
		reasoning,
		value,
		groups: groups.map(({ id, applied, value: held, factors }) => ({
			id,
			applied,
			value: held,
			factors: factors.map(
				({ id: key, applied: ran, value: scored, raw, actual, fallback, checks }) => ({
					id: key,
					applied: ran,
					value: scored,
					...(raw === undefined ? {} : { raw }),
					...(actual === undefined ? {} : { actual }),
					fallback,
					...(checks === undefined
						? {}
						: {
								checks: checks.map((read) => ({
									check: read.check,
									state: read.state,
									actual: read.actual,
								})),
							}),
				}),
			),
		})),
		count,
		success,
		trace: [...trace],
		refusals: [...refusals],
		faults: [...faults],
		repairs: [...repairs],
		defaulted: [...defaulted],
	}
}

/**
 * Finds each enabled group of a definition that a result omits, and each enabled factor an
 * answered group omits.
 *
 * @remarks
 * An omitted group is named alone, because its factors have no group to answer in.
 *
 * @param definition - The authored quantitative definition
 * @param result - The result the engine answered with
 * @returns The `group`, and the `factor` where one is omitted, of each omission, in definition order
 *
 * @example
 * ```ts
 * import { createFactorGroup, createQuantitativeDefinition, createStaticFactor } from '@orkestrel/reason'
 * import { findUnansweredParts } from '@orkestrel/rater'
 *
 * const definition = createQuantitativeDefinition('quote', 'Quote', [
 * 	createFactorGroup('charge', 'sum', [createStaticFactor('base', 100)]),
 * ])
 * findUnansweredParts(definition, {
 * 	reasoning: 'quantitative',
 * 	value: 0,
 * 	groups: [],
 * 	count: 0,
 * 	success: true,
 * 	trace: [],
 * 	refusals: [],
 * 	faults: [],
 * 	repairs: [],
 * 	defaulted: [],
 * }) // [{ group: 'charge' }]
 * ```
 */
export function findUnansweredParts(
	definition: QuantitativeDefinition,
	result: QuantitativeResult,
): ReadonlyArray<Pick<ReasonRefusal, 'group' | 'factor'>> {
	if (!definition.groups.some((group) => group.enabled !== false)) return []
	const answered = new Map<string, ReadonlySet<string>>()
	for (const entry of result.groups) {
		answered.set(entry.id, new Set(entry.factors.map((factor) => factor.id)))
	}
	const unanswered: Array<Pick<ReasonRefusal, 'group' | 'factor'>> = []
	for (const group of definition.groups) {
		if (group.enabled === false) continue
		const held = answered.get(group.id)
		if (held === undefined) {
			unanswered.push({ group: group.id })
			continue
		}
		for (const factor of group.factors) {
			if (factor.enabled !== false && !held.has(factor.id)) {
				unanswered.push({ group: group.id, factor: factor.id })
			}
		}
	}
	return unanswered
}

/**
 * Finds each group id a result lists more than once, and each factor id one of its groups lists
 * more than once.
 *
 * @remarks
 * An entry that repeats an id is refused whatever it holds, because a worksheet reads the first
 * entry and a completeness check reads the last. Each repeated id is named once, however many
 * entries repeat it.
 *
 * @param result - The result the engine answered with
 * @returns The `group`, and the `factor` where a factor repeats, of each repeated id
 *
 * @example
 * ```ts
 * import { findRepeatedParts } from '@orkestrel/rater'
 *
 * const group = { id: 'charge', applied: true, value: 100, factors: [] }
 * findRepeatedParts({
 * 	reasoning: 'quantitative',
 * 	value: 100,
 * 	groups: [group, group],
 * 	count: 1,
 * 	success: true,
 * 	trace: [],
 * 	refusals: [],
 * 	faults: [],
 * 	repairs: [],
 * 	defaulted: [],
 * }) // [{ group: 'charge' }]
 * ```
 */
export function findRepeatedParts(
	result: QuantitativeResult,
): ReadonlyArray<Pick<ReasonRefusal, 'group' | 'factor'>> {
	const groups =
		result.groups.length > 1
			? findDuplicates(result.groups).map((group): Pick<ReasonRefusal, 'group' | 'factor'> => ({
					group,
				}))
			: []
	const factors = result.groups.flatMap((group) =>
		group.factors.length > 1
			? findDuplicates(group.factors).map((factor): Pick<ReasonRefusal, 'group' | 'factor'> => ({
					group: group.id,
					factor,
				}))
			: [],
	)
	if (groups.length === 0 && factors.length === 0) return []
	return [...groups, ...factors].filter(
		(part, index, all) =>
			all.findIndex((held) => held.group === part.group && held.factor === part.factor) === index,
	)
}

/**
 * Finds each line whose id an earlier line of the list holds.
 *
 * @param lines - The lines of one rating, in order
 * @returns One `definition` refusal for each such line, its `path` the id and its `index` the line's place
 *
 * @example
 * ```ts
 * import { createQuantitativeDefinition } from '@orkestrel/reason'
 * import { buildLineDefinition, findRepeatedLines } from '@orkestrel/rater'
 *
 * const rate = createQuantitativeDefinition('base', 'Base', [])
 * const line = buildLineDefinition('base', 'Base', rate)
 * findRepeatedLines([line, line]) // [{ cause: 'definition', path: ['base'], index: 1 }]
 * ```
 */
export function findRepeatedLines(lines: readonly LineDefinition[]): readonly ReasonRefusal[] {
	if (lines.length <= 1) return []
	const seen = new Set<string>()
	const repeated: ReasonRefusal[] = []
	for (let index = 0; index < lines.length; index += 1) {
		const line = lines[index]
		if (line === undefined) continue
		if (seen.has(line.id)) {
			repeated.push({ cause: 'definition', path: [line.id], index })
		} else {
			seen.add(line.id)
		}
	}
	return repeated
}

/**
 * Holds an engine's answer to what its own members and the definition support.
 *
 * @remarks
 * The answer is read once, through {@link copyResult}, and every verdict follows from that copy.
 * An answer that is no quantitative result is `malformed` alone. A success beside a refusal or a
 * fault, beside each enabled group or factor the answer omits, beside each group or factor id it
 * lists more than once, and beside a value that is not a finite number, fails closed with one
 * `malformed` refusal for each, the part in `group` and `factor` and the value in `actual`. A failure that names no refusal and no fault is
 * `silent`. Any other answer returns as its copy.
 *
 * @param answer - What the engine answered
 * @param definition - The authored quantitative definition the engine ran
 * @returns A fresh result the package owns
 *
 * @example
 * ```ts
 * import { createQuantitativeDefinition } from '@orkestrel/reason'
 * import { settleResult } from '@orkestrel/rater'
 *
 * settleResult(
 * 	{
 * 		reasoning: 'quantitative',
 * 		value: 5,
 * 		groups: [],
 * 		count: 0,
 * 		success: false,
 * 		trace: [],
 * 		refusals: [],
 * 		faults: [],
 * 		repairs: [],
 * 		defaulted: [],
 * 	},
 * 	createQuantitativeDefinition('base', 'Base', []),
 * ).refusals // [{ cause: 'silent' }]
 * ```
 */
export function settleResult(
	answer: unknown,
	definition: QuantitativeDefinition,
): QuantitativeResult {
	const copied = isQuantitativeResult(answer) ? attempt(() => copyResult(answer)) : undefined
	if (copied === undefined || !isSuccess(copied) || !isQuantitativeResult(copied.value)) {
		return buildMalformedResult()
	}
	const result = copied.value
	const { success, value, refusals, faults } = result
	const named = refusals.length > 0 || faults.length > 0
	if (!success) return named ? result : { ...result, refusals: [{ cause: 'silent' }] }
	const held: ReadonlyArray<Pick<ReasonRefusal, 'actual' | 'group' | 'factor'>> = [
		...(named ? [{}] : []),
		...findUnansweredParts(definition, result),
		...findRepeatedParts(result),
		...(isFiniteNumber(value) ? [] : [{ actual: value }]),
	]
	if (held.length === 0) return result
	const contradictions = held.map((part): ReasonRefusal => ({ cause: 'malformed', ...part }))
	return { ...result, success: false, refusals: [...refusals, ...contradictions] }
}

/**
 * Builds the failed {@link QuantitativeResult} for an engine answer that is no quantitative result.
 *
 * @returns A fresh failed result carrying one `malformed` refusal
 *
 * @example
 * ```ts
 * import { buildMalformedResult } from '@orkestrel/rater'
 *
 * buildMalformedResult().refusals // [{ cause: 'malformed' }]
 * ```
 */
export function buildMalformedResult(): QuantitativeResult {
	return {
		reasoning: 'quantitative',
		value: 0,
		groups: [],
		count: 0,
		success: false,
		trace: [],
		refusals: [{ cause: 'malformed' }],
		faults: [],
		repairs: [],
		defaulted: [],
	}
}

/**
 * Sums defined line amounts.
 *
 * @param lines - The rated lines
 * @returns The sum, or `undefined` when no line has an amount or any line refused
 *
 * @example
 * ```ts
 * import { createFactorGroup, createQuantitativeDefinition, createQuantitativeReasoner, createReason, createStaticFactor } from '@orkestrel/reason'
 * import { buildLineDefinition, buildLineResult, sumAmounts } from '@orkestrel/rater'
 *
 * const rate = createQuantitativeDefinition('base', 'Base', [createFactorGroup('g', 'sum', [createStaticFactor('flat', 100)])])
 * const line = buildLineDefinition('base', 'Base', rate)
 * const result = createReason({ reasoners: [createQuantitativeReasoner()] }).reason({}, rate)
 * if (result.reasoning === 'quantitative') sumAmounts([buildLineResult(line, result)]) // 100
 * ```
 */
export function sumAmounts(lines: readonly LineResult[]): number | undefined {
	// A total over a line that refused would read as an answer for the whole subject.
	if (!lines.every((rated) => rated.worksheet.success)) return undefined
	return Iterator.from(lines).reduce<number | undefined>(
		(total, rated) => (rated.amount === undefined ? total : (total ?? 0) + rated.amount),
		undefined,
	)
}

/**
 * Projects a result to the JSON its contract reads.
 *
 * @remarks
 * A factor's `actual`, a check's `actual`, and a refusal's `actual` hold whatever the subject held
 * and a worksheet's numbers may be `NaN`, so a result crosses a boundary as this projection, each
 * `actual` on its own budget.
 *
 * @param result - The rating result
 * @returns Its JSON projection, which `ratingResultContract` admits
 *
 * @example
 * ```ts
 * import { createRater, projectRatingResult, ratingResultContract } from '@orkestrel/rater'
 *
 * const rater = createRater()
 * ratingResultContract.is(projectRatingResult(rater.rate([], {}))) // true
 * rater.destroy()
 * ```
 */
export function projectRatingResult(result: RatingResult): JSONValue | undefined {
	const lines = result.lines.map((line) => ({
		...line,
		worksheet: {
			...line.worksheet,
			refusals: line.worksheet.refusals.map((refusal) => projectRefusal(refusal)),
			groups: line.worksheet.groups.map((group) => ({
				...group,
				factors: group.factors.map((factor) => ({
					...factor,
					actual: projectValue(factor.actual),
					checks: factor.checks.map((check) => projectCheck(check)),
				})),
			})),
		},
	}))
	const refusals = result.refusals.map((refusal) => projectRefusal(refusal))
	return projectValue({ ...result, refusals, lines }, new Set(), { left: Number.POSITIVE_INFINITY })
}

/**
 * Extends a {@link RatingDefinition} copy-on-write, replacing matching lines by id and appending new ones.
 *
 * @param definition - The base rating definition
 * @param changes - Partial field overrides and additional or replacement lines
 * @returns A fresh rating definition with the merged fields and lines
 *
 * @example
 * ```ts
 * import { buildLineDefinition, buildRatingDefinition, extendRatingDefinition } from '@orkestrel/rater'
 * import { createQuantitativeDefinition } from '@orkestrel/reason'
 *
 * const base = buildLineDefinition('base', 'Base', createQuantitativeDefinition('base', 'Base', []))
 * const extra = buildLineDefinition('fee', 'Fee', createQuantitativeDefinition('fee', 'Fee', []))
 * extendRatingDefinition(buildRatingDefinition('r1', 'Rating', [base]), { lines: [extra] }).lines.length // 2
 * ```
 */
export function extendRatingDefinition(
	definition: RatingDefinition,
	changes: RatingExtension,
): RatingDefinition {
	const lines = [...definition.lines]
	const indexById = new Map<string, number>()
	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i]
		if (line !== undefined) indexById.set(line.id, i)
	}
	if (changes.lines !== undefined) {
		for (const incoming of changes.lines) {
			const existing = indexById.get(incoming.id)
			if (existing !== undefined) {
				lines[existing] = incoming
			} else {
				indexById.set(incoming.id, lines.length)
				lines.push(incoming)
			}
		}
	}
	const optionals = pickDefined({
		description: changes.description ?? definition.description,
		metadata: changes.metadata ?? definition.metadata,
		shape: changes.shape ?? definition.shape,
	})
	return {
		id: changes.id ?? definition.id,
		name: changes.name ?? definition.name,
		...optionals,
		lines,
	}
}
