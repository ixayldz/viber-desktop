import { expect, it } from 'vitest';
import { dayName, fromCron, toCron } from '../src/lib/schedule.js';

it('turns choices into cron and back', () => {
  for (const cron of ['0 * * * *', '30 8 * * *', '5 23 * * 1-5', '0 9 * * 0'])
    expect(toCron(fromCron(cron))).toBe(cron);
  expect(fromCron('30 8 * * 1-5')).toMatchObject({ repeat: 'weekdays', time: '08:30' });
  expect(fromCron('*/5 * * * *')).toMatchObject({ repeat: 'custom', cron: '*/5 * * * *' });
  expect(toCron({ repeat: 'custom', time: '', day: '', cron: ' */5 * * * * ' })).toBe(
    '*/5 * * * *',
  );
  expect([dayName('0', 'en'), dayName('5', 'tr')]).toEqual(['Sunday', 'Cuma']);
});
