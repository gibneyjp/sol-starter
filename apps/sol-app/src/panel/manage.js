// Manage tab: money. One page, with the header every tab uses, then what Sure (a finance app you
// host yourself) knows: a Balances card, a Spending card on the phone or the full analytics page on
// a desktop, and an Accounts card (panel/finance.js, panel/finance-analytics.js). Sol only reads.
//
// Until Sure is connected the page is one card saying what to do (_fnConnect). While the first read
// is out the cards hold their places with dashes, so a figure landing never moves anything; a
// failed read says so with Try again.
//
// The tab has a single page, so it has no overview, no sub-bar and no Back. The addresses
// "manage" and "manage:money" both open it (find-links.js). To add a section later, give the tab
// sub-pages the way Plan and Progress have them (constants.js SUB_PAGES, panel/nav.js).
// Methods here are mixed into SolAppPanel (see panel/index.js); `this` is the panel.

export class ManageMethods {
  // Each visit of the tab (_visitSeq, today.js _lateReset) asks for the numbers once; the reads
  // keep their own five-minute rule.
  _mgVisit() {
    const seq = this._visitSeq || 0;
    if (this._mgSeq === seq) return;
    this._mgSeq = seq;
    this._manageReads();
  }

  _renderManage() {
    const day = this._data?.habit_day?.current_day;
    const shown = day ? new Date(`${day}T12:00:00`) : new Date();
    const date = shown.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    this._mgVisit();
    const head = `${this._progressTitle(date, "Money")}${this._sec("mg-money")}`;
    const st = this._fnState();
    if (st === "off" || st === "missing") return head + this._fnConnect(st);
    // On the phone the Spending card sits between Balances and Accounts; on a desktop those two
    // share a row and the analytics page follows. Accounts comes last on the phone because it is
    // the only part whose height depends on the data.
    if (this._isDesktop())
      return `${head}<div class="fa-top">${this._fnBalances()}${this._fnAccounts()}</div>${this._faPage()}`;
    return head + this._fnBalances() + this._faCard() + this._fnAccounts();
  }
}
