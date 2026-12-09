'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '../../../lib/supabase'
import { useOddsDecimalPlaces } from '../../../lib/prefs'
import s from '../../styles'

export type BetGame = {
  id: number; kickoff_at: string; away_team: string; home_team: string
  away_win_prob: number | null; home_win_prob: number | null
  winner?: string | null; status?: string | null
}
export type Bet = { game_id: number; side: 'home' | 'away'; stake: number; status: 'open' | 'won' | 'lost' | 'push'; profit: number }
export type ParlayDraft = Record<number, 'home' | 'away'>
export type ParlayLeg = { game_id: number; side: 'home' | 'away'; probability: number }
export type Parlay = {
  id: number; stake: number; status: 'open' | 'won' | 'lost' | 'push'; profit: number
  win_probability: number; created_at: string; legs: ParlayLeg[]
}
type Tokens = { balance: number; committed: number; available: number }

const norm = (p: number | null) => (p == null ? null : p > 1 ? p / 100 : p)
export const betOdds = (p: number | null) => {
  const q = norm(p)
  return q == null || q <= 0 ? null : 1 / q
}
export const formatOdds = (odds: number, decimals = 2) => Number.isFinite(odds) && odds > 0
  ? new Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: false }).format(odds)
  : '—'
export const formatChance = (probability: number, decimals = 2) => {
  const percent = probability * 100
  if (!Number.isFinite(percent) || percent <= 0) return (0).toFixed(decimals)
  const precision = Math.min(100, Math.max(decimals, 1 - Math.floor(Math.log10(percent))))
  return percent.toFixed(precision)
}
// Same maths as the database: profit on a win is floor(stake * (1 - p) / p). 56% and 100 tokens wins 78.
export const betProfit = (stake: number, p: number | null) => {
  const q = norm(p)
  return q == null || q <= 0 ? 0 : Math.floor((stake * (1 - q)) / q)
}

function parlayLegResult(game: BetGame, side: 'home' | 'away') {
  if (game.status?.toLowerCase() !== 'final') return 'pending'
  const winner = game.winner?.toLowerCase()
  if (!winner || winner === 'tie' || winner === 'tied' || winner === 'push') return 'push'
  const winnerSide = winner === 'home' || winner === 'away' ? winner
    : winner === game.home_team.toLowerCase() ? 'home'
    : winner === game.away_team.toLowerCase() ? 'away'
    : null
  return winnerSide == null ? 'push' : winnerSide === side ? 'won' : 'lost'
}

