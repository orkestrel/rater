import type { ContractShape } from '@orkestrel/contract'
import {
	arrayShape,
	auditFaultShape,
	booleanShape,
	jsonShape,
	literalShape,
	nullableShape,
	numberShape,
	objectShape,
	optionalShape,
	shapeShape,
	stringShape,
} from '@orkestrel/contract'
import {
	AGGREGATIONS,
	checkResultShape,
	fieldPathShape,
	quantitativeDefinitionShape,
	reasonRefusalShape,
} from '@orkestrel/reason'
import { WORKSHEET_STAGES } from './constants.js'

// A rating definition and result as shapes, so they reach an LLM, a tool, and MCP as JSON Schema. A
// result is shaped in its JSON projection, where a non-finite number is `null`.

/** Describes a `LineDefinition` with non-empty `id` and `name`. */
export const lineDefinitionShape: ContractShape = objectShape({
	id: stringShape({ min: 1 }),
	name: stringShape({ min: 1 }),
	description: optionalShape(stringShape()),
	rate: quantitativeDefinitionShape,
	metadata: optionalShape(jsonShape()),
})

/**
 * Describes a `RatingDefinition` with non-empty `id`, `name`, and `lines`.
 */
export const ratingDefinitionShape: ContractShape = objectShape({
	id: stringShape({ min: 1 }),
	name: stringShape({ min: 1 }),
	description: optionalShape(stringShape()),
	lines: arrayShape(lineDefinitionShape, { min: 1 }),
	metadata: optionalShape(jsonShape()),
	shape: optionalShape(shapeShape()),
})

/** Describes a `WorksheetFactor` in its JSON projection. */
export const worksheetFactorShape: ContractShape = objectShape({
	id: stringShape(),
	name: optionalShape(stringShape()),
	description: optionalShape(stringShape()),
	applied: booleanShape(),
	value: optionalShape(nullableShape(numberShape())),
	raw: optionalShape(nullableShape(numberShape())),
	actual: optionalShape(jsonShape()),
	fallback: booleanShape(),
	checks: arrayShape(checkResultShape),
})

/** Describes a `WorksheetGroup` in its JSON projection. */
export const worksheetGroupShape: ContractShape = objectShape({
	id: stringShape(),
	name: optionalShape(stringShape()),
	description: optionalShape(stringShape()),
	applied: booleanShape(),
	value: optionalShape(nullableShape(numberShape())),
	factors: arrayShape(worksheetFactorShape),
})

/** Describes a `Step` in its JSON projection. */
export const worksheetStepShape: ContractShape = objectShape({
	stage: literalShape(WORKSHEET_STAGES),
	id: optionalShape(stringShape()),
	name: optionalShape(stringShape()),
	value: nullableShape(numberShape()),
})

/** Describes a `Worksheet` in its JSON projection. */
export const worksheetShape: ContractShape = objectShape({
	id: stringShape(),
	name: stringShape(),
	aggregation: literalShape(AGGREGATIONS),
	precision: optionalShape(numberShape()),
	value: nullableShape(numberShape()),
	groups: arrayShape(worksheetGroupShape),
	steps: arrayShape(worksheetStepShape),
	trace: arrayShape(stringShape()),
	refusals: arrayShape(reasonRefusalShape),
	success: booleanShape(),
	faults: arrayShape(auditFaultShape()),
	repairs: arrayShape(auditFaultShape()),
	defaulted: arrayShape(fieldPathShape),
})

/** Describes a `LineResult` in its JSON projection. */
export const lineResultShape: ContractShape = objectShape({
	id: stringShape(),
	name: stringShape(),
	amount: optionalShape(nullableShape(numberShape())),
	worksheet: worksheetShape,
})

/** Describes a `RatingResult` in its JSON projection. */
export const ratingResultShape: ContractShape = objectShape({
	lines: arrayShape(lineResultShape),
	total: optionalShape(nullableShape(numberShape())),
	success: booleanShape(),
	refusals: arrayShape(reasonRefusalShape),
	faults: arrayShape(auditFaultShape()),
	repairs: arrayShape(auditFaultShape()),
	defaulted: arrayShape(fieldPathShape),
})
