/** Date and time where the restaurant is, not where the browser is. */
export const formatTime = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleString('en-US', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
