import type { AuditFault, ContractShape, FieldPath, OptionFieldsFor } from '@orkestrel/contract'
import type { EmitterHooks, EmitterInterface } from '@orkestrel/emitter'
import type {
	Check,
	QuantitativeDefinition,
	QuantitativeResult,
	ReasonInterface,
	ReasonRefusal,
	ReasonResult,
	Subject,
} from '@orkestrel/reason'
import type {
	LineDefinition,
	LineResult,
	RaterEventMap,
	RaterInterface,
	RaterOptions,
	RatingDefinition,
	RatingResult,
	TotalHandler,
} from './types.js'
import { Emitter } from '@orkestrel/emitter'
import {
	defaultOption,
	isArray,
	isBoolean,
	isFiniteNumber,
	isFunction,
	isObject,
	isRecord,
	isSuccess,
	optionalOption,
	pickDefined,
	readArrayEntries,
	resolveOptions,
} from '@orkestrel/contract'
import {
	createQuantitativeReasoner,
	createReason,
	createSubjectDoor,
	DEFAULT_TRACE,
	filterUniqueFaults,
	filterUniqueFields,
	isReasonError,
	matchesFrozenTree,
	nestRefusals,
	scanShape,
	scanShapeReads,
} from '@orkestrel/reason'
import { RaterError } from './errors.js'
import { buildLineResult, findRepeatedLines, settleResult, sumAmounts } from './helpers.js'
import { isLineDefinition, isRatingDefinition } from './validators.js'

/**
 * Orchestrates rating — owns (or receives) the shared quantitative
 * reasoning engine and projects results into the rating domain vocabulary.
 *
 * @remarks
 * When no `engine` is injected, `Rater` builds and owns its own
 * quantitative-only engine (`bail: false`) — Rater performs no evaluation
 * arithmetic of its own; it only orchestrates and projects. The
 * array-of-lines `rate` overload is declared first so a plain line list
 * resolves to that form. `destroy()` destroys an owned engine, then the
 * emitter last; an injected engine is never destroyed. Afterwards every
 * other method throws {@link RaterError} `'DESTROYED'`.
 *
 * @example
 * ```ts
 * import { Rater } from '@orkestrel/rater'
 *
 * const rater = new Rater()
 * rater.rate([], { id: 'subject-1' }).success // true
 * rater.destroy()
 * ```
 */
export class Rater implements RaterInterface {
	readonly #emitter: Emitter<RaterEventMap>
	readonly #engine: ReasonInterface
	readonly #owned: boolean
	readonly #total: TotalHandler | undefined
	readonly #trace: boolean
	readonly #door = createSubjectDoor()
	readonly #plans = new WeakMap<
		object,
		{
			readonly lines: readonly LineDefinition[]
			readonly shape: ContractShape | undefined
			readonly repeated: readonly ReasonRefusal[]
		}
	>()
	readonly #validLines = new WeakSet<LineDefinition>()
	#destroyed = false

