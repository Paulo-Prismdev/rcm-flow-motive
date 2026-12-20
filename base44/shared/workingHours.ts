// 48-hour update timers count working hours only: Saturdays and Sundays
// (UK time) don't count. An update on Friday at 15:55 is due on Tuesday at
// 15:55; one logged at the weekend counts from Monday 00:00.
const HOUR = 3600 * 1000;
const londonDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short' });
export const isWeekendUK = (d: Date) => {
  const day = londonDay.format(d);
  return day === 'Sat' || day === 'Sun';
};
export function addWorkingHours(from: Date | string | number, hours = 48) {
  let t = new Date(from).getTime();
  let left = hours;
  let guard = 0;
  while (left > 0 && guard++ < 24 * 60) {
    t += HOUR;
    if (!isWeekendUK(new Date(t - HOUR / 2))) left -= 1;
  }
  return new Date(t);
}
export const timerDueFrom = (from: Date | string | number) => addWorkingHours(from, 48);
