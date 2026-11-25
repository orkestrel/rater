import { REASON_REFUSAL_CAUSES } from '@orkestrel/reason'
import * as core from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	EVALUATOR_FAILURE,
	RATER_CAUSES,
	listCauses,
	listUnowned,
	runRaterFixtures,
	selectRun,
} from '../../setup.js'

describe('rater — every string of a result is owned', () => {
	const runs = runRaterFixtures()

	it.each(runs)(
		'$name: holds no string outside the definition, the subject, and the vocabularies',
		(run) => {
			expect(listUnowned(run)).toEqual([])
		},
	)

	it.each(runs)('$name: fails exactly when a refusal or a fault says why', (run) => {
		const { result } = run
		expect(result.success).toBe(result.refusals.length === 0 && result.faults.length === 0)
		for (const { worksheet } of result.lines) {
			expect(worksheet.success).toBe(
				worksheet.refusals.length === 0 && worksheet.faults.length === 0,
			)
		}
	})

	it('names every cause, and each fixture reaches the causes the table says', () => {
		const reached = new Set(runs.flatMap((run) => listCauses(run.result)))
		for (const cause of REASON_REFUSAL_CAUSES) {
			expect(RATER_CAUSES[cause].emitter).not.toBe('')
			expect(reached.has(cause)).toBe(RATER_CAUSES[cause].reached)
		}
		expect(new Set(Object.keys(RATER_CAUSES))).toEqual(new Set(REASON_REFUSAL_CAUSES))
	})

	it('carries the message the evaluator threw as the thrown refusal', () => {
		const { result } = selectRun(runs, 'thrown')
		const messages = result.lines.flatMap((line) =>
			line.worksheet.refusals.map((refusal) => refusal.message),
		)
		expect(messages).toEqual([EVALUATOR_FAILURE])
		expect(result.refusals.map((refusal) => [refusal.cause, refusal.path])).toEqual([
			['thrown', ['checked']],
		])
	})

	it('opens each line refusal path with its line, and gives the total no path', () => {
		const { result } = selectRun(runs, 'required')
		expect(result.refusals.map((refusal) => refusal.path)).toEqual([['gated']])
		expect(result.lines[0]?.worksheet.refusals.map((refusal) => refusal.path)).toEqual([undefined])
		const total = selectRun(runs, 'total').result
		expect(total.refusals).toEqual([{ cause: 'value', actual: Number.POSITIVE_INFINITY }])
	})

	it('fails closed on an engine that answers wrongly, contradicts itself, or says nothing', () => {
		expect(listCauses(selectRun(runs, 'malformed').result)).toEqual(['malformed', 'malformed'])
		expect(listCauses(selectRun(runs, 'contradiction').result)).toEqual([
			'required',
			'malformed',
			'required',
			'malformed',
		])
		expect(listCauses(selectRun(runs, 'silent').result)).toEqual(['silent', 'silent'])
	})

	it('fails closed on an engine whose answer changes between reads', () => {
		const { result } = selectRun(runs, 'lying')
		const [line] = result.lines
		expect(line?.worksheet.success).toBe(result.success)
		expect(result.total !== undefined).toBe(result.success)
		expect(line?.amount !== undefined).toBe(result.success)
	})

	it('names each group an engine omits, and each line id an earlier line holds', () => {
		expect(selectRun(runs, 'omitting').result.refusals).toEqual([
			{ cause: 'malformed', path: ['answered'], group: 'group' },
		])
		const repeated = selectRun(runs, 'repeated').result
		expect(repeated.refusals).toEqual([{ cause: 'definition', path: ['twin'], index: 1 }])
		expect(repeated.lines.map((line) => line.id)).toEqual(['twin', 'twin'])
		expect(repeated.success).toBe(false)
		expect(repeated.total).toBeUndefined()
	})

	it('exports no name that opens with render or interpolate', () => {
		const named = Object.keys(core).filter((name) => /^(render|interpolate)/.test(name))
		expect(named).toEqual([])
	})
})
