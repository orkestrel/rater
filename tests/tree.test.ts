import {
	appendMatrixConflict,
	buildMatrixSubjects,
	dropMatrixRow,
	executeScenarios,
	filterMatrixDistinct,
	filterMatrixRows,
	replaceMatrixOutcome,
	replaceMatrixRow,
	replaceMatrixWhy,
	scanMatrix,
	scanMatrixCases,
	scanMatrixIdle,
	scanMatrixSilent,
	scanMatrixSpoken,
	scanMatrixTransitions,
	scanMatrixUnlisted,
} from '@orkestrel/test'
import { listMatrices, readMatrices, readMatrix } from '@orkestrel/test/server'
import { describe, expect, it } from 'vitest'
import {
	buildRaterLifecycleCases,
	buildRaterLifecycleScenarios,
	buildRatingMatrixCases,
	buildSettlementMatrixCases,
	createRaterLifecycleContext,
	RATER_LIFECYCLE_EVENTS,
	RATER_LIFECYCLE_STATES,
	RATING_DOOR_VALUES,
	RATING_LINE_IDS,
	RATING_LINE_SUCCESSES,
	RATING_TOTAL_FINITES,
	SETTLEMENT_ANSWER_SHAPES,
	SETTLEMENT_CLAIMED_SUCCESSES,
	SETTLEMENT_NAMED_CAUSES,
	SETTLEMENT_PARTS_COMPLETES,
	SETTLEMENT_VALUE_FINITES,
} from './setup.js'
import { MATRICES_DIRECTORY } from './setupServer.js'

