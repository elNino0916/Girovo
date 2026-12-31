// The years of the copyright notice in Über Girovo: the year Girovo first
// came out, and from the year after it on, up to the year this copy was
// built ("2026 - 2027"). The build's year, not today's (owner, 2026-12-29):
// a copy from 2026 that is still in use in 2028 has nothing from 2028 in it.
//
// Pure: no path aliases.

/** The year of Girovo's first release. */
export const FIRST_YEAR = 2026;

/** "2026", or "2026 - 2027" for a copy built in a later year. Anything else than a later year reads as the first. */
export function copyrightYears(buildYear: unknown, first = FIRST_YEAR): string {
  const year = Number(buildYear);
  return Number.isInteger(year) && year > first && year < 10000 ? `${first} - ${year}` : String(first);
}

/** This copy's years (next.config.ts sets the year at build time). */
export const COPYRIGHT_YEARS = copyrightYears(process.env.NEXT_PUBLIC_BUILD_YEAR);
