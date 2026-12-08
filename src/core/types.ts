import type { AuditFault, ContractShape, FieldPath, JSONValue } from '@orkestrel/contract'
import type { EmitterErrorHandler, EmitterHooks, EmitterInterface } from '@orkestrel/emitter'
import type {
	Aggregation,
	CheckResult,
	QuantitativeDefinition,
	ReasonInterface,
	ReasonRefusal,
	Subject,
} from '@orkestrel/reason'

/** Names a worksheet derivation step stage. */
export type WorksheetStage = 'factor' | 'group' | 'total'

/** Names a coded {@link RaterError} programmer-error code. */
export type RaterErrorCode = 'DEFINITION' | 'MISMATCH' | 'DESTROYED'

/** Represents a pure total port over resolved lines. */
export type TotalHandler = (lines: readonly LineResult[]) => number | undefined

/**
 * Represents one rateable line — a quantitative definition joined to display metadata.
 *
 * @remarks
 * `rate` is a plain reason {@link QuantitativeDefinition}; Rater delegates every
 * actual evaluation of it to the shared engine.
 */
export interface LineDefinition {
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly rate: QuantitativeDefinition
	readonly metadata?: JSONValue
}

/**
 * Represents a pure authored rating — a named, ordered set of lines.
 *
 * @remarks
 * `rate` accepts either a plain `readonly LineDefinition[]` or a full
 * `RatingDefinition`; the array overload is the terse path, this shape adds
 * an id, a name, and optional metadata for authoring and storage.
 */
export interface RatingDefinition {
	readonly id: string
	readonly name: string
	readonly description?: string
	readonly lines: readonly LineDefinition[]
	readonly metadata?: JSONValue
	readonly shape?: ContractShape
}

/** Carries optional overrides merged over a {@link RatingDefinition}. */
export interface RatingExtension {
	readonly id?: string
	readonly name?: string
	readonly description?: string
	readonly lines?: readonly LineDefinition[]
	readonly metadata?: JSONValue
	readonly shape?: ContractShape
}

/**
 * Represents a resolved quantitative factor, joined to its authored metadata.
 *
 * @remarks
 * `raw` is the source value before transforms and bounds, `actual` is what the source read at
 * its field, and `fallback` is true when the factor's fallback supplied `raw`. `checks` holds each
 * check beside what it read, and is empty for a factor that never ran.
 */
export interface WorksheetFactor {
	readonly id: string
	readonly name?: string
	readonly description?: string
	readonly applied: boolean
	readonly value?: number
	readonly raw?: number
	readonly actual?: unknown
	readonly fallback: boolean
	readonly checks: readonly CheckResult[]
}

/**
 * Represents a resolved quantitative group, joined to its authored metadata.
 *
 * @remarks
 * `value` is absent for a group the result holds no answer for: a disabled group, or one a
 * failed run never reached.
 */
export interface WorksheetGroup {
	readonly id: string
	readonly name?: string
	readonly description?: string
	readonly applied: boolean
	readonly value?: number
	readonly factors: readonly WorksheetFactor[]
}

/** Represents a display-neutral worksheet derivation step. */
export interface Step {
	readonly stage: WorksheetStage
	readonly id?: string
	readonly name?: string
	readonly value: number
}

/**
 * Represents a quantitative definition joined to its result — the rating audit trail.
 *
 * @remarks
 * `refusals` are the engine's own, with no `path` of this package's.
 */
export interface Worksheet {
	readonly id: string
	readonly name: string
	readonly aggregation: Aggregation
	readonly precision?: number
	readonly value: number
	readonly groups: readonly WorksheetGroup[]
	readonly steps: readonly Step[]
	readonly trace: readonly string[]
	readonly refusals: readonly ReasonRefusal[]
	readonly success: boolean
	readonly faults: readonly AuditFault[]
	readonly repairs: readonly AuditFault[]
	readonly defaulted: readonly FieldPath[]
}

/**
 * Represents one line's rating outcome.
 *
 * @remarks
 * `worksheet` is always present — even a failed evaluation resolves to a
 * type-shaped failure worksheet, so a `LineResult` is always constructible.
 * The worksheet also carries the line's outcome: `amount` is present only
 * when `worksheet.success` is `true`.
 */
export interface LineResult {
	readonly id: string
	readonly name: string
	readonly amount?: number
	readonly worksheet: Worksheet
}

/**
 * Represents a rated outcome across every line of one `rate` call.
 *
 * @remarks
 * `total` is derived by the {@link TotalHandler} (default {@link sumAmounts})
 * over `lines` — only successfully rated lines carry an `amount`. `success`
 * is `false` exactly when `refusals` or `faults` holds an entry. Each refusal a line
 * gave opens its `path` with that line's id, and a total that is not a finite number is
 * a `value` refusal with no `path`.
 */
export interface RatingResult {
	readonly lines: readonly LineResult[]
	readonly total?: number
	readonly success: boolean
	readonly refusals: readonly ReasonRefusal[]
	readonly faults: readonly AuditFault[]
	readonly repairs: readonly AuditFault[]
	readonly defaulted: readonly FieldPath[]
}

/**
 * Represents the push observation surface of a {@link RaterInterface}.
 *
 * @remarks
 * `rate` fires once per `rate` call, carrying the rated subject and the result.
 */
export type RaterEventMap = {
	/** Fires when a subject is rated — carries the subject and its result. */
	readonly rate: readonly [subject: Subject, result: RatingResult]
}

/**
 * Configures `createRater` and the `Rater` constructor.
 *
 * @remarks
 * `engine` — an injected {@link ReasonInterface}; when omitted, `Rater` builds
 * and owns its own quantitative-only engine (`bail: false`), destroying it on
 * `destroy()`. `total` — a {@link TotalHandler} overriding the default
 * {@link sumAmounts} projection. `trace` — if `true`, records worksheet execution
 * trace entries; if `false`, configures the owned reasoner and forces `worksheet.trace`
 * empty (`[]`). Default: `true`.
 */
export interface RaterOptions {
	readonly on?: EmitterHooks<RaterEventMap>
	readonly error?: EmitterErrorHandler
	readonly engine?: ReasonInterface
	readonly total?: TotalHandler
	readonly trace?: boolean
}

/**
 * Represents the rating orchestrator over the shared quantitative reasoning engine.
 *
 * @remarks
 * The array-of-lines `rate` overload is declared first so a plain line list
 * resolves to that form. Each overload rates a single subject — there is no
 * batch-of-subjects overload.
 */
export interface RaterInterface {
	/** Holds the typed emitter every `rate` call fires its event through. */
	readonly emitter: EmitterInterface<RaterEventMap>
	/**
	 * Rates an array of lines, or a {@link RatingDefinition}, against one subject over
	 * the shared quantitative engine.
	 */
	rate(lines: readonly LineDefinition[], subject: Subject): RatingResult
	rate(definition: RatingDefinition, subject: Subject): RatingResult
	/**
	 * Destroys an owned engine and then the emitter, and does nothing on a later
	 * call.
	 */
	destroy(): void
}
