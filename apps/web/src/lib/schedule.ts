export type Repeat = 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'custom';
export interface Schedule {
  repeat: Repeat;
  time: string;
  day: string;
  cron: string;
}
const pad = (n: string) => n.padStart(2, '0');

export function toCron({ repeat, time, day, cron }: Schedule) {
  if (repeat === 'custom') return cron.trim();
  if (repeat === 'hourly') return '0 * * * *';
  const [hour = '9', minute = '0'] = time.split(':');
  const days = { daily: '*', weekdays: '1-5', weekly: day }[repeat];
  return `${Number(minute)} ${Number(hour)} * * ${days}`;
}
// The opposite, to describe a saved schedule in words. Unknown patterns stay as they are.
export function fromCron(cron: string): Schedule {
  const base = { time: '09:00', day: '1', cron };
  if (cron === '0 * * * *') return { ...base, repeat: 'hourly' };
  const [, minute, hour, day] = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/.exec(cron) ?? [];
  if (!minute || !hour || !day) return { ...base, repeat: 'custom' };
  const time = `${pad(hour)}:${pad(minute)}`;
  if (day === '*') return { ...base, time, repeat: 'daily' };
  return day === '1-5'
    ? { ...base, time, repeat: 'weekdays' }
    : { ...base, time, day, repeat: 'weekly' };
}
// 2023-01-01 was a Sunday, which is day 0 in cron.
export const dayName = (day: string, lang: string) =>
  new Date(2023, 0, 1 + Number(day)).toLocaleDateString(lang, { weekday: 'long' });
