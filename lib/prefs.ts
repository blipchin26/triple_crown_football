import { useSyncExternalStore } from 'react'

// Small helpers shared by the settings page and anything that shows a time.
// The time zone and odds precision preferences are mirrored into localStorage by PrefsApplier.

const DEFAULT_ODDS_DECIMAL_PLACES = 2

function readOddsDecimalPlaces() {
  try {
    const value = Number(localStorage.getItem('tc_odds_decimal_places'))
    return Number.isInteger(value) && value >= 2 && value <= 4 ? value : DEFAULT_ODDS_DECIMAL_PLACES
  } catch {
    return DEFAULT_ODDS_DECIMAL_PLACES
  }
}

function subscribeOddsDecimalPlaces(onChange: () => void) {
  window.addEventListener('tc-odds-decimals-changed', onChange)
  return () => window.removeEventListener('tc-odds-decimals-changed', onChange)
}

export function useOddsDecimalPlaces() {
  return useSyncExternalStore(subscribeOddsDecimalPlaces, readOddsDecimalPlaces, () => DEFAULT_ODDS_DECIMAL_PLACES)
}

function readUseMyPicks() {
  try { return localStorage.getItem('tc_use_my_picks') !== 'false' } catch { return true }
}

function subscribeUseMyPicks(onChange: () => void) {
  window.addEventListener('tc-use-my-picks-changed', onChange)
  return () => window.removeEventListener('tc-use-my-picks-changed', onChange)
}

export function useUseMyPicks() {
  return useSyncExternalStore(subscribeUseMyPicks, readUseMyPicks, () => true)
}

export const TEAMS = [
  '49ers', 'Bears', 'Bengals', 'Bills', 'Broncos', 'Browns', 'Buccaneers', 'Cardinals', 'Chargers',
  'Chiefs', 'Colts', 'Commanders', 'Cowboys', 'Dolphins', 'Eagles', 'Falcons', 'Giants', 'Jaguars',
  'Jets', 'Lions', 'Packers', 'Panthers', 'Patriots', 'Raiders', 'Rams', 'Ravens', 'Saints',
  'Seahawks', 'Steelers', 'Texans', 'Titans', 'Vikings',
]

export const TIME_ZONES = [
  { value: '', label: 'Automatic (this device)' },
  { value: 'America/New_York', label: 'Eastern' },
  { value: 'America/Chicago', label: 'Central' },
  { value: 'America/Denver', label: 'Mountain' },
  { value: 'America/Phoenix', label: 'Arizona' },
  { value: 'America/Los_Angeles', label: 'Pacific' },
  { value: 'America/Anchorage', label: 'Alaska' },
  { value: 'Pacific/Honolulu', label: 'Hawaii' },
  { value: 'Europe/London', label: 'London' },
  { value: 'Europe/Paris', label: 'Central Europe' },
]

export function userTimeZone(): string | undefined {
  try { return localStorage.getItem('tc_tz') || undefined } catch { return undefined }
}

// Use this anywhere a kickoff time is shown, e.g. in the week page's fmt():
//   return fmtKickoff(iso)
export function fmtKickoff(iso: string): string {
  return new Date(iso).toLocaleString([], {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: userTimeZone(), timeZoneName: 'short',
  })
}