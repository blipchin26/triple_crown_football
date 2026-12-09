'use client'

import { Suspense, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '../../lib/supabase'
import { useRequireUser } from '../../lib/useRequireUser'
import { useOddsDecimalPlaces, useUseMyPicks } from '../../lib/prefs'
import BetPanel, { formatOdds, ParlayBuilder, useBetting, type BetGame, type ParlayDraft } from '../leagues/[id]/BetPanel'
import s from '../styles'

type Season = { id: number; is_active: boolean; startYear: number | null }
type Game = BetGame & { week: number }
type Side = 'home' | 'away'
type PickScope = { share_picks: boolean; last_league_id: string | null }

function intParam(value: string | null) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

function probability(value: number | null) {
  if (value == null) return null
  const normalized = value > 1 ? value / 100 : value
  return normalized > 0 && normalized <= 1 ? normalized : null
}

function oddsLabel(value: number | null, decimals: number) {
  const p = probability(value)
  return p == null ? 'Odds pending' : `${formatOdds(1 / p, decimals)}x`
}

function gameTime(value: string) {
  return new Date(value).toLocaleString([], {
	weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

function BetsView() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const userId = useRequireUser()
  const oddsDecimals = useOddsDecimalPlaces()
  const useMyPicks = useUseMyPicks()
  const requestedSeason = intParam(searchParams.get('season'))
  const requestedWeek = intParam(searchParams.get('week'))
  const requestedGame = intParam(searchParams.get('game'))
  const parlayMode = searchParams.get('parlay') === '1'
  const requestedSide: Side | null = searchParams.get('side') === 'home' || searchParams.get('side') === 'away'
	? searchParams.get('side') as Side
	: null

  const [seasons, setSeasons] = useState<Season[]>([])
  const [pickScope, setPickScope] = useState<PickScope | null>(null)
  const [seasonId, setSeasonId] = useState<number | null>(null)
  const [games, setGames] = useState<Game[]>([])
  const [week, setWeek] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [draft, setDraft] = useState<ParlayDraft>({})
  const [builderOpen, setBuilderOpen] = useState(parlayMode)
  const parlayBuilderRef = useRef<HTMLDivElement>(null)

  const weekGames = games.filter((game) => game.week === week)
  const betting = useBetting(weekGames.map((game) => game.id))

  useEffect(() => {
	const timer = setInterval(() => setNow(Date.now()), 15000)
	return () => clearInterval(timer)
  }, [])

  useEffect(() => {
	if (!userId) return
	let active = true

	async function load() {
	  setLoading(true)
	  setError('')
	  const [seasonResult, pickScopeResult] = await Promise.all([
		supabase.from('seasons').select('id, is_active').order('id', { ascending: false }),
		supabase.from('profiles').select('share_picks, last_league_id').eq('id', userId).single(),
	  ])
	  if (!active) return
	  if (seasonResult.error) {
		setError(seasonResult.error.message)
		setLoading(false)
		return
	  }
	  if (pickScopeResult.error) {
		setError(pickScopeResult.error.message)
		setLoading(false)
		return
	  }
	  setPickScope(pickScopeResult.data as PickScope)

	  const seasonRows = (seasonResult.data ?? []) as Omit<Season, 'startYear'>[]
	  const { data: scheduleRows, error: scheduleError } = seasonRows.length
		? await supabase.from('games').select('season_id, kickoff_at')
			.in('season_id', seasonRows.map((season) => season.id)).order('kickoff_at')
		: { data: [], error: null }
	  if (!active) return
	  if (scheduleError) {
		setError(scheduleError.message)
		setLoading(false)
		return
	  }
	  const startYears = new Map<number, number>()
	  for (const game of (scheduleRows ?? []) as { season_id: number; kickoff_at: string }[]) {
		if (!startYears.has(game.season_id)) startYears.set(game.season_id, new Date(game.kickoff_at).getFullYear())
	  }
	  const seasonList = seasonRows.map((season) => ({ ...season, startYear: startYears.get(season.id) ?? null }))
	  const chosenSeason = seasonList.find((season) => season.id === requestedSeason)
		?? seasonList.find((season) => season.is_active)
		?? seasonList[0]
	  setSeasons(seasonList)
	  if (!chosenSeason) {
		setSeasonId(null)
		setGames([])
		setWeek(null)
		setError('No football season is available for betting.')
		setLoading(false)
		return
	  }

	  const { data: gameRows, error: gamesError } = await supabase.from('games')
		.select('id, week, kickoff_at, away_team, home_team, away_win_prob, home_win_prob, winner, status')
		.eq('season_id', chosenSeason.id)
		.order('kickoff_at')
	  if (!active) return
	  if (gamesError) {
		setError(gamesError.message)
		setLoading(false)
		return
	  }

	  const seasonGames = ((gameRows ?? []) as Game[]).map((game) => ({
		...game,
		away_win_prob: game.away_win_prob == null ? null : Number(game.away_win_prob),
		home_win_prob: game.home_win_prob == null ? null : Number(game.home_win_prob),
	  }))
	  const weeks = Array.from(new Set(seasonGames.map((game) => game.week))).sort((a, b) => a - b)
	  const focusGame = seasonGames.find((game) => game.id === requestedGame)
	  const nextGame = seasonGames
		.filter((game) => new Date(game.kickoff_at).getTime() > Date.now())
		.sort((a, b) => a.kickoff_at.localeCompare(b.kickoff_at))[0]
	  const selectedWeek = requestedWeek != null && weeks.includes(requestedWeek)
		? requestedWeek
		: focusGame?.week ?? nextGame?.week ?? weeks[weeks.length - 1] ?? null

	  setSeasonId(chosenSeason.id)
	  setGames(seasonGames)
	  setWeek(selectedWeek)
	  setDraft(() => {
		if (!parlayMode || !focusGame || new Date(focusGame.kickoff_at).getTime() <= Date.now()) return {}
		const side = requestedSide ?? ((probability(focusGame.home_win_prob) ?? 0) >= (probability(focusGame.away_win_prob) ?? 0) ? 'home' : 'away')
		return { [focusGame.id]: side }
	  })
	  setBuilderOpen(parlayMode)
	  setLoading(false)
	}

	load()
	return () => { active = false }
  }, [userId, requestedSeason, requestedWeek, requestedGame, parlayMode, requestedSide])

  function navigateToWeek(nextWeek: number) {
	if (seasonId == null) return
	router.push(`/bets?season=${seasonId}&week=${nextWeek}`)
  }

  function goBack() {
	if (window.history.length > 1) router.back()
	else router.push('/leagues')
  }

  function addToParlay(gameId: number, side: Side) {
	setDraft((current) => ({ ...current, [gameId]: side }))
	setBuilderOpen(true)
	requestAnimationFrame(() => parlayBuilderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  async function loadMyPicks(gameIds: number[]): Promise<ParlayDraft | null> {
	if (!useMyPicks || !userId || !pickScope || gameIds.length === 0) return {}
	if (!pickScope.share_picks && !pickScope.last_league_id) return {}

	const pickQuery = supabase.from('picks').select('game_id, picked')
	  .eq('user_id', userId).in('game_id', gameIds)
	const { data, error: pickError } = pickScope.share_picks
	  ? await pickQuery.is('league_id', null)
	  : await pickQuery.eq('league_id', pickScope.last_league_id as string)
	if (pickError) {
	  setError(`Could not load your picks: ${pickError.message}`)
	  return null
	}

	const picks: ParlayDraft = {}
	for (const pick of (data ?? []) as { game_id: number; picked: Side | null }[]) {
	  if (pick.picked === 'home' || pick.picked === 'away') picks[pick.game_id] = pick.picked
	}
	return picks
  }

  async function addGameToParlay(gameId: number, fallbackSide: Side) {
	const picks = await loadMyPicks([gameId])
	if (!picks) return
	setError('')
	setDraft((current) => ({ ...current, [gameId]: picks[gameId] ?? fallbackSide }))
  }

  async function addAllGames(defaultLegs: ParlayDraft) {
	const picks = await loadMyPicks(Object.keys(defaultLegs).map(Number))
	if (!picks) return
	setError('')
	setDraft({ ...defaultLegs, ...picks })
  }

  const isUpcomingWeek = weekGames.some((game) => new Date(game.kickoff_at).getTime() > now)
  const visibleGames = isUpcomingWeek
	? weekGames
	: weekGames.filter((game) => betting.bets[game.id]
	  || betting.parlays.some((parlay) => parlay.legs.some((leg) => leg.game_id === game.id)))

  return (
	<main className={s.page}>
	  <div className={`${s.card} ${s.cardWide}`}>
		<div className={s.left}>
		  <button type="button" className={s.back}
			style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}
			onClick={goBack}>← Back</button>
		</div>
		<h1 className={s.title}>My bets</h1>
		<p className={s.subtitle} style={{ marginBottom: 16 }}>
		  Manage single-game bets, build parlays, and review results by week.
		</p>

		{error && <div className={s.error}>{error}</div>}
		<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14, padding: '10px 12px', borderRadius: 10, background: '#fffaf0', border: '1px solid #f0e2b0' }}>
		  <span style={{ fontSize: 13, fontWeight: 700 }}>Available tokens</span>
		  <span style={{ fontWeight: 800 }}>{betting.tokens?.available.toLocaleString() ?? 'Loading...'}</span>
		</div>

		<div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
		  <label style={{ flex: '1 1 150px', textAlign: 'left', fontSize: 12, fontWeight: 700 }}>
			Season
			<select className={s.select} value={seasonId ?? ''} onChange={(e) => {
			  const nextSeason = Number(e.target.value)
			  if (Number.isInteger(nextSeason)) router.push(`/bets?season=${nextSeason}`)
			}}>
			  {seasons.map((season) => <option key={season.id} value={season.id}>{season.startYear == null ? `Season ${season.id}` : `${season.startYear} - ${season.startYear + 1}`}{season.is_active ? ' · active' : ''}</option>)}
			</select>
		  </label>
		  <label style={{ flex: '1 1 150px', textAlign: 'left', fontSize: 12, fontWeight: 700 }}>
			Week history
			<select className={s.select} value={week ?? ''} onChange={(e) => navigateToWeek(Number(e.target.value))}>
			  {Array.from(new Set(games.map((game) => game.week))).sort((a, b) => b - a)
				.map((weekNumber) => <option key={weekNumber} value={weekNumber}>Week {weekNumber}{weekNumber === week ? ' · selected' : ''}</option>)}
			</select>
		  </label>
		</div>

		{loading ? <p className={s.hint}>Loading bets...</p> : week == null ? (
		  <p className={s.hint}>There are no games in this season yet.</p>
		) : (
		  <>
			<div ref={parlayBuilderRef} style={{ scrollMarginTop: 16 }}>
			  <ParlayBuilder
				games={weekGames} betting={betting} now={now} selected={draft} expanded={builderOpen} useMyPicks={useMyPicks}
				onToggle={() => setBuilderOpen((open) => !open)}
				onAddGame={addGameToParlay}
				onRemoveGame={(gameId) => setDraft((current) => { const next = { ...current }; delete next[gameId]; return next })}
				onSelectSide={(gameId, side) => setDraft((current) => ({ ...current, [gameId]: side }))}
				onAddAll={addAllGames}
				onClear={() => setDraft({})}
			  />
			</div>

			<h2 className={s.sectionTitle} style={{ marginTop: 20 }}>Week {week} bets</h2>
			{visibleGames.length === 0 ? (
			  <p className={s.hint}>No bets or parlays were placed this week.</p>
			) : (
			  <div className={s.list}>
				{visibleGames.map((game) => (
				  <div key={game.id} className={s.game} style={game.id === requestedGame ? { borderColor: '#16a34a', boxShadow: '0 0 0 2px rgba(22,163,74,0.12)' } : undefined}>
					<div className={s.gameTime}>{gameTime(game.kickoff_at)}</div>
					<div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginTop: 5, fontSize: 13 }}>
					  <span>{game.away_team} ({oddsLabel(game.away_win_prob, oddsDecimals)})</span>
					  <span style={{ opacity: 0.6 }}>at</span>
					  <span>{game.home_team} ({oddsLabel(game.home_win_prob, oddsDecimals)})</span>
					</div>
					<BetPanel
					  game={game} betting={betting} now={now}
					  initialOpen={game.id === requestedGame && !parlayMode}
					  onAddToParlay={addToParlay}
					/>
				  </div>
				))}
			  </div>
			)}
		  </>
		)}
	  </div>
	</main>
  )
}

export default function MyBetsPage() {
  return (
	<Suspense fallback={<main className="tc-page"><p className="tc-hint">Loading bets...</p></main>}>
	  <BetsView />
	</Suspense>
  )
}
