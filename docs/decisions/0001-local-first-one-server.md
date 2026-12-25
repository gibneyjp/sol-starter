# 0001: Local first, on one small server

**Context.** Sol holds a daily record of someone's life and controls the lights in their home. It has to work when the internet does not, and one person has to be able to look after it.

**Decision.** Run everything on one computer at home, with Docker Compose. Reach it from outside over a private network. Add a cloud service only for something that cannot be done locally.

**Consequences.** It is cheap to run and easy to understand. That one computer is also a single point of failure, so backups, and a restore you have tried, are part of the setup.
