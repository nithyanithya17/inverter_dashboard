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

// DateTime inputs ("YYYY-MM-DDTHH:mm" or "YYYY-MM-DD") in the user's local time zone.
export function toDateTimeRangeIso(startInput, endInput) {
  const parseBound = (val, isEnd) => {
    if (!val) return undefined
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      return new Date(`${val}T${isEnd ? '23:59:59.999' : '00:00:00'}`).toISOString()
    }
    const parsed = new Date(isEnd && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(val) ? `${val}:59.999` : val)
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
  }
  return {
    start: parseBound(startInput, false),
    end: parseBound(endInput, true),
  }
}

export function validateDateTimeRange(startInput, endInput) {
  if (!startInput || !endInput) return null
  const { start, end } = toDateTimeRangeIso(startInput, endInput)
  if (!start || !end) return 'Enter a valid start and end date/time.'
  if (new Date(start) > new Date(end)) return 'The start date/time must not be after the end date/time.'
  return null
}

export function toLocalDateTimeInput(isoOrDate) {
  if (!isoOrDate) return ''
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

