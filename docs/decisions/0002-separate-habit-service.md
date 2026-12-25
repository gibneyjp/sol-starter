# 0002: Personal data lives in its own service

**Context.** Home Assistant could hold habits in helpers and timers. It is good at devices, and poor at history, corrections and queries over months.

**Decision.** Build one service with its own PostgreSQL database. Actions are appended as events and never edited. Requests carry an idempotency key, so a double tap or a retry does nothing twice. Home Assistant talks to it through a small integration with a fixed list of commands.

**Consequences.** There is one more thing to run and back up. In return the history survives any change to Home Assistant, and the rules can be tested without it.
