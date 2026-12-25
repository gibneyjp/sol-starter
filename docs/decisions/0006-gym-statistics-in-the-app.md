# 0006: Gym statistics are worked out in the app

**Context.** The gym screens need every set of every finished workout: weekly sets per muscle, whether a lift is improving or stalled, records and bests. They also have to react to a set the moment it is logged, before the server answers.

**Decision.** The API sends one compact log of sets. The app computes the views from it. The API stays the authority on facts such as records.

**Consequences.** Changing how something is shown needs no backend change. The calculations are plain functions, so they are tested without a phone or a server.
