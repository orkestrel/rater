import type { RatingDefinition, RatingResult } from './types.js'
import { parseJSONAs } from '@orkestrel/contract'
import { isRatingDefinition, isRatingResult } from './validators.js'

/**
 * Parses a JSON string into a {@link RatingDefinition}, failing safe to `undefined`.
 *
 * @param json - The JSON text to parse
 * @returns A {@link RatingDefinition}, or `undefined` when malformed
 *
 * @example
 * ```ts
 * import { buildLineDefinition, buildRatingDefinition, parseRatingDefinition } from '@orkestrel/rater'
 * import { createQuantitativeDefinition } from '@orkestrel/reason'
 *
 * const line = buildLineDefinition('base', 'Base', createQuantitativeDefinition('base', 'Base', []))
 * const text = JSON.stringify(buildRatingDefinition('r1', 'Rating', [line]))
 * parseRatingDefinition(text) // the rating definition, restored
 * parseRatingDefinition('{}') // undefined
 * ```
 */
export function parseRatingDefinition(json: string): RatingDefinition | undefined {
	return parseJSONAs(json, isRatingDefinition)
}

/**
 * Parses a JSON string into a {@link RatingResult}, failing safe to `undefined`.
 *
 * @param json - The JSON text to parse
 * @returns A {@link RatingResult}, or `undefined` when malformed
 *
 * @example
 * ```ts
 * import { createRater, parseRatingResult } from '@orkestrel/rater'
 *
 * const rater = createRater()
 * const text = JSON.stringify(rater.rate([], {}))
 * parseRatingResult(text) // the rating result, restored
 * parseRatingResult('{}') // undefined
 * rater.destroy()
 * ```
 */
export function parseRatingResult(json: string): RatingResult | undefined {
	return parseJSONAs(json, isRatingResult)
}
