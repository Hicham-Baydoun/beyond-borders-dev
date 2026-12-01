// NFR-PER-02 (KAN-71): how long the payment success page waits before asking the server again. Every second for
// the first 10 seconds (the signed webhook usually arrives within 1-2 s, and the page must show "Confirmed" within
// 5 s of it), then slower so a long wait does not hammer the API: 2 s, 3 s, 4 s, then every 5 s.
export const pollDelay = (elapsedMs) => Math.min(5000, 1000 * (1 + Math.floor(Math.max(0, elapsedMs) / 10_000)));
