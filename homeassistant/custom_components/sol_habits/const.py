"""Constants for the Sol Habits integration."""

DOMAIN = "sol_habits"
CONF_API_URL = "api_url"
CONF_API_TOKEN = "api_token"
DEFAULT_API_URL = "http://127.0.0.1:3005/api/v1"
SIGNAL_WAKE_UPDATED = f"{DOMAIN}_wake_updated"
# Sent after a deep work session is started, stopped, logged, corrected or deleted, so the
# deep work sensor re-reads at once instead of on its next 60-second poll.
SIGNAL_DEEP_WORK_UPDATED = f"{DOMAIN}_deep_work_updated"
# Sent after travel mode is changed through Home Assistant, so binary_sensor.sol_travel_mode
# re-reads at once.
SIGNAL_TRAVEL_UPDATED = f"{DOMAIN}_travel_updated"
