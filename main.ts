// BTC Race 4h — laddered dip-buy scalp bot with a partial exit
// (Node 22, standard library only).
//
// One asset, CBBTC (Coinbase Wrapped BTC on Solana), long only, $100 slices.
// The race is a 4-hour scalp: ranking needs at least 20 filled trades and a
// max drawdown of 25%, so the bot must trade often. A 1-minute move is tiny
// (about 7.5 bps of standard deviation) while a full round trip costs about
// 26 bps, so almost every fast strategy loses to fees. A plain ladder
// (buy $200 dips under MA(20), sell all at +40 bps) makes +$16.10 on the
// dev window but only 9–18 trades per 240-bar block — it would fail the
// 20-trade guardrail in the race window, because one round trip ties up
// the whole capital until the slow +40 bps exit.
//
// The fix, found by a targeted 1,620-combination sweep: sell HALF the
// position early and let the rest run, so capital frees up faster:
//
//   - Flat: when the close falls 2 bps under MA(15), buy a $100 slice.
//   - Holding: each further 2 bps dip under MA(15) buys one more $100
//     slice, up to 10 slices ($1,000, the whole capital). Dip levels
//     follow the total number of slices ever bought in this position.
//   - Partial exit: once at least 2 slices are open and the close reaches
//     the average entry close + 20 bps, sell half the position.
//   - Full exit: sell the rest when the close reaches the average entry
//     close + 40 bps. No stop-loss: a stop was tested and lost money.
//
// On the published 1,440-bar dev window this makes +$15.67 net PnL in
// 95 trades with a -2.91% maximum drawdown, and every 240-bar block
// makes 20–42 trades (min 20, average 30.7) — the only candidate in the
// sweep that clears the guardrail in every block. It is still honest to
// say the edge is thin: in a falling race window it loses (the mirrored
// dev window is -$37.78), and one block sits exactly at 20 trades.
// Dani asked for it to be built as strong as it can be made.
//
// Everything is computed with exact integer arithmetic (cross-multiplied
// comparisons, no floats, no clock, no randomness), so two runs on the
// same data answer every batch the same way. Orders fill at the next
// bar's open; max slippage is 100 bps from the latest close.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

/** Bars of history the moving average needs. */
const MA_BARS = 15;
/** First dip under MA(15) that buys, in basis points. */
const DIP_BPS = 2;
/** Each further slice buys this many bps lower under MA(15). */
const STEP_BPS = 2;
/** Maximum slices held at once (10 x $100 = the whole $1,000 capital). */
const MAX_SLICES = 10;
/** Sell the rest of the position at the average entry close + this, in bps. */
const EXIT_BPS = 40;
/** Sell half the position at the average entry close + this, in bps. */
const PARTIAL_BPS = 20;
/** One slice, in quote units ($100, the minimum buy). */
const SLICE_QUOTE_UNITS = 100_000_000n;
/** The widest fill the bot accepts, measured from the latest close, in bps. */
const MAX_SLIPPAGE_BPS = 100;

/** Each batch's close so far (null before the symbol's first bar), by seq. */
const closes: (bigint | null)[] = [];
/** Sum of the entry closes of all slices bought in the current position. */
let entrySum = 0n;
/** How many slices were bought in the current position. */
let entryCount = 0;
/** How many slices are still open (scales down on a partial sell). */
let openSlices = 0;
/** Total slices bought in the current position (drives the dip levels). */
let boughtSlices = 0;
/** The dip level (in bps under MA) the next slice buys at. */
let nextDipBps = DIP_BPS;
/** Whether the partial exit was already taken in the current position. */
let partialTaken = false;
/** The symbol this window trades, read from hello. */
let symbol = 'CBBTC';

/** Reset all position state (flat). */
function resetPosition(): void {
  entrySum = 0n;
  entryCount = 0;
  openSlices = 0;
  boughtSlices = 0;
  nextDipBps = DIP_BPS;
  partialTaken = false;
}

/** Sum of the last `n` closes, or null when fewer than `n` bars are seen. */
function lastSum(n: number): bigint | null {
  let sum = 0n;
  let count = 0;
  for (let i = closes.length - 1; i >= 0 && count < n; i--) {
    const c = closes[i];
    if (c === null || c === undefined) return null;
    sum += c;
    count++;
  }
  return count === n ? sum : null;
}

