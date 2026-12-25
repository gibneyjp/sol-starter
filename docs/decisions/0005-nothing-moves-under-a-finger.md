# 0005: Nothing moves under a finger

**Context.** The same kind of bug kept coming back: a control moved, appeared or changed between the moment the eye found it and the moment the finger landed. A ticked row slid away and the next one took its place under someone tapping down the list. A device came online and pushed another device's switch into its spot. Fixing these one at a time did not hold.

**Decision.** A screen decides its order and layout when it opens, and keeps them until the next visit. Status stays live inside that frozen layout.

- A visit starts on a tab change, on returning to the app, or on a pull to refresh.
- A ticked row shows done where it is and moves only on the next visit.
- Every configured tile has a fixed place. A device that is offline is drawn there in an offline look.
- Messages that come and go sit in a dock above the tab bar and take no space in the page.

**Consequences.** Each screen keeps a little state per visit. A frozen layout must still tell the truth, so a row always shows the server's current status even when its place is out of date.
