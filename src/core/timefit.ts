// Time fit: skip candidates that do not fit the time I actually have (PRD 6.3).
//
// When the available time is unknown we do not filter at all. When filtering would remove every
// candidate we fall back to the unfiltered list, because returning nothing would silently drop a
// whole step of the decision chain.

export function applyTimeFit<T extends { estMinutes: number | null }>(
  candidates: T[],
  availableMinutes: number | null
): T[] {
  if (availableMinutes === null || candidates.length === 0) return candidates

  const fits = candidates.filter(
    (candidate) => candidate.estMinutes === null || candidate.estMinutes <= availableMinutes
  )

  return fits.length > 0 ? fits : candidates
}
