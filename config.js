// SKIM settings. This is the only file you need to touch.
// Leave a value as "" until you have it. The site hides or explains anything that's missing.
window.SKIM_CONFIG = {
  // $SKIM contract address (CA) on pump.fun
  ca: "8d9zDGXoASWCmjwWeppNA5QFWo9ztypuf4zPXwJqwwXZ",

  // Public address of the SKIM treasury wallet (the one that holds the LP). Never the private key.
  treasury: "",

  // Links
  x: "",            // e.g. "https://x.com/yourhandle"
  telegram: "",     // optional

  // Daily payout time, Stockholm time (24h clock)
  payoutHour: 21,

  // The skim line: pools paying at least this much per day sit above it
  skimLine: 10,

  // Every payout to holders, newest first. Add one line per payout.
  // { date: "2026-12-09", sol: 0.61, holders: 412, tx: "transaction signature" }
  payouts: []
};
