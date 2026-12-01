# Rating

What success verdict, total availability, and rated-line presence `Rater.rate` produces across door admission, line outcomes, line-id uniqueness, and total finiteness.

## Reading

- Each row concludes `success`, `hasTotal`, and `ratedLines` from one `Rater.rate` call.
- `door` is `admitted` when `SubjectDoor.admit` admits the subject (or no shape is declared), and `refused` when the door rejects the subject before any line runs.
- `lineSuccess` is `settled` when every line's worksheet succeeds, `refused` when any line's worksheet fails, and `absent` when no lines are passed.
- `lineIds` is `unique` when all line ids are distinct, `repeated` when any line id repeats, and `absent` when no lines are passed.
- `totalFinite` is `finite` when the total handler returns a finite number, `overflow` when it returns a non-finite number, and `absent` when total is skipped or returns `undefined`.
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column      | part      | from                                                                 |
| ----------- | --------- | -------------------------------------------------------------------- |
| door        | condition | `SubjectDoor.admit` admission (`admitted`, `refused`)                |
| lineSuccess | condition | Line worksheet success across lines (`settled`, `refused`, `absent`) |
| lineIds     | condition | Line id uniqueness (`unique`, `repeated`, `absent`)                  |
| totalFinite | condition | Total handler result finiteness (`finite`, `overflow`, `absent`)     |
| success     | outcome   | `RatingResult.success` (`yes`, `no`)                                 |
| hasTotal    | outcome   | Whether `RatingResult.total` is defined (`yes`, `no`)                |
| ratedLines  | outcome   | Whether `RatingResult.lines` is populated (`present`, `absent`)      |

## Rules

| id       | door     | lineSuccess | lineIds            | totalFinite | success | hasTotal | ratedLines | why                                                                                    | state | today |
| -------- | -------- | ----------- | ------------------ | ----------- | ------- | -------- | ---------- | -------------------------------------------------------------------------------------- | ----- | ----- |
| rating-1 | refused  |             |                    |             | no      | no       | absent     | A door refusal returns failure with no lines and no total.                             | holds |       |
| rating-2 | admitted | absent      | absent             | absent      | yes     | no       | absent     | An empty line list succeeds with no lines and an undefined total.                      | holds |       |
| rating-3 | admitted | settled     | unique             | finite      | yes     | yes      | present    | Unique settled lines with a finite total succeed and surface the total.                | holds |       |
| rating-4 | admitted | settled     | unique             | absent      | yes     | no       | present    | Unique settled lines succeed with an omitted total when the handler returns undefined. | holds |       |
| rating-5 | admitted | settled     | unique             | overflow    | no      | no       | present    | A non-finite total fails with a value refusal while keeping the rated lines.           | holds |       |
| rating-6 | admitted | settled     | repeated           | absent      | no      | no       | present    | A repeated line id skips totaling and fails while keeping every rated line.            | holds |       |
| rating-7 | admitted | refused     | unique \| repeated | absent      | no      | no       | present    | Any failed line skips totaling and fails while keeping every rated line.               | holds |       |
