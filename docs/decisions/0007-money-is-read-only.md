# 0007: Money is read only

**Context.** Seeing balances next to the rest of the day is useful. Holding bank credentials, or being able to change anything, is not worth the risk.

**Decision.** Accounts live in a self-hosted Sure. The Habit API reads them with a key limited to reading, over a private Docker network, and keeps the answer in memory for five minutes. Nothing about money is written to Sol's database. If Sure is down, the screen says so and shows the last numbers it had.

**Consequences.** Sol cannot fix a wrong category or a missing account; that happens in Sure. Revoking one key turns the feature off.
