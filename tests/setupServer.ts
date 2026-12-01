import type { DistributionStage } from './setupDistribution.js'
import { resolveRoot } from '@orkestrel/test'
import { cpSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
	readDistributionOutput,
	runDistributionNode,
	writeDistributionFile,
} from './setupDistribution.js'

/** Resolves the repository root from this setup module. */
export const WORKSPACE_ROOT = fileURLToPath(resolveRoot(import.meta))

/** Locates the directory holding tracked Markdown decision and transition matrices. */
export const MATRICES_DIRECTORY = join(WORKSPACE_ROOT, 'tests', 'fixtures', 'matrices')

/**
 * Verifies that `RaterError` and `isRaterError` recognize branded errors across ESM, CJS,
 * and a duplicated installed package copy while rejecting lookalikes, proxies, and bare objects.
 */
export function checkBrandedErrorsAcrossCopies(
	stage: Pick<DistributionStage, 'installed' | 'consumer'>,
): { readonly status: number | null; readonly output: string } {
	const copy = join(stage.consumer, 'node_modules', '@orkestrel', 'rater-copy')
	cpSync(stage.installed, copy, { recursive: true })
	const driver = join(stage.consumer, 'errors.mjs')
	writeDistributionFile(
		driver,
		`import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const require = createRequire(import.meta.url)
const copies = [await import('@orkestrel/rater'), require('@orkestrel/rater'), await import(pathToFileURL(process.argv[2]).href)]
assert.equal(new Set(copies.map((entry) => entry.RaterError)).size, copies.length)
for (const producer of copies) {
	const error = new producer.RaterError('MISMATCH', 'failure', { pass: 'gate' })
	class Derived extends producer.RaterError {
		constructor() { super('MISMATCH', 'subclass'); this.name = 'Derived' }
	}
	const key = Symbol.for('@orkestrel/rater.RaterError')
	const descriptor = Object.getOwnPropertyDescriptor(error, key)
	assert.equal(descriptor?.value, error)
	assert.equal(descriptor?.enumerable, false)
	assert.equal(descriptor?.writable, false)
	for (const consumer of copies) {
		assert.equal(consumer.isRaterError(error), true)
		assert.equal(consumer.isRaterError(new Derived()), true)
		assert.equal(consumer.isRaterError(Object.assign(new Error('look-alike'), { code: 'MISMATCH' })), false)
		assert.equal(consumer.isRaterError(new Proxy(error, {})), false)
		assert.equal(consumer.isRaterError({ [key]: error }), false)
	}
}
`,
	)
	const result = runDistributionNode(
		[driver, join(copy, 'dist', 'src', 'core', 'index.js')],
		stage.consumer,
	)
	return { status: result.status, output: readDistributionOutput(result) }
}
