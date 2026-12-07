import { attempt } from '@orkestrel/contract'
import { createCheck, createLogicalDefinition } from '@orkestrel/reason'
import { createHostileValues } from '@orkestrel/test'
import {
	buildLineDefinition,
	buildRatingDefinition,
	createRater,
	isLineDefinition,
	isLineResult,
	isRatingDefinition,
	isRatingResult,
	isStep,
	isWorksheet,
	isWorksheetFactor,
	isWorksheetGroup,
	isWorksheetStage,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { buildNestedMetadata, createLine, createQuoteRate } from '../../setup.js'

const ADVERSARIAL_INPUTS: readonly unknown[] = [
	null,
	undefined,
	0,
	'',
	true,
	Number.NaN,
	[],
	[1, 2, 3],
	{ id: 'a' },
	...createHostileValues(),
]

describe('validators — isWorksheetStage', () => {
	it('accepts the factor, group, and total stage literals', () => {
		expect(isWorksheetStage('factor')).toBe(true)
		expect(isWorksheetStage('group')).toBe(true)
		expect(isWorksheetStage('total')).toBe(true)
	})

	it('rejects everything else without throwing', () => {
		for (const input of [...ADVERSARIAL_INPUTS, 'step']) {
			expect(() => isWorksheetStage(input)).not.toThrow()
			expect(isWorksheetStage(input)).toBe(false)
		}
	})

	it('is exact-literal strict — near-miss casing and whitespace are rejected', () => {
		for (const input of ['Factor', 'GROUP', ' group ']) {
			expect(() => isWorksheetStage(input)).not.toThrow()
			expect(isWorksheetStage(input)).toBe(false)
		}
	})
})

describe('validators — isLineDefinition', () => {
	const rate = createLine('line', 10).rate

	it('accepts a minimal and a fully-populated line definition', () => {
		expect(isLineDefinition(buildLineDefinition('line', 'Line', rate))).toBe(true)
		expect(
			isLineDefinition(
				buildLineDefinition('line', 'Line', rate, { description: 'd', metadata: { a: 1 } }),
			),
		).toBe(true)
	})

	it('accepts a null-prototype record satisfying the exact shape', () => {
		const nullProto: Record<string, unknown> = Object.create(null)
		Object.assign(nullProto, buildLineDefinition('line', 'Line', rate))
		expect(isLineDefinition(nullProto)).toBe(true)
	})

	it('rejects missing required keys', () => {
		expect(isLineDefinition({ id: 'line', name: 'Line' })).toBe(false)
		expect(isLineDefinition({ name: 'Line', rate })).toBe(false)
		expect(isLineDefinition({ id: 'line', rate })).toBe(false)
	})

	it('rejects empty id and empty name', () => {
		expect(isLineDefinition({ id: '', name: 'Line', rate })).toBe(false)
		expect(isLineDefinition({ id: 'line', name: '', rate })).toBe(false)
	})

	it('rejects wrong-typed fields', () => {
		expect(isLineDefinition({ id: 1, name: 'Line', rate })).toBe(false)
		expect(
			isLineDefinition({ id: 'line', name: 'Line', rate: createLogicalDefinition('l', 'L', []) }),
		).toBe(false)
		expect(isLineDefinition({ id: 'line', name: 'Line', rate, description: 5 })).toBe(false)
	})

	it('rejects an extra key on an otherwise valid record', () => {
		expect(isLineDefinition({ id: 'line', name: 'Line', rate, bogus: true })).toBe(false)
	})

	it('rejects a rate that is object-shaped but not a valid quantitative definition', () => {
		const badRate = { reasoning: 'quantitative', id: 'x', name: 'x', groups: 'nope' }
		expect(isLineDefinition({ id: 'x', name: 'X', rate: badRate })).toBe(false)
	})

	it('rejects cyclic metadata without throwing', () => {
		const cyclic: Record<string, unknown> = {}
		cyclic.self = cyclic
		const candidate = { ...buildLineDefinition('line', 'Line', rate), metadata: cyclic }
		expect(() => isLineDefinition(candidate)).not.toThrow()
		expect(isLineDefinition(candidate)).toBe(false)
	})

	it('walks deeply nested metadata without throwing, rejecting a non-finite leaf', () => {
		const deep = buildNestedMetadata(Number.NaN, 500)
		const candidate = { ...buildLineDefinition('line', 'Line', rate), metadata: deep }
		expect(() => isLineDefinition(candidate)).not.toThrow()
		expect(isLineDefinition(candidate)).toBe(false)
	})

	it('walks deeply nested metadata without throwing, accepting a valid leaf', () => {
		const deep = buildNestedMetadata(1, 500)
		const candidate = { ...buildLineDefinition('line', 'Line', rate), metadata: deep }
		expect(() => isLineDefinition(candidate)).not.toThrow()
		expect(isLineDefinition(candidate)).toBe(true)
	})

	it('rejects adversarial inputs without throwing', () => {
		for (const input of ADVERSARIAL_INPUTS) {
			expect(() => isLineDefinition(input)).not.toThrow()
			expect(isLineDefinition(input)).toBe(false)
		}
	})
})

describe('validators — isRatingDefinition', () => {
	const line = buildLineDefinition('line', 'Line', createLine('line', 10).rate)

	it('accepts a minimal and a fully-populated rating definition', () => {
		expect(isRatingDefinition(buildRatingDefinition('r', 'R', [line]))).toBe(true)
		expect(
			isRatingDefinition(
				buildRatingDefinition('r', 'R', [line], { description: 'd', metadata: { a: 1 } }),
			),
		).toBe(true)
	})

	it('rejects an empty lines array', () => {
		expect(isRatingDefinition({ id: 'r1', name: 'Rating', lines: [] })).toBe(false)
		expect(isRatingDefinition(buildRatingDefinition('r', 'R', []))).toBe(false)
	})

	it('rejects empty id and empty name', () => {
		expect(isRatingDefinition({ id: '', name: 'Rating', lines: [line] })).toBe(false)
		expect(isRatingDefinition({ id: 'r1', name: '', lines: [line] })).toBe(false)
	})

	it('rejects missing required keys', () => {
		expect(isRatingDefinition({ id: 'r', name: 'R' })).toBe(false)
		expect(isRatingDefinition({ name: 'R', lines: [line] })).toBe(false)
	})

	it('rejects a non-array lines and a lines array containing one invalid entry', () => {
		expect(isRatingDefinition({ id: 'r', name: 'R', lines: 'nope' })).toBe(false)
		expect(isRatingDefinition({ id: 'r', name: 'R', lines: [line, { id: 'bad' }] })).toBe(false)
	})

	it('rejects an extra key on an otherwise valid record', () => {
		expect(isRatingDefinition({ id: 'r', name: 'R', lines: [line], bogus: true })).toBe(false)
	})

	it('accepts duplicate line ids', () => {
		const duplicate = buildLineDefinition('line', 'Line 2', createLine('line', 20).rate)
		expect(isRatingDefinition(buildRatingDefinition('r', 'R', [line, duplicate]))).toBe(true)
	})

	it('rejects adversarial inputs without throwing', () => {
		for (const input of ADVERSARIAL_INPUTS) {
			expect(() => isRatingDefinition(input)).not.toThrow()
			expect(isRatingDefinition(input)).toBe(false)
		}
	})
})

describe('validators — isWorksheetFactor', () => {
	const factor = { id: 'base', applied: true, fallback: false, checks: [] }
	const checked = { check: createCheck('age', 'above', 18), state: 'met', actual: 25 }

	it('admits unknown members and prototypes and keeps values as plain numbers', () => {
		const candidate = Object.assign(Object.create(null), factor, {
			value: Number.NaN,
			extra: true,
		})
		expect(isWorksheetFactor(candidate)).toBe(true)
	})

	it('accepts a real class instance with prototype accessors', () => {
		const candidate = new (class {
			get id(): string {
				return 'base'
			}

			get name(): string {
				return 'Base'
			}

			get description(): string {
				return 'Base amount'
			}

			get applied(): boolean {
				return true
			}

			get value(): number {
				return 100
			}

			get raw(): number {
				return 100
			}

			get actual(): unknown {
				return 100
			}

			get fallback(): boolean {
				return false
			}

			get checks(): readonly unknown[] {
				return []
			}
		})()
		expect(isWorksheetFactor(candidate)).toBe(true)
	})

	it('accepts absent and undefined optional members, and leaves actual unread', () => {
		expect(isWorksheetFactor(factor)).toBe(true)
		expect(
			isWorksheetFactor({
				...factor,
				name: undefined,
				description: undefined,
				value: undefined,
				raw: undefined,
			}),
		).toBe(true)
		expect(
			isWorksheetFactor({
				...factor,
				get actual(): never {
					throw new Error('actual must stay unread')
				},
			}),
		).toBe(true)
		expect(isWorksheetFactor({ ...factor, actual: { nested: true }, checks: [checked] })).toBe(true)
	})

	it('rejects every wrong typed member', () => {
		expect(isWorksheetFactor({ ...factor, id: 1 })).toBe(false)
		expect(isWorksheetFactor({ ...factor, name: 1 })).toBe(false)
		expect(isWorksheetFactor({ ...factor, description: 1 })).toBe(false)
		expect(isWorksheetFactor({ ...factor, applied: 'yes' })).toBe(false)
		expect(isWorksheetFactor({ ...factor, value: '1' })).toBe(false)
		expect(isWorksheetFactor({ ...factor, raw: '1' })).toBe(false)
		expect(isWorksheetFactor({ ...factor, fallback: 'no' })).toBe(false)
		expect(isWorksheetFactor({ ...factor, fallback: undefined })).toBe(false)
		expect(isWorksheetFactor({ ...factor, checks: [{}, { ...checked, state: 'yes' }] })).toBe(false)
		expect(isWorksheetFactor({ id: 'base', applied: true, fallback: false })).toBe(false)
	})

	it('refuses every hostile value without throwing', () => {
		for (const [index, input] of createHostileValues().entries()) {
			const observation = attempt(() => isWorksheetFactor(input))
			expect(observation.success).toBe(true)
			expect(observation.success ? observation.value : undefined, `hostile value ${index}`).toBe(
				false,
			)
		}
	})
})

describe('validators — isWorksheetGroup', () => {
	const group = { id: 'charges', applied: true, value: 100, factors: [] }

	it('admits unknown members and prototypes and keeps values as plain numbers', () => {
		const candidate = Object.assign(Object.create(null), group, {
			value: Number.POSITIVE_INFINITY,
			extra: true,
		})
		expect(isWorksheetGroup(candidate)).toBe(true)
	})

	it('accepts a real class instance with prototype accessors', () => {
		const candidate = new (class {
			get id(): string {
				return 'charges'
			}

			get name(): string {
				return 'Charges'
			}

			get description(): string {
				return 'Rated charges'
			}

			get applied(): boolean {
				return true
			}

			get value(): number {
				return 100
			}

			get factors(): readonly unknown[] {
				return []
			}
		})()
		expect(isWorksheetGroup(candidate)).toBe(true)
	})

	it('accepts absent and undefined optional members', () => {
		expect(isWorksheetGroup(group)).toBe(true)
		expect(
			isWorksheetGroup({ ...group, name: undefined, description: undefined, value: undefined }),
		).toBe(true)
		expect(isWorksheetGroup({ id: 'charges', applied: false, factors: [] })).toBe(true)
	})

	it('rejects every wrong typed member', () => {
		expect(isWorksheetGroup({ ...group, id: 1 })).toBe(false)
		expect(isWorksheetGroup({ ...group, name: 1 })).toBe(false)
		expect(isWorksheetGroup({ ...group, description: 1 })).toBe(false)
		expect(isWorksheetGroup({ ...group, applied: 'yes' })).toBe(false)
		expect(isWorksheetGroup({ ...group, value: '100' })).toBe(false)
		expect(isWorksheetGroup({ ...group, factors: [{}] })).toBe(false)
	})

	it('refuses every hostile value without throwing', () => {
		for (const [index, input] of createHostileValues().entries()) {
			const observation = attempt(() => isWorksheetGroup(input))
			expect(observation.success).toBe(true)
			expect(observation.success ? observation.value : undefined, `hostile value ${index}`).toBe(
				false,
			)
		}
	})
})

describe('validators — isStep', () => {
	const step = { stage: 'total', value: 100 }

	it('admits unknown members and prototypes and keeps values as plain numbers', () => {
		const candidate = Object.assign(Object.create(null), step, {
			value: Number.NEGATIVE_INFINITY,
			extra: true,
		})
		expect(isStep(candidate)).toBe(true)
	})

	it('accepts a real class instance with prototype accessors', () => {
		const candidate = new (class {
			get stage(): string {
				return 'total'
			}

			get id(): string {
				return 'quote'
			}

			get name(): string {
				return 'Quote'
			}

			get value(): number {
				return 100
			}
		})()
		expect(isStep(candidate)).toBe(true)
	})

	it('accepts absent and undefined optional members', () => {
		expect(isStep(step)).toBe(true)
		expect(isStep({ ...step, id: undefined, name: undefined })).toBe(true)
	})

	it('rejects every wrong typed member', () => {
		expect(isStep({ ...step, stage: 'subtotal' })).toBe(false)
		expect(isStep({ ...step, id: 1 })).toBe(false)
		expect(isStep({ ...step, name: 1 })).toBe(false)
		expect(isStep({ ...step, value: '100' })).toBe(false)
	})

	it('refuses every hostile value without throwing', () => {
		for (const [index, input] of createHostileValues().entries()) {
			const observation = attempt(() => isStep(input))
			expect(observation.success).toBe(true)
			expect(observation.success ? observation.value : undefined, `hostile value ${index}`).toBe(
				false,
			)
		}
	})
})

describe('validators — isWorksheet', () => {
	const worksheet = {
		id: 'quote',
		name: 'Quote',
		aggregation: 'sum',
		value: 110,
		groups: [],
		steps: [],
		trace: [],
		refusals: [],
		faults: [],
		repairs: [],
		defaulted: [],
		success: true,
	}

	it('admits unknown members and prototypes and keeps values as plain numbers', () => {
		const candidate = Object.assign(Object.create(null), worksheet, {
			value: Number.NaN,
			precision: Number.POSITIVE_INFINITY,
			extra: true,
		})
		expect(isWorksheet(candidate)).toBe(true)
	})

	it('accepts a real class instance with prototype accessors', () => {
		const candidate = new (class {
			get id(): string {
				return 'quote'
			}

			get name(): string {
				return 'Quote'
			}

			get aggregation(): string {
				return 'sum'
			}

			get precision(): number {
				return 2
			}

			get value(): number {
				return 110
			}

			get groups(): readonly unknown[] {
				return []
			}

			get steps(): readonly unknown[] {
				return []
			}

			get trace(): readonly string[] {
				return []
			}

			get refusals(): readonly unknown[] {
				return []
			}

			get faults(): readonly unknown[] {
				return []
			}

			get repairs(): readonly unknown[] {
				return []
			}

			get defaulted(): readonly unknown[] {
				return []
			}

			get success(): boolean {
				return true
			}
		})()
		expect(isWorksheet(candidate)).toBe(true)
	})

	it('accepts absent and undefined precision', () => {
		expect(isWorksheet(worksheet)).toBe(true)
		expect(isWorksheet({ ...worksheet, precision: undefined })).toBe(true)
	})

	it('rejects every wrong typed member', () => {
		expect(isWorksheet({ ...worksheet, id: 1 })).toBe(false)
		expect(isWorksheet({ ...worksheet, name: 1 })).toBe(false)
		expect(isWorksheet({ ...worksheet, aggregation: 'median' })).toBe(false)
		expect(isWorksheet({ ...worksheet, precision: '2' })).toBe(false)
		expect(isWorksheet({ ...worksheet, value: '110' })).toBe(false)
		expect(isWorksheet({ ...worksheet, groups: [{}] })).toBe(false)
		expect(isWorksheet({ ...worksheet, steps: [{}] })).toBe(false)
		expect(isWorksheet({ ...worksheet, trace: [1] })).toBe(false)
		expect(isWorksheet({ ...worksheet, refusals: [1] })).toBe(false)
		expect(isWorksheet({ ...worksheet, refusals: [{ cause: 'tired' }] })).toBe(false)
		expect(isWorksheet({ ...worksheet, success: 'yes' })).toBe(false)
	})

	it('refuses every hostile value without throwing', () => {
		for (const [index, input] of createHostileValues().entries()) {
			const observation = attempt(() => isWorksheet(input))
			expect(observation.success).toBe(true)
			expect(observation.success ? observation.value : undefined, `hostile value ${index}`).toBe(
				false,
			)
		}
	})
})

describe('validators — isLineResult', () => {
	const worksheet = {
		id: 'quote',
		name: 'Quote',
		aggregation: 'sum',
		value: 110,
		groups: [],
		steps: [],
		trace: [],
		refusals: [],
		faults: [],
		repairs: [],
		defaulted: [],
		success: true,
	}
	const line = { id: 'quote', name: 'Quote', worksheet }

	it('admits unknown members and prototypes and keeps amount as a plain number', () => {
		const candidate = Object.assign(Object.create(null), line, {
			amount: Number.NaN,
			extra: true,
		})
		expect(isLineResult(candidate)).toBe(true)
	})

	it('accepts a real class instance with prototype accessors', () => {
		const candidate = new (class {
			get id(): string {
				return 'quote'
			}

			get name(): string {
				return 'Quote'
			}

			get amount(): number {
				return 110
			}

			get worksheet(): unknown {
				return worksheet
			}
		})()
		expect(isLineResult(candidate)).toBe(true)
	})

	it('accepts absent and undefined amount', () => {
		expect(isLineResult(line)).toBe(true)
		expect(isLineResult({ ...line, amount: undefined })).toBe(true)
	})

	it('rejects every wrong typed member', () => {
		expect(isLineResult({ ...line, id: 1 })).toBe(false)
		expect(isLineResult({ ...line, name: 1 })).toBe(false)
		expect(isLineResult({ ...line, amount: '110' })).toBe(false)
		expect(isLineResult({ ...line, worksheet: {} })).toBe(false)
	})

	it('refuses every hostile value without throwing', () => {
		for (const [index, input] of createHostileValues().entries()) {
			const observation = attempt(() => isLineResult(input))
			expect(observation.success).toBe(true)
			expect(observation.success ? observation.value : undefined, `hostile value ${index}`).toBe(
				false,
			)
		}
	})
})

describe('validators — isRatingResult closure', () => {
	const result = {
		lines: [],
		success: true,
		refusals: [],
		faults: [],
		repairs: [],
		defaulted: [],
	}

	it('admits unknown members, a real class instance, and prototype accessors', () => {
		const candidate = new (class {
			get lines(): readonly unknown[] {
				return [
					new (class {
						get id(): string {
							return 'quote'
						}

						get name(): string {
							return 'Quote'
						}

						get amount(): number {
							return 110
						}

						get worksheet(): unknown {
							return {
								id: 'quote',
								name: 'Quote',
								aggregation: 'sum',
								value: 110,
								groups: [],
								steps: [],
								trace: [],
								refusals: [],
								faults: [],
								repairs: [],
								defaulted: [],
								success: true,
							}
						}
					})(),
				]
			}

			get total(): number {
				return Number.POSITIVE_INFINITY
			}

			get success(): boolean {
				return true
			}

			get refusals(): readonly unknown[] {
				return []
			}

			get faults(): readonly unknown[] {
				return []
			}

			get repairs(): readonly unknown[] {
				return []
			}

			get defaulted(): readonly string[] {
				return []
			}

			get extra(): string {
				return 'retained'
			}
		})()
		expect(isRatingResult(candidate)).toBe(true)
	})

	it('accepts absent and undefined total', () => {
		expect(isRatingResult(result)).toBe(true)
		expect(isRatingResult({ ...result, total: undefined })).toBe(true)
	})

	it('rejects every wrong typed member', () => {
		expect(isRatingResult({ ...result, lines: [{}] })).toBe(false)
		expect(isRatingResult({ ...result, total: '110' })).toBe(false)
		expect(isRatingResult({ ...result, success: 'yes' })).toBe(false)
		expect(isRatingResult({ ...result, refusals: ['no'] })).toBe(false)
	})

	it('refuses every hostile value without throwing', () => {
		for (const [index, input] of createHostileValues().entries()) {
			const observation = attempt(() => isRatingResult(input))
			expect(observation.success).toBe(true)
			expect(observation.success ? observation.value : undefined, `hostile value ${index}`).toBe(
				false,
			)
		}
	})

	it('requires LineResult members and boolean success, rejecting a RatingDefinition control', () => {
		const definition = buildRatingDefinition('rating', 'Rating', [createLine('line', 10)])
		expect(isRatingResult(definition)).toBe(false)
	})

	it('accepts the real engine result and narrows a populated worksheet path', () => {
		const rater = createRater()
		try {
			const rated: unknown = rater.rate(
				[buildLineDefinition('quote', 'Quote', createQuoteRate())],
				{
					seats: 10,
				},
			)
			expect(isRatingResult(rated)).toBe(true)
			if (!isRatingResult(rated)) throw new Error('real result did not narrow')
			expect(rated.lines[0]?.worksheet.groups.length).toBeGreaterThan(0)
		} finally {
			rater.destroy()
		}
	})
})
