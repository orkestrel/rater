# Settlement

How `settleResult` classifies an engine answer across answer shape, claimed success, named causes, part completeness, and value finiteness.

## Reading

- Each row concludes `settledSuccess` and `refusalKind` for one `settleResult` invocation.
- `answerShape` is `valid` when `isQuantitativeResult` admits the answer and `copyResult` succeeds without throwing, and `invalid` otherwise.
- `claimedSuccess` is `yes` when `answer.success` is `true`, and `no` when `false`.
- `namedCause` is `yes` when the answer already carries at least one refusal or fault, and `no` when both are empty.
- `partsComplete` is `complete` when no enabled group or factor is omitted and no group or factor id repeats, and `missing` otherwise.
- `valueFinite` is `finite` when `answer.value` is a finite number, and `nonFinite` otherwise.
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column         | part      | from                                                                            |
| -------------- | --------- | ------------------------------------------------------------------------------- |
| answerShape    | condition | `isQuantitativeResult` and `copyResult` validity (`valid`, `invalid`)           |
| claimedSuccess | condition | Engine answer `success` (`yes`, `no`)                                           |
| namedCause     | condition | Presence of `refusals` or `faults` on the answer (`yes`, `no`)                  |
| partsComplete  | condition | `findUnansweredParts` and `findRepeatedParts` emptiness (`complete`, `missing`) |
| valueFinite    | condition | `isFiniteNumber(answer.value)` (`finite`, `nonFinite`)                          |
| settledSuccess | outcome   | `QuantitativeResult.success` returned by `settleResult` (`yes`, `no`)           |
| refusalKind    | outcome   | Refusal classification (`absent`, `named`, `silent`, `malformed`)               |

## Rules

| id           | answerShape | claimedSuccess | namedCause | partsComplete | valueFinite | settledSuccess | refusalKind | why                                                                                | state | today |
| ------------ | ----------- | -------------- | ---------- | ------------- | ----------- | -------------- | ----------- | ---------------------------------------------------------------------------------- | ----- | ----- |
| settlement-1 | invalid     |                |            |               |             | no             | malformed   | An answer that is not a readable quantitative result settles as malformed.         | holds |       |
| settlement-2 | valid       | no             | yes        |               |             | no             | named       | A failed answer carrying at least one refusal or fault keeps its named cause.      | holds |       |
| settlement-3 | valid       | no             | no         |               |             | no             | silent      | A failed answer naming no refusal and no fault settles with a silent refusal.      | holds |       |
| settlement-4 | valid       | yes            | yes        |               |             | no             | malformed   | An answer claiming success beside a refusal or fault settles as malformed.         | holds |       |
| settlement-5 | valid       | yes            | no         | missing       |             | no             | malformed   | An answer claiming success while omitting or repeating parts settles as malformed. | holds |       |
| settlement-6 | valid       | yes            | no         | complete      | nonFinite   | no             | malformed   | An answer claiming success with a non-finite value settles as malformed.           | holds |       |
| settlement-7 | valid       | yes            | no         | complete      | finite      | yes            | absent      | A consistent, complete, finite quantitative answer settles as successful.          | holds |       |
