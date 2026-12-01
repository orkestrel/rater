import { createScratch } from '@orkestrel/test/server'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	checkBrandedErrorsAcrossCopies,
	MATRICES_DIRECTORY,
	WORKSPACE_ROOT,
} from './setupServer.js'

describe('server setup helpers', () => {
	it('resolves the workspace root and tracked matrices directory', () => {
		expect(existsSync(join(WORKSPACE_ROOT, 'package.json'))).toBe(true)
		expect(existsSync(MATRICES_DIRECTORY)).toBe(true)
	})

	it('passes branded error checks across ESM, CJS, and duplicated installed copies', () => {
		const moduleSource = `const BRAND = Symbol.for('@orkestrel/rater.RaterError')
export class RaterError extends Error {
	constructor(code, message, context) {
		super(message)
		this.code = code
		if (context !== undefined) this.context = context
		Object.defineProperty(this, BRAND, { value: this })
	}
}
export function isRaterError(value) {
	if (!(value instanceof Error) || Object.getPrototypeOf(value) === Error.prototype) return false
	const desc = Object.getOwnPropertyDescriptor(value, BRAND)
	return desc !== undefined && desc.value === value && !desc.enumerable && !desc.writable
}
`
		const cjsSource = `const BRAND = Symbol.for('@orkestrel/rater.RaterError')
class RaterError extends Error {
	constructor(code, message, context) {
		super(message)
		this.code = code
		if (context !== undefined) this.context = context
		Object.defineProperty(this, BRAND, { value: this })
	}
}
function isRaterError(value) {
	if (!(value instanceof Error) || Object.getPrototypeOf(value) === Error.prototype) return false
	const desc = Object.getOwnPropertyDescriptor(value, BRAND)
	return desc !== undefined && desc.value === value && !desc.enumerable && !desc.writable
}
module.exports = { RaterError, isRaterError }
`
		const scratch = createScratch({
			prefix: 'rater-setup-server-',
			files: {
				'consumer/package.json': JSON.stringify({
					name: 'consumer',
					private: true,
					type: 'module',
				}),
				'consumer/node_modules/@orkestrel/rater/package.json': JSON.stringify({
					name: '@orkestrel/rater',
					version: '0.0.0',
					type: 'module',
					exports: {
						'.': {
							import: './dist/src/core/index.js',
							require: './dist/src/core/index.cjs',
						},
					},
				}),
				'consumer/node_modules/@orkestrel/rater/dist/src/core/index.js': moduleSource,
				'consumer/node_modules/@orkestrel/rater/dist/src/core/index.cjs': cjsSource,
			},
		})
		try {
			const consumer = join(scratch.path, 'consumer')
			const installed = join(consumer, 'node_modules', '@orkestrel', 'rater')
			const passed = checkBrandedErrorsAcrossCopies({ installed, consumer })
			expect(passed.output).toBe('')
			expect(passed.status).toBe(0)

			// Planted negative control: unbranded error fails cross-copy recognition.
			scratch.write(
				'consumer/node_modules/@orkestrel/rater/dist/src/core/index.cjs',
				cjsSource.replace('return desc !== undefined', 'return false && desc !== undefined'),
			)
			const failed = checkBrandedErrorsAcrossCopies({ installed, consumer })
			expect(failed.status).not.toBe(0)
		} finally {
			scratch.destroy()
		}
	})
})
