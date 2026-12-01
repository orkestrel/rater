import { buildLineDefinition, createRater, isRaterError } from '@src/core'
import { describe, expect, it } from 'vitest'
import { captureError, createRecorder } from '@orkestrel/test'
import { createEngine, createLine, createQuoteRate, createSubject } from '../../setup.js'

describe('factories — createRater', () => {
	it('creates a self-owned rater usable immediately', () => {
		const rater = createRater()
		const result = rater.rate([], createSubject())
		expect(result.success).toBe(true)
		rater.destroy()
	})

	it('creates a rater over an injected engine that survives its destroy', () => {
		const engine = createEngine()
		const rater = createRater({ engine })
		const result = rater.rate([createLine('a', 10)], createSubject())
		expect(result.total).toBe(10)
		rater.destroy()
		const stillWorks = engine.reason(createSubject(), createLine('a', 10).rate)
		expect(stillWorks.success).toBe(true)
		engine.destroy()
	})

	it('threads an injected engine, a total override, and an on.rate hook together', () => {
		const engine = createEngine()
		const recorder = createRecorder<[subject: ReturnType<typeof createSubject>, result: unknown]>()
		const rater = createRater({
			engine,
			total: () => 999,
			on: { rate: recorder.handler },
		})
		const line = buildLineDefinition('quote', 'Quote', createQuoteRate())
		const result = rater.rate([line], createSubject())

		expect(result.total).toBe(999)
		const rated = result.lines[0]
		if (rated === undefined) throw new Error('Expected one rated line')
		const group = rated.worksheet.groups[0]
		if (group === undefined) throw new Error('Expected one worksheet group')
		const check = group.factors
			.flatMap((factor) => factor.checks)
			.find((entry) => entry.check.field === 'seats')
		expect(check?.actual).toBe(10)
		expect(recorder.count).toBe(1)
		const call = recorder.calls[0]
		if (call === undefined) throw new Error('Expected one recorded call')
		expect(call[1]).toBe(result)

		rater.destroy()
		const stillWorks = engine.reason(createSubject(), createLine('a', 10).rate)
		expect(stillWorks.success).toBe(true)
		engine.destroy()
	})
})

describe('factories — createRater destroy semantics', () => {
	it('tears down an owned engine on destroy and throws DESTROYED on later rate calls', () => {
		const rater = createRater()
		rater.destroy()
		const error = captureError(() => rater.rate([], createSubject()))
		if (!isRaterError(error)) throw new Error('expected a RaterError')
		expect(error.code).toBe('DESTROYED')
	})

	it('leaves an injected engine intact on destroy so it keeps working directly', () => {
		const engine = createEngine()
		const rater = createRater({ engine })
		rater.destroy()
		const stillWorks = engine.reason(createSubject(), createLine('a', 10).rate)
		expect(stillWorks.success).toBe(true)
		engine.destroy()
	})
})
