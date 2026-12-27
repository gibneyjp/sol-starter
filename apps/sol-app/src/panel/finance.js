// Finance: Money's real numbers, read from Sure (a self-hosted finance app). Sure keeps the bank
// links and balances; the Habit API reads them with a read-only key and Sol only shows them, on the
// Manage tab: a Balances card (net worth, assets, what is owed, when Sure last synced, a row that
// opens Sure) and an Accounts card. Sol never moves money. The pure helpers are in logic.js (fn*),
// tested in tests/sol-app/logic.test.mjs.
//
// Data. `sol_habits/finance` is read beside a dashboard load at most every five minutes (_fnRead,
// never waited for; the API keeps its own five-minute cache too), and a pull to refresh asks Sure
// afresh. It is kept in this._fnS.data, in memory only. An "unknown command" after the dashboard
// worked on this connection means an older integration: the page says Money is not set up.
// Class names start "fn".

import { esc } from "../constants.js";
import { solAppLogic } from "../logic.js";

const FL = solAppLogic;
const FN_READ_EVERY_MS = 5 * 60_000;

export class FinanceMethods {
  _fnData() {
    return this._fnS?.data || null;
  }

  // "missing" (older backend), "loading", "off" (Sure not connected), "error" (no numbers) or
  // "ready" (numbers, maybe stale).
  _fnState() {
    const s = this._fnS;
    if (s?.missing) return "missing";
    const d = s?.data;
    if (d) {
      if (!d.connected) return "off";
      if (d.net_worth_cents != null) return "ready";
      return "error";
    }
    return s?.error ? "error" : "loading";
  }

  // Called by _fetchAll beside the dashboard; never awaited there. `force` skips the five minutes
  // and asks the API to skip its cache (a pull to refresh, Try again).
  _fnRead(force = false) {
    if (!this._hass) return null;
    const s = (this._fnS ||= {});
    if (s.missing && s.gen === this._connGen) return null;
    if (s.reading) return s.reading;
    if (!force && s.data && Date.now() - (s.at || 0) < FN_READ_EVERY_MS) return null;
    s.reading = this._send({ type: "sol_habits/finance", ...(force ? { refresh: true } : {}) })
      .then(
        (data) => {
          s.missing = false;
          s.unknownTemp = false;
          s.error = null;
          if (data && typeof data.connected === "boolean" && Array.isArray(data.accounts)) {
            s.data = data;
            s.at = Date.now();
          }
        },
        (error) => {
          if (this._chatUnknown(error)) {
            if (this._dashOkGen != null && this._dashOkGen === this._connGen) {
              s.missing = true;
              s.gen = this._connGen;
              s.unknownTemp = false;
            } else s.unknownTemp = true;
            s.error = null;
          } else s.error = this._errorMessage(error);
        },
      )
      .finally(() => {
        s.reading = null;
        this._queueRender(false);
      });
    return s.reading;
  }

  _fnAct(d) {
    if (d.action === "retry") {
      this._haptic?.("selection");
      this._fnRead(true);
      return this._queueRender(false);
    }
  }

  // ---- Drawing ----------------------------------------------------------------------------------

  // The whole page while there is nothing to read: Sure is not connected ("off"), or the backend
  // has no finance part ("missing").
  _fnConnect(st) {
    const off = st === "off";
    const title = off ? "Connect Sure to see your balances" : "Money isn't set up yet";
    const text = off
      ? "Sure is a finance app you host yourself. Give the Habit API its address and a read-only key, and your net worth, accounts and spending show up here. Sol can only read them."
      : "This Sol's backend doesn't have the finance part. Update the Habit API and the Sol Habits integration, then connect Sure.";
    const busy = Boolean(this._fnS?.reading);
    return `<section class="card fnconnect" aria-label="${esc(title)}"><span class="pbadge c-mint" aria-hidden="true"><ha-icon icon="mdi:bank-outline"></ha-icon></span><h2>${esc(title)}</h2><p>${esc(text)}</p>${off ? `<button class="btn" data-act="fn" data-action="retry"${busy ? " disabled" : ""}>${busy ? "Checking…" : "Check again"}</button>` : ""}</section>`;
  }

  // The Balances card. The same height in every state at the default text size: the figures show
  // a dash until numbers arrive, and the row below always holds one title and one line.
  _fnBalances() {
    const st = this._fnState();
    const d = this._fnData();
    const ready = st === "ready";
    const fig = (cents, label) =>
      `<div class="mgnum"><b>${esc(ready ? FL.fnDollars(cents) : "–")}</b><span>${esc(label)}</span></div>`;
    const nums = `<div class="mgnums">${fig(d?.net_worth_cents, "net worth")}${fig(d?.assets_cents, "cash and savings")}${fig(d?.liabilities_cents, "owed on cards")}</div>`;
    const line = (title, sub, extra = "") =>
      `<div class="row mgstopen fnrow" role="status"><span class="main"><span class="title">${esc(title)}</span><span class="sub">${sub}</span></span>${extra}</div>`;
    let row;
    if (st === "loading") row = line("Balances", "Loading…");
    else if (st === "error") {
      row = `<div class="row mgstopen mgsterr" role="status"><span class="main"><span class="title">Couldn't load your balances.</span><span class="sub"><button class="link-inline" data-act="fn" data-action="retry">Try again</button></span></span></div>`;
    } else {
      const when = FL.fnUpdated(d, Date.now());
      const url = FL.httpsLink(d.open_url) ? d.open_url : null;
      const body = `<span class="main"><span class="title">Open Sure</span><span class="sub">${esc(when)}</span></span><ha-icon class="trail" icon="mdi:open-in-new" aria-hidden="true"${url ? "" : ' style="visibility:hidden"'}></ha-icon>`;
      row = url
        ? `<a class="row mgstopen fnrow" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(`Open Sure. ${when}`)}">${body}</a>`
        : `<div class="row mgstopen fnrow" role="status">${body}</div>`;
    }
    return `<section class="psec card c-mint mgst fnbal">${this._pageHead("Balances")}${nums}${row}</section>`;
  }

  // The Accounts card: one fixed-height row per account, what you have first, then what is owed.
  _fnAccounts() {
    if (this._fnState() !== "ready") return "";
    const list = this._fnData().accounts;
    if (!list.length) return "";
    const rows = list
      .map((a) => {
        const owed = a.classification === "liability";
        const amount = FL.fnMoney(a.balance_cents);
        const sub = [a.institution, FL.fnKind(a)].filter(Boolean).join(" · ");
        return `<div class="row fnacct" role="listitem" aria-label="${esc(`${a.name}, ${owed ? `${amount} owed` : amount}${sub ? `, ${sub}` : ""}`)}"><span class="main"><span class="title">${esc(a.name)}</span><span class="sub">${esc(sub)}</span></span><span class="fnamt${owed ? " owed" : ""}" aria-hidden="true">${esc(owed ? `${amount} owed` : amount)}</span></div>`;
      })
      .join("");
    return `<section class="psec card c-mint fnaccts">${this._pageHead("Accounts")}<div class="fnlist" role="list">${rows}</div></section>`;
  }
}
