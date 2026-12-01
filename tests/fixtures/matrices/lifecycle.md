# Lifecycle

How a `Rater` instance transitions across `active` and `destroyed` states when `rate` and `destroy` are invoked.

## Reading

- Each row matches one `(from, event)` pair and concludes `to` and `outcome`.
- `active` is the initial state after `createRater()` or `new Rater()`.
- `destroyed` is the terminal absorbing state entered after `destroy()`.
- `state` is `holds` when the current implementation satisfies the transition.

## Axes

| column  | part      | from                                                      |
| ------- | --------- | --------------------------------------------------------- |
| from    | condition | Prior `Rater` lifecycle state (`active`, `destroyed`)     |
| event   | condition | Invoked `RaterInterface` method (`rate`, `destroy`)       |
| to      | outcome   | Resulting `Rater` lifecycle state (`active`, `destroyed`) |
| outcome | outcome   | Call result (`result`, `destroyed`, `refused`)            |

## Transitions

| id          | from      | event   | to        | outcome   | why                                                                             | state | today |
| ----------- | --------- | ------- | --------- | --------- | ------------------------------------------------------------------------------- | ----- | ----- |
| lifecycle-1 | active    | rate    | active    | result    | Rating while active returns a RatingResult and stays active.                    | holds |       |
| lifecycle-2 | active    | destroy | destroyed | destroyed | Destroying an active rater tears down an owned engine and enters destroyed.     | holds |       |
| lifecycle-3 | destroyed | rate    | destroyed | refused   | Rating after destroy throws RaterError with code DESTROYED and stays destroyed. | holds |       |
| lifecycle-4 | destroyed | destroy | destroyed | destroyed | Destroying again after destroy is idempotent and stays destroyed.               | holds |       |
