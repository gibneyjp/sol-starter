# 0003: The app is a page inside Home Assistant

**Context.** The choices were stock dashboards, a native phone app, or a custom page. Dashboards reload between views and never feel like an app. A native app needs signing, a store or yearly renewal, and its own login.

**Decision.** Ship one custom panel at `/sol`. Home Assistant provides sign-in, the connection and device control. For detailed controls such as color, the app opens Home Assistant's own dialog instead of copying it.

**Consequences.** A new version is a file copy. The app depends on parts of Home Assistant's frontend that can change, so check it after upgrades.