// Loads your bets and token balance for the games on screen. Call it ONCE near the top of the page
// (before any early return), then pass the result to each <BetPanel/>.
export function useBetting(gameIds: number[]) {
  const [bets, setBets] = useState<Record<number, Bet>>({})
  const [parlays, setParlays] = useState<Parlay[]>([])
  const [tokens, setTokens] = useState<Tokens | null>(null)
  const [loadError, setLoadError] = useState('')
  const key = gameIds.join(',')

  const refresh = useCallback(async () => {
    const ids = key ? key.split(',').map(Number) : []
    const [tk, bt, relatedLegs] = await Promise.all([
      supabase.rpc('my_tokens'),
      ids.length ? supabase.from('bets').select('game_id, side, stake, status, profit').in('game_id', ids) : Promise.resolve({ data: [], error: null }),
      ids.length ? supabase.from('parlay_legs').select('parlay_id').in('game_id', ids) : Promise.resolve({ data: [], error: null }),
    ])
    setTokens((tk.data as Tokens[] | null)?.[0] ?? null)
    const m: Record<number, Bet> = {}
    for (const b of ((bt.data ?? []) as Bet[])) m[b.game_id] = b
    setBets(m)

    const parlayIds = Array.from(new Set(((relatedLegs.data ?? []) as { parlay_id: number }[]).map((l) => l.parlay_id)))
    let nextParlays: Parlay[] = []
    let parlayError: string | null = null
    if (parlayIds.length > 0) {
      const { data: parlayRows, error: parentsError } = await supabase
        .from('parlays').select('id, stake, status, profit, win_probability, created_at').in('id', parlayIds)
      if (parentsError) parlayError = parentsError.message
      else if (parlayRows?.length) {
        const { data: legs, error: legsError } = await supabase
          .from('parlay_legs').select('parlay_id, game_id, side, probability').in('parlay_id', parlayIds)
        if (legsError) parlayError = legsError.message
        else nextParlays = (parlayRows as Omit<Parlay, 'legs'>[]).map((p) => ({
          ...p,
          legs: ((legs ?? []) as (ParlayLeg & { parlay_id: number })[])
            .filter((l) => l.parlay_id === p.id)
            .map(({ game_id, side, probability }) => ({ game_id, side, probability })),
        }))
      }
    }
    setParlays(nextParlays)
    setLoadError(tk.error?.message ?? bt.error?.message ?? relatedLegs.error?.message ?? parlayError ?? '')
  }, [key])

  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 60000)
    const vis = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [refresh])

  async function place(game: number, side: 'home' | 'away', stake: number) {
    const { error } = await supabase.rpc('place_bet', { p_game: game, p_side: side, p_stake: stake })
    if (!error) await refresh()
    return error?.message ?? null
  }
  async function cancel(game: number) {
    const { error } = await supabase.rpc('cancel_bet', { p_game: game })
    if (!error) await refresh()
    return error?.message ?? null
  }
  async function placeParlay(legs: { game_id: number; side: 'home' | 'away' }[], stake: number) {
    const { error } = await supabase.rpc('place_parlay', { p_legs: legs, p_stake: stake })
    if (!error) await refresh()
    return error?.message ?? null
  }
  async function cancelParlay(id: number) {
    const { error } = await supabase.rpc('cancel_parlay', { p_parlay: id })
    if (!error) await refresh()
    return error?.message ?? null
  }
  return { bets, parlays, tokens, loadError, place, cancel, placeParlay, cancelParlay, refresh }
}
export type Betting = ReturnType<typeof useBetting>