	constructor(options?: RaterOptions) {
		const resolved = resolveOptions(
			options,
			{
				on: optionalOption(
					(value): value is EmitterHooks<RaterEventMap> =>
						isRecord(value) &&
						Object.values(value).every((hook) => hook === undefined || isFunction(hook)),
				),
				error: optionalOption(isFunction),
				engine: optionalOption(
					(value): value is ReasonInterface =>
						(isObject(value) || isFunction(value)) &&
						!isArray(value) &&
						isFunction(Reflect.get(value, 'reason')),
				),
				total: optionalOption((value): value is TotalHandler => isFunction(value)),
				trace: defaultOption(isBoolean, DEFAULT_TRACE),
			} satisfies OptionFieldsFor<RaterOptions>,
			{ door: 'Rater' },
		)
		this.#emitter = new Emitter<RaterEventMap>(
			pickDefined({ on: resolved.on, error: resolved.error }),
		)
		this.#owned = resolved.engine === undefined
		this.#engine =
			resolved.engine ??
			createReason({
				reasoners: [createQuantitativeReasoner({ trace: resolved.trace })],
				bail: false,
			})
		this.#total = resolved.total
		this.#trace = resolved.trace
	}

	get emitter(): EmitterInterface<RaterEventMap> {
		return this.#emitter
	}

	// Array overload first so a plain line list resolves to that form.
	rate(lines: readonly LineDefinition[], subject: Subject): RatingResult
	rate(definition: RatingDefinition, subject: Subject): RatingResult
	rate(input: readonly LineDefinition[] | RatingDefinition, subject: Subject): RatingResult {
		this.#ensureAlive()
		const resolved = this.#resolvePlan(input)
		const plan = resolved.plan
		if (!isRecord(subject)) throw new RaterError('MISMATCH', 'Subject must be a record')
		if (!resolved.cached && plan.shape !== undefined) {
			this.#validateRatingShape(plan.shape, plan.lines)
		}
		if (!resolved.cached && resolved.frozen && isObject(input)) {
			this.#plans.set(input, plan)
		}
		const admission = this.#door.admit(subject, plan.shape)
		const admitted = admission.subject
		if (admitted === undefined) {
			const refused: RatingResult = {
				lines: [],
				success: false,
				refusals: admission.refusals,
				faults: admission.faults,
				repairs: [],
				defaulted: [],
			}
			this.#emitter.emit('rate', subject, refused)
			return refused
		}
		const results: LineResult[] = []
		const rawFaults: AuditFault[] = []
		const rawRepairs: AuditFault[] = [...admission.repairs]
		const rawDefaulted: FieldPath[] = [...admission.defaulted]
		const refusals: ReasonRefusal[] = []
		for (let index = 0; index < plan.lines.length; index += 1) {
			const line = plan.lines[index]
			if (line === undefined) continue
			const ratedLine = this.#rateLine(line, admitted)
			results.push(ratedLine)
			const { worksheet } = ratedLine
			if (worksheet.faults.length > 0) rawFaults.push(...worksheet.faults)
			if (worksheet.refusals.length > 0) {
				refusals.push(...nestRefusals(worksheet.refusals, ratedLine.id))
			}
			if (worksheet.repairs.length > 0) rawRepairs.push(...worksheet.repairs)
			if (worksheet.defaulted.length > 0) rawDefaulted.push(...worksheet.defaulted)
		}
		// Clone repeated-line refusals so callers cannot mutate a cached plan entry.
		if (plan.repeated.length > 0) {
			for (const entry of plan.repeated) {
				refusals.push({
					...entry,
					...(entry.path === undefined ? {} : { path: [...entry.path] }),
				})
			}
		}
		const rated =
			refusals.length === 0 &&
			rawFaults.length === 0 &&
			results.every((entry) => entry.worksheet.success)
		// No handler totals a line that refused, because the total would read as an answer.
		const summed = rated ? (this.#total ?? sumAmounts)(results) : undefined
		// A total past what a number holds is no answer either, and the sum alone can overflow.
		const overflowed = summed !== undefined && !isFiniteNumber(summed)
		// A line's refusals, each located under its id, then repeated lines, then the total's.
		if (overflowed) refusals.push({ cause: 'value', actual: summed })
		const total = overflowed ? undefined : summed
		const success = rated && !overflowed
		const faults = rawFaults.length === 0 ? [] : filterUniqueFaults(rawFaults)
		const repairs = rawRepairs.length === 0 ? [] : filterUniqueFaults(rawRepairs)
		const defaulted = rawDefaulted.length === 0 ? [] : filterUniqueFields(rawDefaulted)
		const result: RatingResult = {
			lines: results,
			...(total === undefined ? {} : { total }),
			success,
			refusals,
			faults,
			repairs,
			defaulted,
		}
		this.#emitter.emit('rate', admitted, result)
		return result
	}

	destroy(): void {
		if (this.#destroyed) return
		this.#destroyed = true
		if (this.#owned) this.#engine.destroy()
		this.#emitter.destroy()
	}

	// Single-pass validation and compilation: caches deeply frozen plans and individual frozen lines.
	#resolvePlan(input: readonly LineDefinition[] | RatingDefinition): {
		readonly cached: boolean
		readonly frozen: boolean
		readonly plan: {
			readonly lines: readonly LineDefinition[]
			readonly shape: ContractShape | undefined
			readonly repeated: readonly ReasonRefusal[]
		}
	} {
		if (!isObject(input)) this.#invalidDefinition()
		const cached = this.#plans.get(input)
		if (cached !== undefined) return { cached: true, frozen: true, plan: cached }
		const frozen = Object.isFrozen(input) && matchesFrozenTree(input)
		const plan = isArray<LineDefinition>(input)
			? this.#resolveLineList(input, frozen)
			: this.#resolveRatingDefinition(input, frozen)
		return { cached: false, frozen, plan }
	}

	#resolveLineList(
		input: readonly LineDefinition[],
		frozen: boolean,
	): {
		readonly lines: readonly LineDefinition[]
		readonly shape: ContractShape | undefined
		readonly repeated: readonly ReasonRefusal[]
	} {
		const read = readArrayEntries(input)
		if (!isSuccess(read) || !read.value.dense) this.#invalidDefinition()
		const lines: LineDefinition[] = []
		for (const entry of read.value.entries) {
			if (!this.#validateLine(entry, frozen)) this.#invalidDefinition()
			lines.push(entry)
		}
		return { lines, shape: undefined, repeated: findRepeatedLines(lines) }
	}

	#resolveRatingDefinition(
		input: RatingDefinition,
		frozen: boolean,
	): {
		readonly lines: readonly LineDefinition[]
		readonly shape: ContractShape | undefined
		readonly repeated: readonly ReasonRefusal[]
	} {
		if (!isRatingDefinition(input)) this.#invalidDefinition()
		const read = readArrayEntries(input.lines)
		if (!isSuccess(read) || !read.value.dense) this.#invalidDefinition()
		const lines: LineDefinition[] = []
		for (const entry of read.value.entries) {
			if (entry !== undefined) lines.push(entry)
		}
		const { shape } = input
		for (const line of lines) {
			if (frozen || (Object.isFrozen(line) && matchesFrozenTree(line))) {
				this.#validLines.add(line)
			}
		}
		return { lines, shape, repeated: findRepeatedLines(lines) }
	}

	#validateRatingShape(shape: ContractShape, lines: readonly LineDefinition[]): void {
		const checks: Check[] = []
		const fields: FieldPath[] = []
		for (const line of lines) {
			for (const group of line.rate.groups) {
				for (const factor of group.factors) {
					if (factor.checks !== undefined) checks.push(...factor.checks)
					if (factor.source.origin !== 'static') fields.push(factor.source.field)
				}
			}
		}
		const errors = [...scanShape(shape), ...scanShapeReads(shape, checks, fields, new Set()).errors]
		if (errors.length > 0) {
			throw new RaterError('DEFINITION', `Rating shape is invalid: ${errors.join(', ')}`)
		}
	}

	#invalidDefinition(): never {
		throw new RaterError(
			'DEFINITION',
			'Rating input must be an array of line definitions or a rating definition',
		)
	}

	#validateLine(entry: LineDefinition | undefined, frozen: boolean): entry is LineDefinition {
		if (!isObject(entry)) return false
		if (this.#validLines.has(entry)) return true
		if (!isLineDefinition(entry)) return false
		if (frozen || (Object.isFrozen(entry) && matchesFrozenTree(entry))) {
			this.#validLines.add(entry)
		}
		return true
	}

	#rateLine(line: LineDefinition, subject: Subject): LineResult {
		const result = this.#reasonQuantitative(line, subject)
		const lineResult = buildLineResult(line, result)
		return !this.#owned && !this.#trace
			? { ...lineResult, worksheet: { ...lineResult.worksheet, trace: [] } }
			: lineResult
	}

	// On the owned quantitative engine with a deeply frozen validated line, Reason + QuantitativeReasoner
	// already guarantee result shape, ownership, completeness, uniqueness, and finiteness; mutable lines
	// and foreign engines go through settleResult so in-place rate mutations never bypass completeness.
	#reasonQuantitative(line: LineDefinition, subject: Subject): QuantitativeResult {
		const answer = this.#reason(subject, line.rate)
		if (this.#owned && this.#validLines.has(line) && answer.reasoning === 'quantitative') {
			return answer
		}
		return settleResult(answer, line.rate)
	}

	// An invalid line definition is an authoring error, so it reaches the caller as one.
	#reason(subject: Subject, definition: QuantitativeDefinition): ReasonResult {
		try {
			return this.#engine.reason(subject, definition)
		} catch (error) {
			if (isReasonError(error) && error.code === 'INVALID') {
				throw new RaterError('DEFINITION', error.message)
			}
			throw error
		}
	}

	#ensureAlive(): void {
		if (this.#destroyed) throw new RaterError('DESTROYED', 'Rater has been destroyed')
	}
}
