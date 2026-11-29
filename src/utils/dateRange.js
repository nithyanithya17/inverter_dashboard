// Date inputs are plain "YYYY-MM-DD" strings in the user's local time zone.
export function toRangeIso(startDate, endDate) {
  return {
    start: startDate ? new Date(`${startDate}T00:00:00`).toISOString() : undefined,
    end: endDate ? new Date(`${endDate}T23:59:59.999`).toISOString() : undefined,
  }
}

export function validateRange(startDate, endDate) {
  if (startDate && endDate && startDate > endDate) return 'The start date must not be after the end date.'
  return null
}
