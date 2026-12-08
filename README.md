# SKIM ($SKIM)

**Get paid by today's meta.** Live radar of fresh Meteora DLMM pools ranked by fees per dollar of liquidity. Creator fees LP the best pool that isn't flagged high risk, and the LP's fees go to $SKIM holders every day.

## Fylla i inför launch

Allt du behöver ändra finns i `config.js`:

- `ca`: $SKIM-adressen från pump.fun
- `treasury`: treasury-walletens **publika** adress (aldrig private key)
- `x`, `telegram`: länkar
- `payouts`: en rad per utdelning, t.ex. `{ date: "2026-12-09", sol: 0.61, holders: 412, tx: "signaturen" }`

Push till GitHub, så deployar Vercel automatiskt.

## Hur sajten fungerar

Statisk sajt utan byggsteg. `app.js` läser Meteoras publika API direkt från webbläsaren var 15:e sekund:

- `/pools` sorterat på `pool_created_at` (pooler under 7 dagar, likviditet över $5k)
- `/pools/{address}/ohlcv` för prisändring 24h (varannan minut)
- `/portfolio/open` och `/portfolio` för treasury-walletens LP-positioner och claimade avgifter
