// Plant Operations: the sums and rules shared by the page and the shift entry popup

export const SHIFTS = [
  { key: 'day', label: 'Day Shift', time: '06:00 AM – 06:00 PM' },
  { key: 'night', label: 'Night Shift', time: '06:00 PM – 06:00 AM' }
];
export const shiftLabel = (key) => SHIFTS.find((item) => item.key === key)?.label || '-';

export const MAX_SCHEDULED = 12;

export const DOWNTIME = [
  { key: 'mechanicalDowntime', label: 'Mechanical Downtime', short: 'Mechanical', color: '#e11d48' },
  { key: 'electricalDowntime', label: 'Electrical Trip Losses', short: 'Electrical', color: '#f59e0b' },
  { key: 'noFeedHours', label: 'No-Feed / Idle Hours', short: 'No-Feed', color: '#6366f1' },
  { key: 'otherDowntime', label: 'Other Downtime', short: 'Other', color: '#64748b' }
];

export const num = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};
export const round = (value, places = 2) => Math.round(num(value) * 10 ** places) / 10 ** places;

export const fmtHours = (value) => `${num(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })} hr`;
export const fmtTons = (value) => `${num(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })} MT`;
export const fmtTph = (value) => num(value).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const fmtPct = (value) => (value === null || value === undefined ? '-' : `${num(value).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`);

// The entry's own calendar day: the server keeps it at midnight UTC, so the first 10 characters are the day
export const dayKeyOf = (entry) => String(entry.shiftDate || '').slice(0, 10);
export const monthKeyOf = (entry) => dayKeyOf(entry).slice(0, 7);

const pad = (value) => String(value).padStart(2, '0');
export const toKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const todayKey = () => toKey(new Date());

export const formatDay = (key) => {
  const [year, month, day] = String(key || '').split('-').map(Number);
  if (!year || !month || !day) return '-';
  return new Date(year, month - 1, day).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
export const formatShortDay = (key) => {
  const [year, month, day] = String(key || '').split('-').map(Number);
  if (!year || !month || !day) return '';
  return new Date(year, month - 1, day).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};
export const formatMonth = (key) => {
  const [year, month] = String(key || '').split('-').map(Number);
  if (!year || !month) return '-';
  return new Date(year, month - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
};

// What the form's values add up to: total downtime, unaccounted hours (may be negative while the form is wrong) and production
export const workOut = (values) => {
  const scheduled = num(values.scheduledHours);
  const operating = num(values.operatingHours);
  const downtime = DOWNTIME.reduce((sum, item) => sum + num(values[item.key]), 0);
  const unaccounted = round(scheduled - operating - downtime);
  return {
    scheduled,
    operating,
    downtime: round(downtime),
    unaccounted,
    production: round(operating * num(values.tph), 3),
    utilization: scheduled > 0 ? (operating / scheduled) * 100 : null
  };
};

// The form's problems, in the order the server checks them; empty when it can be saved
export const formErrors = (values) => {
  const errors = [];
  const scheduled = num(values.scheduledHours);
  if (!(scheduled > 0)) errors.push('Scheduled hours must be more than 0');
  if (scheduled > MAX_SCHEDULED) errors.push(`A shift is ${MAX_SCHEDULED} hours: scheduled hours cannot be more`);
  ['operatingHours', ...DOWNTIME.map((item) => item.key), 'tph'].forEach((key) => {
    if (num(values[key]) < 0) errors.push(`${key === 'tph' ? 'Crusher TPH' : key === 'operatingHours' ? 'Operating hours' : DOWNTIME.find((item) => item.key === key).label} cannot be negative`);
  });
  if (num(values.operatingHours) > scheduled) errors.push('Operating hours cannot be more than the scheduled hours');
  const { unaccounted } = workOut(values);
  if (unaccounted < -0.001) errors.push(`Operating hours + downtime are ${round(-unaccounted)} hr more than the scheduled hours`);
  return errors;
};

/**
 * Totals of a set of shift entries. Average TPH is production / operating hours (not the average of the TPH entered);
 * utilization is operating / scheduled hours.
 */
export const summarize = (entries) => {
  const total = {
    shifts: entries.length,
    scheduled: 0,
    operating: 0,
    mechanicalDowntime: 0,
    electricalDowntime: 0,
    noFeedHours: 0,
    otherDowntime: 0,
    downtime: 0,
    unaccounted: 0,
    production: 0
  };
  entries.forEach((entry) => {
    total.scheduled += num(entry.scheduledHours);
    total.operating += num(entry.operatingHours);
    DOWNTIME.forEach((item) => { total[item.key] += num(entry[item.key]); });
    total.unaccounted += num(entry.unaccountedHours);
    total.production += num(entry.production);
  });
  total.downtime = DOWNTIME.reduce((sum, item) => sum + total[item.key], 0);
  Object.keys(total).forEach((key) => { if (key !== 'shifts') total[key] = round(total[key], key === 'production' ? 3 : 2); });
  total.avgTph = total.operating > 0 ? round(total.production / total.operating) : 0;
  total.utilization = total.scheduled > 0 ? round((total.operating / total.scheduled) * 100, 1) : null;
  return total;
};

// Entries grouped by a key (day or month), oldest first, each with its totals and its shifts
export const groupBy = (entries, keyOf) => {
  const groups = new Map();
  entries.forEach((entry) => {
    const key = keyOf(entry);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  });
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, list]) => ({
      key,
      entries: [...list].sort((a, b) => (a.shift === b.shift ? 0 : a.shift === 'day' ? -1 : 1)),
      days: new Set(list.map(dayKeyOf)).size,
      ...summarize(list)
    }));
};