describe('decision and transition matrices', () => {
	const matrices = readMatrices(MATRICES_DIRECTORY)
	const rating = readMatrix(MATRICES_DIRECTORY, 'rating')
	const settlement = readMatrix(MATRICES_DIRECTORY, 'settlement')
	const lifecycle = readMatrix(MATRICES_DIRECTORY, 'lifecycle')

	it('discovers exactly the declared rating, settlement, and lifecycle scopes', () => {
		expect(listMatrices(MATRICES_DIRECTORY)).toEqual(['lifecycle', 'rating', 'settlement'])
		expect(matrices.map((matrix) => matrix.scope)).toEqual(['lifecycle', 'rating', 'settlement'])
	})

	it('keeps all three matrices structurally sound and conflict-free', () => {
		expect(scanMatrix(rating)).toEqual([])
		expect(scanMatrix(settlement)).toEqual([])
		expect(scanMatrix(lifecycle)).toEqual([])
	})

	it('verifies complete rating coverage across live Rater runs', () => {
		const cases = filterMatrixDistinct(buildRatingMatrixCases())
		const subjects = cases.map((entry) => entry.subject)

		expect(scanMatrixUnlisted(rating, 'door', RATING_DOOR_VALUES)).toEqual([])
		expect(scanMatrixUnlisted(rating, 'lineSuccess', RATING_LINE_SUCCESSES)).toEqual([])
		expect(scanMatrixUnlisted(rating, 'lineIds', RATING_LINE_IDS)).toEqual([])
		expect(scanMatrixUnlisted(rating, 'totalFinite', RATING_TOTAL_FINITES)).toEqual([])
		expect(scanMatrixCases(rating, cases, 'today')).toEqual([])
		expect(scanMatrixSilent(rating, subjects, 'success', 'today')).toEqual([])
		expect(scanMatrixSilent(rating, subjects, 'hasTotal', 'today')).toEqual([])
		expect(scanMatrixSilent(rating, subjects, 'ratedLines', 'today')).toEqual([])
		expect(scanMatrixIdle(rating, subjects, 'today')).toEqual([])
		expect(
			scanMatrixSpoken(rating, [
				[/\bdoor\b/iu, ['door']],
				[/\brepeated\b/iu, ['lineIds']],
			]),
		).toEqual([])
	})

	it('verifies complete settlement coverage across settleResult cases', () => {
		const cases = filterMatrixDistinct(buildSettlementMatrixCases())
		const subjects = cases.map((entry) => entry.subject)

		expect(scanMatrixUnlisted(settlement, 'answerShape', SETTLEMENT_ANSWER_SHAPES)).toEqual([])
		expect(scanMatrixUnlisted(settlement, 'claimedSuccess', SETTLEMENT_CLAIMED_SUCCESSES)).toEqual(
			[],
		)
		expect(scanMatrixUnlisted(settlement, 'namedCause', SETTLEMENT_NAMED_CAUSES)).toEqual([])
		expect(scanMatrixUnlisted(settlement, 'partsComplete', SETTLEMENT_PARTS_COMPLETES)).toEqual([])
		expect(scanMatrixUnlisted(settlement, 'valueFinite', SETTLEMENT_VALUE_FINITES)).toEqual([])
		expect(scanMatrixCases(settlement, cases, 'today')).toEqual([])
		expect(scanMatrixSilent(settlement, subjects, 'settledSuccess', 'today')).toEqual([])
		expect(scanMatrixSilent(settlement, subjects, 'refusalKind', 'today')).toEqual([])
		expect(scanMatrixIdle(settlement, subjects, 'today')).toEqual([])
		expect(scanMatrixSpoken(settlement, [[/\bnon-finite\b/iu, ['valueFinite']]])).toEqual([])
	})

	it('verifies the Rater lifecycle transition model and drives every StateScenario', async () => {
		const cases = filterMatrixDistinct(buildRaterLifecycleCases())
		const subjects = buildMatrixSubjects({
			from: RATER_LIFECYCLE_STATES,
			event: RATER_LIFECYCLE_EVENTS,
		})

		expect(
			scanMatrixTransitions(lifecycle, {
				states: RATER_LIFECYCLE_STATES,
				events: RATER_LIFECYCLE_EVENTS,
				initial: ['active'],
				terminal: ['destroyed'],
			}),
		).toEqual([])
		expect(scanMatrixUnlisted(lifecycle, 'from', RATER_LIFECYCLE_STATES)).toEqual([])
		expect(scanMatrixUnlisted(lifecycle, 'event', RATER_LIFECYCLE_EVENTS)).toEqual([])
		expect(scanMatrixCases(lifecycle, cases, 'today')).toEqual([])
		expect(scanMatrixSilent(lifecycle, subjects, 'to', 'today')).toEqual([])
		expect(scanMatrixSilent(lifecycle, subjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixIdle(lifecycle, subjects, 'today')).toEqual([])
		expect(scanMatrixSpoken(lifecycle, [[/\bdestroy(?:ed|ing)?\b/iu, ['from', 'event']]])).toEqual(
			[],
		)

		await executeScenarios(buildRaterLifecycleScenarios(), createRaterLifecycleContext)
	})

	it('catches planted matrix faults across structure, completeness, transitions, and cases', () => {
		const ratingCases = filterMatrixDistinct(buildRatingMatrixCases())
		const droppedRating = dropMatrixRow(rating, 'rating-3')
		expect(scanMatrixCases(droppedRating, ratingCases, 'today').length).toBeGreaterThan(0)
		expect(
			scanMatrixSilent(
				droppedRating,
				ratingCases.map((c) => c.subject),
				'success',
				'today',
			).length,
		).toBeGreaterThan(0)

		const conflicted = appendMatrixConflict(rating, 'rating-3', 'hasTotal', 'no')
		expect(scanMatrix(conflicted).some((finding) => finding.rule === 'conflict')).toBe(true)

		const flipped = replaceMatrixOutcome(settlement, 'settlement-6', 'settledSuccess', 'yes')
		expect(scanMatrixCases(flipped, buildSettlementMatrixCases(), 'today').length).toBeGreaterThan(
			0,
		)

		const filtered = filterMatrixRows(lifecycle, (row) => row.id !== 'lifecycle-3')
		expect(
			scanMatrixTransitions(filtered, {
				states: RATER_LIFECYCLE_STATES,
				events: RATER_LIFECYCLE_EVENTS,
				initial: ['active'],
				terminal: ['destroyed'],
			}).length,
		).toBeGreaterThan(0)

		const reopened = replaceMatrixOutcome(lifecycle, 'lifecycle-3', 'to', 'active')
		expect(
			scanMatrixTransitions(reopened, {
				states: RATER_LIFECYCLE_STATES,
				events: RATER_LIFECYCLE_EVENTS,
				initial: ['active'],
				terminal: ['destroyed'],
			}).length,
		).toBeGreaterThan(0)

		const ungrounded = replaceMatrixWhy(
			replaceMatrixRow(lifecycle, 'lifecycle-2', (row) => ({
				...row,
				checks: row.checks.filter((check) => check.field !== 'event'),
			})),
			'lifecycle-2',
			'Destroys the entity.',
		)
		expect(scanMatrixSpoken(ungrounded, [[/\bdestroy/iu, ['event']]]).length).toBeGreaterThan(0)
	})
})