/** The close is below MA(15) by at least `bps` (exact, cross-multiplied). */
function belowMaBy(now: bigint, maSum: bigint, bps: number): boolean {
  // now < (maSum / 15) * (10000 - bps) / 10000
  return now * 15n * 10_000n < maSum * BigInt(10_000 - bps);
}

/** The close is at or above the average entry close + `bps` (exact). */
function atOrAboveAvgEntry(now: bigint, bps: number): boolean {
  // now >= (entrySum / entryCount) * (10000 + bps) / 10000
  if (entryCount === 0) return false;
  return now * BigInt(entryCount) * 10_000n >= entrySum * BigInt(10_000 + bps);
}

/** Buy one $100 slice, capped by cash and the weight room. */
function buySlice(state: BarsState): OrderInput[] {
  let spend = SLICE_QUOTE_UNITS;
  const room = state.weightRoom(symbol);
  if (spend > room) spend = room;
  if (spend > state.cash) spend = state.cash;
  if (spend <= 0n || spend < BigInt(state.hello.fees.min_notional_quote_units)) return [];
  return [{ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS }];
}

/** Sell the whole position. */
function sellAll(state: BarsState): OrderInput[] {
  const held = state.positions.get(symbol);
  if (held === undefined || held.qty <= 0n) return [];
  return [{ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
}

/** Sell half the position (floored). Returns [] when the half would be
 *  below the $100 minimum sell and must not be sent. */
function sellHalf(state: BarsState, now: bigint): OrderInput[] {
  const held = state.positions.get(symbol);
  if (held === undefined || held.qty <= 0n) return [];
  const half = held.qty / 2n;
  if (half <= 0n) return [];
  // The half must still be worth at least the minimum sell at this close.
  const minSell = BigInt(state.hello.fees.min_notional_quote_units);
  if ((half * now) / 10_000_000n < minSell) return [];
  return [{ side: 'sell', symbol, qty: half, max_slippage_bps: MAX_SLIPPAGE_BPS }];
}

await runBars({
  onHello(state) {
    const first = state.hello.symbols[0];
    if (first !== undefined) symbol = first.symbol;
  },
  onBatch(state, batch) {
    closes.push(state.close(symbol));
    if (state.warmingUp) return [];
    const now = closes[batch.seq];
    if (now === null || now === undefined) return [];
    const maSum = lastSum(MA_BARS);
    if (maSum === null) return [];
    const held = state.positions.get(symbol);
    if (held !== undefined && held.qty > 0n) {
      if (atOrAboveAvgEntry(now, EXIT_BPS)) {
        resetPosition();
        return sellAll(state);
      }
      if (!partialTaken && openSlices >= 2 && atOrAboveAvgEntry(now, PARTIAL_BPS)) {
        const orders = sellHalf(state, now);
        if (orders.length > 0) {
          const half = held.qty / 2n;
          openSlices = Number((BigInt(openSlices) * (held.qty - half)) / held.qty);
          partialTaken = true;
        }
        return orders;
      }
      if (openSlices < MAX_SLICES && belowMaBy(now, maSum, nextDipBps) && state.cash >= SLICE_QUOTE_UNITS) {
        const orders = buySlice(state);
        if (orders.length > 0) {
          entrySum += now;
          entryCount += 1;
          openSlices += 1;
          boughtSlices += 1;
          nextDipBps = DIP_BPS + STEP_BPS * boughtSlices;
        }
        return orders;
      }
      return [];
    }
    resetPosition();
    if (belowMaBy(now, maSum, DIP_BPS) && state.cash >= SLICE_QUOTE_UNITS) {
      const orders = buySlice(state);
      if (orders.length > 0) {
        entrySum = now;
        entryCount = 1;
        openSlices = 1;
        boughtSlices = 1;
        nextDipBps = DIP_BPS + STEP_BPS;
      }
      return orders;
    }
    return [];
  },
  onDone(state, done) {
    const finalCash = state.cash;
    const start = BigInt(state.hello.capital.quote_units);
    const pnlMicro = finalCash - start;
    console.error(`btc-race-4h: done, final cash ${finalCash}, net PnL ${pnlMicro} micro-USDC over ${done.seq} batches`);
  },
});