export default function BetPanel({ game, betting, now, initialOpen = false, onAddToParlay }: {
  game: BetGame; betting: Betting; now: number; initialOpen?: boolean
  onAddToParlay?: (gameId: number, side: 'home' | 'away') => void
}) {
  const { bets, tokens } = betting
  const bet = bets[game.id]
  const locked = now >= new Date(game.kickoff_at).getTime()
  const hasOdds = game.home_win_prob != null && game.away_win_prob != null
  const [open, setOpen] = useState(initialOpen)
  const [side, setSide] = useState<'home' | 'away'>(() =>
    (game.home_win_prob ?? 0) >= (game.away_win_prob ?? 0) ? 'home' : 'away'
  )
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  const teamOf = (sd: 'home' | 'away') => (sd === 'home' ? game.home_team : game.away_team)
  const probOf = (sd: 'home' | 'away') => (sd === 'home' ? game.home_win_prob : game.away_win_prob)

  // free tokens for THIS bet = available, plus whatever this game's current bet already has tied up
  const free = tokens ? tokens.available + (bet?.status === 'open' ? bet.stake : 0) : 0
  const stake = Math.floor(Number(amount))
  const valid = Number.isFinite(stake) && stake >= 1 && stake <= free

  // ----- after kickoff: read-only result -----
  if (locked) {
    if (!bet) return null
    const label = bet.status === 'open' ? 'Pending'
      : bet.status === 'won' ? `Won +${bet.profit}` : bet.status === 'lost' ? `Lost −${bet.stake}` : 'Tie, refunded'
    return (
      <div className={`${s.bet} ${s.betDone}`}>
        <span><i className={s.coin} aria-hidden="true">T</i>Bet {bet.stake} on {teamOf(bet.side)}</span>
        <b className={bet.status === 'won' ? s.plus : bet.status === 'lost' ? s.minus : undefined}>{label}</b>
      </div>
    )
  }
  if (!hasOdds) return null

  async function submit() {
    if (!valid) return
    setBusy(true); setErr('')
    const e = await betting.place(game.id, side, stake)
    setBusy(false)
    if (e) return setErr(e)
    setOpen(false); setAmount('')
  }
  async function remove() {
    setBusy(true); setErr('')
    const e = await betting.cancel(game.id)
    setBusy(false)
    if (e) setErr(e)
  }

  if (bet && !open) {
    return (
      <div className={s.bet}>
        <span>
          <i className={s.coin} aria-hidden="true">T</i>
          <b>{bet.stake}</b> on {teamOf(bet.side)} · wins <b className={s.plus}>+{betProfit(bet.stake, probOf(bet.side))}</b>
        </span>
        <span className={s.betBtns}>
          <button type="button" className={s.linkBtn} onClick={() => { setSide(bet.side); setAmount(String(bet.stake)); setOpen(true) }}>Change</button>
          {onAddToParlay && <button type="button" className={s.linkBtn} onClick={() => onAddToParlay(game.id, bet.side)}>Add to parlay</button>}
          <button type="button" className={s.linkBtn} disabled={busy} onClick={remove}>Cancel bet</button>
        </span>
        {err && <div className={s.error}>{err}</div>}
      </div>
    )
  }

  if (!open) {
    return (
      <div className={s.bet}>
        <button type="button" className={s.linkBtn} onClick={() => setOpen(true)}>
          <i className={s.coin} aria-hidden="true">T</i>Bet tokens on this game
        </button>
        {onAddToParlay && <button type="button" className={s.linkBtn} onClick={() => onAddToParlay(game.id, side)}>Add to parlay</button>}
      </div>
    )
  }

  const p = probOf(side)
  return (
    <div className={`${s.bet} ${s.betOpen}`}>
      <div className={s.betSides}>
        {(['away', 'home'] as const).map((sd) => (
          <button key={sd} type="button" className={`${s.betSide} ${side === sd ? s.betSideOn : ''}`} onClick={() => setSide(sd)}>
            {teamOf(sd)}
          </button>
        ))}
      </div>
      <div className={s.betRow}>
        <input className={s.input} inputMode="numeric" placeholder={`Tokens (you have ${free.toLocaleString()} free)`}
          value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} aria-label="Tokens to bet" />
        <div className={s.betChips}>
          {[10, 25, 50].filter((n) => n <= free).map((n) => (
            <button key={n} type="button" className={s.chip} onClick={() => setAmount(String(n))}>{n}</button>
          ))}
          <button type="button" className={s.chip} onClick={() => setAmount(String(free))} disabled={free < 1}>Max</button>
        </div>
      </div>
      <div className={s.hint}>
        {valid
          ? <>Win <b className={s.plus}>+{betProfit(stake, p)}</b> if {teamOf(side)} win, lose <b className={s.minus}>−{stake}</b> if they don&apos;t. A tie refunds you.</>
          : amount && stake > free ? <>You only have {free.toLocaleString()} tokens free.</>
          : <>Bets lock at kickoff. The payout comes from the game&apos;s odds.</>}
      </div>
      {err && <div className={s.error}>{err}</div>}
      <div className={s.actions}>
        <button type="button" className={s.primary} disabled={!valid || busy} onClick={submit}>{busy ? 'Placing...' : bet ? 'Update bet' : 'Place bet'}</button>
        {onAddToParlay && <button type="button" className={s.secondary} onClick={() => onAddToParlay(game.id, side)}>Add to parlay</button>}
        <button type="button" className={s.secondary} onClick={() => { setOpen(false); setErr('') }}>Close</button>
      </div>
    </div>
  )
}

