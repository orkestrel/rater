import {
	buildLineDefinition,
	buildRatingDefinition,
	createRater,
	parseRatingDefinition,
	parseRatingResult,
	projectRatingResult,
} from '@src/core'
import {
	createFactorGroup,
	createQuantitativeDefinition,
	createStaticFactor,
} from '@orkestrel/reason'
import { describe, expect, it } from 'vitest'

describe('parsers', () => {
	const base = buildLineDefinition(
		'base',
		'Base Amount',
		createQuantitativeDefinition('base', 'Base', [
			createFactorGroup('amount', 'sum', [createStaticFactor('flat', 100)]),
		]),
	)

	it('round-trips a valid RatingDefinition JSON payload and refuses invalid JSON or off-contract records', () => {
		const definition = buildRatingDefinition('r1', 'Standard', [base], {
			description: 'Base rating',
		})
		expect(parseRatingDefinition(JSON.stringify(definition))).toEqual(definition)
		expect(parseRatingDefinition('not json')).toBeUndefined()
		expect(parseRatingDefinition(JSON.stringify({ ...definition, extra: true }))).toBeUndefined()
		expect(
			parseRatingDefinition(JSON.stringify({ id: '', name: 'x', lines: [base] })),
		).toBeUndefined()
	})

	it('round-trips a real RatingResult JSON payload and fails safe on invalid input', () => {
		const rater = createRater()
		const evaluated = rater.rate([base], { id: 'subject-1' })
		const projected = projectRatingResult(evaluated)
		expect(parseRatingResult(JSON.stringify(evaluated))).toEqual(evaluated)
		expect(parseRatingResult(JSON.stringify(projected))).toEqual(projected)
		expect(parseRatingResult('not json')).toBeUndefined()
		expect(parseRatingResult('{}')).toBeUndefined()
		rater.destroy()
	})
})
