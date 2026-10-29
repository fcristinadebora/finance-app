import { format } from 'date-fns'

/** Format a Date as a local "YYYY-MM-DD" string (toISOString would use UTC and can shift the day). */
export function toISODate(d: Date): string {
  return format(d, 'yyyy-MM-dd')
}

/** Today's local date as "YYYY-MM-DD". */
export const todayISO = () => toISODate(new Date())
