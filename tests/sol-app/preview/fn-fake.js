// An in-memory stand-in for sol_habits/finance, for the preview only. The real command
// is in the Habit API (app/finance_api.py, reading Sure) and the sol_habits integration;
// tests/sol-app/finance-contract.test.mjs keeps this fake and the real answers the same shape.
//
//   createFnFake({ mode })
//     mode  "" (four accounts, synced 12 minutes ago), "off" (Sure not connected),
//           "down" (Sure unreachable, nothing cached), "stale" (Sure unreachable, the numbers
//           from 20 minutes ago), "syncing" (a bank sync running now)
//   .handle(msg) answers sol_habits/finance, or throws { code, message } like Home Assistant.
//
// The balances are invented.

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

const ACCOUNTS = [
  {
    id: "00000000-0000-4000-8000-000000000002",
    name: "High-Yield Savings",
    classification: "asset",
    account_type: "depository",
    subtype: "savings",
    institution: "Example Bank",
    balance_cents: 812500,
    currency: "USD",
  },
  {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Everyday Checking",
    classification: "asset",
    account_type: "depository",
    subtype: "checking",
    institution: "Example Bank",
    balance_cents: 234010,
    currency: "USD",
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    name: "Everyday Card",
    classification: "liability",
    account_type: "credit_card",
    subtype: null,
    institution: "Example Bank",
    balance_cents: 41275,
    currency: "USD",
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    name: "Travel Card",
    classification: "liability",
    account_type: "credit_card",
    subtype: null,
    institution: "Sample Credit Union",
    balance_cents: 18800,
    currency: "USD",
  },
];

export const FN_COMMAND_KEYS = ["refresh"];

export function createFnFake({ mode = "" } = {}) {
  const base = () => ({
    connected: true,
    stale: false,
    error: null,
    currency: "USD",
    net_worth_cents: 986435,
    assets_cents: 1046510,
    liabilities_cents: 60075,
    accounts: ACCOUNTS.map((a) => ({ ...a })),
    synced_at: ago(12),
    sync_state: "ok",
    fetched_at: ago(0),
    open_url: "https://sure.example.com/",
  });
  const empty = (connected, error) => ({
    connected,
    stale: false,
    error,
    currency: null,
    net_worth_cents: null,
    assets_cents: null,
    liabilities_cents: null,
    accounts: [],
    synced_at: null,
    sync_state: null,
    fetched_at: null,
    open_url: "https://sure.example.com/",
  });
  return {
    calls: [],
    mode,
    handle(msg) {
      if (msg.type !== "sol_habits/finance") throw { code: "unknown_command", message: "Unknown command." };
      for (const key of Object.keys(msg)) {
        if (!["type", "id", ...FN_COMMAND_KEYS].includes(key))
          throw { code: "invalid_format", message: `extra keys not allowed @ data['${key}']` };
      }
      this.calls.push(msg);
      if (this.mode === "off") return empty(false, "Sure is not connected yet");
      if (this.mode === "down") return empty(true, "Sure is unreachable: timed out");
      const answer = base();
      if (this.mode === "stale")
        return { ...answer, stale: true, error: "Sure is unreachable: timed out", fetched_at: ago(20) };
      if (this.mode === "syncing") return { ...answer, sync_state: "running" };
      return answer;
    },
  };
}