export function ParlayBuilder({
  games, betting, now, selected, expanded, onToggle, onAddGame, onRemoveGame, onSelectSide, onAddAll, onClear, useMyPicks,
}: {
  games: BetGame[]; betting: Betting; now: number; selected: ParlayDraft; expanded: boolean; useMyPicks: boolean
  onToggle: () => void; onAddGame: (gameId: number, side: 'home' | 'away') => void
  onRemoveGame: (gameId: number) => void; onSelectSide: (gameId: number, side: 'home' | 'away') => void
  onAddAll: (legs: ParlayDraft) => void; onClear: () => void
}) {
  const oddsDecimals = useOddsDecimalPlaces()
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [canceling, setCanceling] = useState<number | null>(null)
  const [cancelError, setCancelError] = useState('')

  const eligible = games.filter((g) => {
    const home = norm(g.home_win_prob)
    const away = norm(g.away_win_prob)
    return now < new Date(g.kickoff_at).getTime()
      && home != null && home > 0 && home <= 1
      && away != null && away > 0 && away <= 1
  })
  const eligibleIds = new Set(eligible.map((g) => g.id))
  const legs = Object.entries(selected)
    .filter(([gameId]) => eligibleIds.has(Number(gameId)))
    .map(([gameId, side]) => ({ game_id: Number(gameId), side }))
  const probability = legs.reduce((product, leg) => {
    const game = games.find((g) => g.id === leg.game_id)
    return product * (norm(leg.side === 'home' ? game?.home_win_prob ?? null : game?.away_win_prob ?? null) ?? 0)
  }, 1)
  const stake = Math.floor(Number(amount))
  const free = betting.tokens?.available ?? 0
  const valid = legs.length >= 2 && Number.isFinite(stake) && stake >= 1 && stake <= free
  const defaultSide = (game: BetGame) =>
    (norm(game.home_win_prob) ?? 0) >= (norm(game.away_win_prob) ?? 0) ? 'home' : 'away'

  async function submit() {
    if (!valid) return
    setBusy(true)
    setError('')
    const message = await betting.placeParlay(legs, stake)
    setBusy(false)
    if (message) return setError(message)
    onClear()
    setAmount('')
    if (expanded) onToggle()
  }

  async function cancel(id: number) {
    setCanceling(id)
    setCancelError('')
    const message = await betting.cancelParlay(id)
    setCanceling(null)
    if (message) setCancelError(message)
  }

  if (eligible.length === 0 && betting.parlays.length === 0 && !betting.loadError) return null

  return (
    <div className={`${s.bet} ${s.betOpen}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <strong>Parlay builder{legs.length > 0 ? ` · ${legs.length} picks` : ''}</strong>
        {eligible.length > 0 && <button type="button" className={s.linkBtn} onClick={onToggle}>{expanded ? 'Hide builder' : 'Build a parlay'}</button>}
      </div>
      {betting.loadError && <div className={s.error}>Could not load your bets: {betting.loadError}</div>}

      {expanded && eligible.length > 0 && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 6 }}>
            <Link href="/settings#use-my-picks" className={s.linkBtn} style={{ fontSize: 11, opacity: 0.75 }}>
              {useMyPicks ? 'using picked games' : 'not using picked games'}
            </Link>
            <button type="button" className={s.linkBtn} onClick={() => {
              onAddAll(Object.fromEntries(eligible.map((g) => [g.id, defaultSide(g)])))
              setError('')
            }}>Add all games</button>
          </div>
          {eligible.map((game) => {
            const side = selected[game.id]
            return (
              <div key={game.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid rgba(128,128,128,0.18)' }}>
                <span style={{ flex: 1, minWidth: 0, fontSize: 12 }}>{game.away_team} @ {game.home_team}</span>
                {side ? (
                  <>
                    <select className={s.select} style={{ width: 'auto', minWidth: 100, margin: 0, padding: '4px 22px 4px 8px', fontSize: 12 }}
                      value={side} aria-label={`Parlay pick for ${game.away_team} at ${game.home_team}`}
                      onChange={(e) => onSelectSide(game.id, e.target.value as 'home' | 'away')}>
                      {(['away', 'home'] as const).map((pick) => {
                        const team = pick === 'home' ? game.home_team : game.away_team
                        const odds = betOdds(pick === 'home' ? game.home_win_prob : game.away_win_prob)
                        return <option key={pick} value={pick}>{team}{odds ? ` · ${formatOdds(odds, oddsDecimals)}x` : ''}</option>
                      })}
                    </select>
                    <button type="button" className={s.linkBtn} aria-label={`Remove ${game.away_team} at ${game.home_team} from parlay`}
                      onClick={() => onRemoveGame(game.id)}>Remove</button>
                  </>
                ) : (
                  <button type="button" className={s.linkBtn} onClick={() => onAddGame(game.id, defaultSide(game))}>Add</button>
                )}
              </div>
            )
          })}

          {legs.length > 0 && (
            <>
              <div className={s.betRow} style={{ marginTop: 8 }}>
                <input className={s.input} inputMode="numeric" placeholder={`Stake (${free.toLocaleString()} free)`}
                  value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} aria-label="Parlay stake in tokens" />
                <div className={s.betChips}>
                  {[10, 25, 50].filter((n) => n <= free).map((n) => <button key={n} type="button" className={s.chip} onClick={() => setAmount(String(n))}>{n}</button>)}
                  <button type="button" className={s.chip} disabled={free < 1} onClick={() => setAmount(String(free))}>Max</button>
                </div>
              </div>
              <div className={s.hint}>
                {legs.length} legs · {probability > 0 ? `${formatOdds(1 / probability, oddsDecimals)}x odds` : 'Odds unavailable'}
                {probability > 0 && ` · ${formatChance(probability, oddsDecimals)}% chance`}
                {stake > 0 && probability > 0 && ` · expected payout ${(stake + betProfit(stake, probability)).toLocaleString()} tokens`}
              </div>
              {amount && stake > free && <div className={s.error}>You only have {free.toLocaleString()} tokens free.</div>}
              {error && <div className={s.error}>{error}</div>}
              <div className={s.actions}>
                <button type="button" className={s.primary} disabled={!valid || busy} onClick={submit}>{busy ? 'Placing...' : 'Place parlay'}</button>
                <button type="button" className={s.secondary} onClick={() => { onClear(); setAmount(''); setError('') }}>Clear</button>
              </div>
            </>
          )}
        </>
      )}

      {betting.parlays.map((parlay) => (
        <div key={parlay.id} style={{ padding: '8px 0 0', marginTop: 8, borderTop: '1px solid rgba(128,128,128,0.2)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span><i className={s.coin} aria-hidden="true">T</i> {parlay.stake} tokens · {formatOdds(1 / parlay.win_probability, oddsDecimals)}x</span>
            <b>{parlay.status === 'open' ? 'Pending' : parlay.status === 'won' ? `Cashed · ${parlay.stake + parlay.profit} paid` : parlay.status === 'lost' ? `Lost · 0 paid` : `Push · ${parlay.stake} refunded`}</b>
          </div>
          <div className={s.hint} style={{ margin: '3px 0' }}>
            {parlay.legs.map((leg, index) => {
              const game = games.find((g) => g.id === leg.game_id)
              if (!game) return <span key={leg.game_id}>{index > 0 ? ' · ' : ''}Game</span>
              const result = parlayLegResult(game, leg.side)
              const marker = result === 'won' ? '✅' : result === 'lost' ? '❌' : result === 'push' ? '🟡' : null
              const label = result === 'won' ? 'Won' : result === 'lost' ? 'Lost' : result === 'push' ? 'Push' : ''
              return (
                <span key={leg.game_id}>
                  {index > 0 ? ' · ' : ''}{leg.side === 'home' ? game.home_team : game.away_team} over {leg.side === 'home' ? game.away_team : game.home_team}
                  {marker && <> <span role="img" aria-label={label} title={label}>{marker}</span></>}
                </span>
              )
            })}
            {parlay.status === 'open' && ` · potential payout ${(parlay.stake + betProfit(parlay.stake, parlay.win_probability)).toLocaleString()} tokens`}
          </div>
          {parlay.status === 'open' && <button type="button" className={s.linkBtn} disabled={canceling === parlay.id} onClick={() => cancel(parlay.id)}>{canceling === parlay.id ? 'Cancelling...' : 'Cancel parlay'}</button>}
        </div>
      ))}
      {cancelError && <div className={s.error}>{cancelError}</div>}
    </div>
  )
}
