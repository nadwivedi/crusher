import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  Activity, CalendarDays, CheckCircle2, Clock, Download, Factory, FileText, Gauge, Hourglass, Inbox, Moon, Pencil, Plus,
  RefreshCw, Sun, Timer, Trash2, TrendingUp, Wrench
} from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis
} from 'recharts';
import apiClient from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { canAddEntries, canDeleteEntries, canEditEntry } from '../utils/staffAccess';
import { downloadExcel } from '../utils/excelExport';
import { downloadPdf } from '../utils/pdfExport';
import StatCard from '../components/StatCard';
import Segmented from '../components/Segmented';
import CustomRangePopup, { CustomRangeButton } from '../components/CustomRangePopup';
import PlantShiftPopup from '../components/PlantShiftPopup';
import {
  DOWNTIME, SHIFTS, dayKeyOf, fmtHours, fmtPct, fmtTons, fmtTph, formatDay, formatMonth, formatShortDay, groupBy, monthKeyOf,
  num, round, shiftLabel, summarize, toKey, todayKey
} from '../utils/plantOps';

const TOAST_OPTIONS = { position: 'top-right', autoClose: 2200 };
const AXIS_TICK = { fontSize: 11, fill: '#64748b' };
const TOOLTIP_STYLE = { borderRadius: 12, border: '1px solid #e2e8f0', boxShadow: '0 10px 25px -12px rgba(15,23,42,0.25)', fontSize: 12 };
const COLOR = { day: '#f59e0b', night: '#4f46e5', production: '#059669', tph: '#2563eb', utilization: '#0d9488', cumulative: '#7c3aed' };

const PERIODS = [
  { key: 'month', label: 'This Month', shortLabel: 'Month' },
  { key: 'lastMonth', label: 'Last Month', shortLabel: 'Last Mon' },
  { key: 'last30', label: 'Last 30 Days', shortLabel: '30 Days' },
  { key: 'fy', label: 'This FY', shortLabel: 'FY' },
  { key: 'all', label: 'Lifetime' },
  { key: 'custom', label: 'Custom' }
];

const REPORTS = [
  { key: 'daily', label: 'Daily Operational', shortLabel: 'Daily' },
  { key: 'shift', label: 'Shift-wise', shortLabel: 'Shift' },
  { key: 'monthly', label: 'Monthly Production', shortLabel: 'Monthly' },
  { key: 'downtime', label: 'Downtime Analysis', shortLabel: 'Downtime' },
  { key: 'tph', label: 'TPH Trend', shortLabel: 'TPH' },
  { key: 'utilization', label: 'Utilization Trend', shortLabel: 'Utilization' },
  { key: 'lifetime', label: 'Lifetime Hours', shortLabel: 'Lifetime' }
];

// from / to (yyyy-mm-dd) of a period; '' for no limit
const rangeOf = (key, custom) => {
  const today = new Date();
  const y = today.getFullYear();
  const m = today.getMonth();
  if (key === 'month') return { from: toKey(new Date(y, m, 1)), to: toKey(today) };
  if (key === 'lastMonth') return { from: toKey(new Date(y, m - 1, 1)), to: toKey(new Date(y, m, 0)) };
  if (key === 'last30') return { from: toKey(new Date(y, m, today.getDate() - 29)), to: toKey(today) };
  if (key === 'fy') return { from: toKey(new Date(m >= 3 ? y : y - 1, 3, 1)), to: toKey(today) };
  if (key === 'custom') return custom;
  return { from: '', to: '' };
};

// Columns: shown on screen and written to Excel / PDF the same way
const hoursCol = (key, header, value, extra = {}) => ({ key, header, type: 'number', format: '#,##0.00', width: 12, value, show: (v) => fmtHours(v), ...extra });
const tonsCol = (key, header, value) => ({ key, header, type: 'number', format: '#,##0.00', width: 14, value, show: (v) => fmtTons(v), strong: true });
const tphCol = (key, header, value) => ({ key, header, type: 'number', format: '#,##0.00', width: 11, value, show: (v) => (num(v) ? fmtTph(v) : '-') });
const pctCol = (key, header, value) => ({ key, header, type: 'number', format: '0.0', width: 12, value, show: (v) => fmtPct(v) });
const textCol = (key, header, value, width = 14) => ({ key, header, type: 'text', width, value, show: (v) => v || '-' });

const downtimeCols = (pick = (row) => row) => [
  ...DOWNTIME.map((item) => hoursCol(item.key, item.short, (row) => pick(row)[item.key])),
  hoursCol('downtime', 'Total Down', (row) => pick(row).downtime, { tone: 'text-rose-700' }),
  hoursCol('unaccounted', 'Unaccounted', (row) => pick(row).unaccounted ?? pick(row).unaccountedHours)
];

// The totals row of a set of grouped rows, in the columns' keys
const totalsFrom = (sum, extra = {}) => ({
  scheduled: sum.scheduled,
  operating: sum.operating,
  ...Object.fromEntries(DOWNTIME.map((item) => [item.key, sum[item.key]])),
  downtime: sum.downtime,
  unaccounted: sum.unaccounted,
  production: sum.production,
  avgTph: sum.avgTph,
  utilization: sum.utilization,
  ...extra
});

function EmptyState({ title, hint }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Inbox size={22} /></span>
      <p className="text-sm font-semibold text-slate-800">{title}</p>
      {hint && <p className="max-w-md text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function ChartPanel({ title, hint, children }) {
  return (
    <div className="panel p-3 md:p-4">
      <h3 className="text-sm font-bold text-slate-900">{title}</h3>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
      <div className="mt-3 h-[240px]">
        <ResponsiveContainer width="100%" height="100%">{children}</ResponsiveContainer>
      </div>
    </div>
  );
}

export default function PlantOperations() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [popup, setPopup] = useState(null);
  const [periodKey, setPeriodKey] = useState('month');
  const [custom, setCustom] = useState(() => rangeOf('month'));
  const [showRange, setShowRange] = useState(false);
  const [reportKey, setReportKey] = useState('daily');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await apiClient.get('/plant-shifts');
      setEntries(Array.isArray(response?.data) ? response.data : []);
    } catch (err) {
      setError((typeof err === 'string' ? err : err?.message) || 'Failed to load plant shifts');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.defaultPrevented || event.key !== 'Escape' || popup || showRange) return;
      navigate('/');
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigate, popup, showRange]);

  const today = todayKey();
  const monthKey = today.slice(0, 7);

  // Dashboard: today, this month and lifetime
  const stats = useMemo(() => {
    const todays = entries.filter((entry) => dayKeyOf(entry) === today);
    const months = entries.filter((entry) => monthKeyOf(entry) === monthKey);
    const firstDay = entries.reduce((min, entry) => (!min || dayKeyOf(entry) < min ? dayKeyOf(entry) : min), '');
    return {
      today: summarize(todays),
      todayShifts: new Map(todays.map((entry) => [entry.shift, entry])),
      month: summarize(months),
      monthDays: new Set(months.map(dayKeyOf)).size,
      lifetime: summarize(entries),
      firstDay
    };
  }, [entries, today, monthKey]);

  const range = rangeOf(periodKey, custom);
  const inRange = useMemo(() => entries.filter((entry) => {
    const key = dayKeyOf(entry);
    return (!range.from || key >= range.from) && (!range.to || key <= range.to);
  }), [entries, range.from, range.to]);
  const rangeSum = useMemo(() => summarize(inRange), [inRange]);
  const days = useMemo(() => groupBy(inRange, dayKeyOf), [inRange]);
  const months = useMemo(() => groupBy(inRange, monthKeyOf), [inRange]);
  const rangeLabel = periodKey === 'all'
    ? 'Lifetime'
    : range.from === range.to ? formatDay(range.from) : `${formatDay(range.from)} to ${formatDay(range.to)}`;

  // Each report: its columns, rows (newest first for the day / shift reports) and totals
  const report = useMemo(() => {
    const dayCols = (label = 'Date') => [{ ...textCol('date', label, (row) => row.key), type: 'date', show: (v) => formatDay(v) }];
    if (reportKey === 'daily') {
      return {
        title: 'Daily Operational Report',
        columns: [
          ...dayCols(),
          textCol('shifts', 'Shifts', (row) => row.entries.map((entry) => (entry.shift === 'day' ? 'Day' : 'Night')).join(' + '), 12),
          hoursCol('scheduled', 'Scheduled', (row) => row.scheduled),
          hoursCol('operating', 'Operating', (row) => row.operating, { strong: true }),
          ...downtimeCols(),
          tonsCol('production', 'Production', (row) => row.production),
          tphCol('avgTph', 'Avg TPH', (row) => row.avgTph),
          pctCol('utilization', 'Utilization %', (row) => row.utilization)
        ],
        rows: [...days].reverse(),
        totals: totalsFrom(rangeSum),
        expandable: true
      };
    }
    if (reportKey === 'shift') {
      const shiftRows = [...inRange]
        .map((entry) => ({ ...entry, key: dayKeyOf(entry), downtime: round(DOWNTIME.reduce((sum, item) => sum + num(entry[item.key]), 0)), unaccounted: entry.unaccountedHours }))
        .sort((a, b) => b.key.localeCompare(a.key) || (a.shift === 'day' ? 1 : -1));
      return {
        title: 'Shift-wise Performance Report',
        columns: [
          ...dayCols(),
          textCol('shift', 'Shift', (row) => shiftLabel(row.shift), 12),
          hoursCol('scheduled', 'Scheduled', (row) => row.scheduledHours),
          hoursCol('operating', 'Operating', (row) => row.operatingHours, { strong: true }),
          ...downtimeCols(),
          tphCol('tph', 'TPH', (row) => row.tph),
          tonsCol('production', 'Production', (row) => row.production),
          pctCol('utilization', 'Utilization %', (row) => (num(row.scheduledHours) ? round((num(row.operatingHours) / num(row.scheduledHours)) * 100, 1) : null)),
          { ...textCol('notes', 'Notes', (row) => row.notes, 24), pdf: false }
        ],
        rows: shiftRows,
        totals: totalsFrom(rangeSum, { tph: rangeSum.avgTph }),
        actions: true
      };
    }
    const monthCol = { ...textCol('month', 'Month', (row) => formatMonth(row.key), 12) };
    if (reportKey === 'monthly') {
      return {
        title: 'Monthly Production Report',
        columns: [
          monthCol,
          { key: 'days', header: 'Days', type: 'number', format: '#,##0', width: 8, value: (row) => row.days, show: (v) => v },
          { key: 'shifts', header: 'Shifts', type: 'number', format: '#,##0', width: 8, value: (row) => row.shifts, show: (v) => v },
          hoursCol('scheduled', 'Scheduled', (row) => row.scheduled),
          hoursCol('operating', 'Operating', (row) => row.operating, { strong: true }),
          hoursCol('downtime', 'Downtime', (row) => row.downtime, { tone: 'text-rose-700' }),
          tonsCol('production', 'Production', (row) => row.production),
          tphCol('avgTph', 'Avg TPH', (row) => row.avgTph),
          pctCol('utilization', 'Utilization %', (row) => row.utilization)
        ],
        rows: months,
        totals: totalsFrom(rangeSum, { days: new Set(inRange.map(dayKeyOf)).size, shifts: rangeSum.shifts })
      };
    }
    if (reportKey === 'downtime') {
      const share = (row) => (row.scheduled > 0 ? round((row.downtime / row.scheduled) * 100, 1) : null);
      return {
        title: 'Monthly Downtime Analysis',
        columns: [
          monthCol,
          hoursCol('scheduled', 'Scheduled', (row) => row.scheduled),
          ...downtimeCols(),
          pctCol('downShare', 'Downtime %', share)
        ],
        rows: months,
        totals: totalsFrom(rangeSum, { downShare: share(rangeSum) })
      };
    }
    if (reportKey === 'tph') {
      const tphOf = (row, shift) => {
        const entry = row.entries.find((item) => item.shift === shift);
        return entry ? num(entry.tph) : null;
      };
      return {
        title: 'Crusher TPH Trend',
        columns: [
          ...dayCols(),
          hoursCol('operating', 'Operating', (row) => row.operating),
          tonsCol('production', 'Production', (row) => row.production),
          tphCol('dayTph', 'Day TPH', (row) => tphOf(row, 'day')),
          tphCol('nightTph', 'Night TPH', (row) => tphOf(row, 'night')),
          { ...tphCol('avgTph', 'Avg TPH', (row) => row.avgTph), strong: true }
        ],
        rows: days,
        totals: totalsFrom(rangeSum)
      };
    }
    if (reportKey === 'utilization') {
      return {
        title: 'Plant Utilization Trend',
        columns: [
          ...dayCols(),
          hoursCol('scheduled', 'Scheduled', (row) => row.scheduled),
          hoursCol('operating', 'Operating', (row) => row.operating),
          hoursCol('downtime', 'Downtime', (row) => row.downtime, { tone: 'text-rose-700' }),
          hoursCol('unaccounted', 'Unaccounted', (row) => row.unaccounted),
          { ...pctCol('utilization', 'Utilization %', (row) => row.utilization), strong: true }
        ],
        rows: days,
        totals: totalsFrom(rangeSum)
      };
    }
    // Lifetime: every month since the first entry, with running totals (the period filter does not apply)
    let hours = 0;
    let tons = 0;
    const lifetimeRows = groupBy(entries, monthKeyOf).map((row) => {
      hours = round(hours + row.operating);
      tons = round(tons + row.production, 3);
      return { ...row, cumulativeHours: hours, cumulativeProduction: tons };
    });
    return {
      title: 'Lifetime Operating Hours Report',
      lifetime: true,
      columns: [
        monthCol,
        { key: 'shifts', header: 'Shifts', type: 'number', format: '#,##0', width: 8, value: (row) => row.shifts, show: (v) => v },
        hoursCol('operating', 'Operating', (row) => row.operating),
        { ...hoursCol('cumulativeHours', 'Lifetime Hours', (row) => row.cumulativeHours), strong: true },
        tonsCol('production', 'Production', (row) => row.production),
        { ...tonsCol('cumulativeProduction', 'Lifetime Production', (row) => row.cumulativeProduction), width: 18 },
        tphCol('avgTph', 'Avg TPH', (row) => row.avgTph),
        pctCol('utilization', 'Utilization %', (row) => row.utilization)
      ],
      rows: lifetimeRows,
      totals: { shifts: stats.lifetime.shifts, operating: stats.lifetime.operating, cumulativeHours: stats.lifetime.operating, production: stats.lifetime.production, cumulativeProduction: stats.lifetime.production, avgTph: stats.lifetime.avgTph, utilization: stats.lifetime.utilization }
    };
  }, [reportKey, days, months, inRange, rangeSum, entries, stats.lifetime]);

  // Chart points, oldest first
  const dayPoints = useMemo(() => days.map((row) => {
    const byShift = Object.fromEntries(row.entries.map((entry) => [entry.shift, entry]));
    return {
      label: formatShortDay(row.key),
      day: num(byShift.day?.production),
      night: num(byShift.night?.production),
      avgTph: row.avgTph,
      utilization: row.utilization,
      ...Object.fromEntries(DOWNTIME.map((item) => [item.key, row[item.key]]))
    };
  }), [days]);
  const monthPoints = useMemo(() => months.map((row) => ({ label: formatMonth(row.key), production: row.production, ...Object.fromEntries(DOWNTIME.map((item) => [item.key, row[item.key]])) })), [months]);
  const lifetimePoints = useMemo(() => (report.lifetime ? report.rows.map((row) => ({ label: formatMonth(row.key), hours: row.cumulativeHours, production: row.cumulativeProduction })) : []), [report]);

  const exportLines = () => [
    report.lifetime ? 'Lifetime, every month since the first entry' : `Period: ${rangeLabel}`,
    `Operating ${fmtHours(report.lifetime ? stats.lifetime.operating : rangeSum.operating)} · Production ${fmtTons(report.lifetime ? stats.lifetime.production : rangeSum.production)} · Avg TPH ${fmtTph(report.lifetime ? stats.lifetime.avgTph : rangeSum.avgTph)} · Utilization ${fmtPct(report.lifetime ? stats.lifetime.utilization : rangeSum.utilization)}`
  ];
  const fileName = (ext) => `${report.title} ${report.lifetime ? 'Lifetime' : rangeLabel}.${ext}`;
  // Date columns hold yyyy-mm-dd: a real date in Excel, written out in the PDF
  const localDate = (key) => {
    const [y, m, d] = String(key).split('-').map(Number);
    return new Date(y, m - 1, d);
  };

  const exportExcel = async () => {
    try {
      await downloadExcel({
        fileName: fileName('xlsx'),
        sheet: report.title.slice(0, 30),
        columns: report.columns.map((column) => (column.type === 'date' ? { ...column, value: (row) => localDate(column.value(row)) } : column)),
        rows: report.rows,
        totals: report.totals,
        titleLines: [`${user?.companyName || 'Crusher Plant'} - ${report.title}`, ...exportLines()]
      });
    } catch (err) {
      toast.error(err?.message || 'Could not make the Excel file', TOAST_OPTIONS);
    }
  };

  const exportPdf = async () => {
    try {
      await downloadPdf({
        fileName: fileName('pdf'),
        title: `${user?.companyName || 'Crusher Plant'} - ${report.title}`,
        subtitle: exportLines(),
        columns: report.columns.map((column) => (column.type === 'date' ? { ...column, type: 'text', value: (row) => formatDay(column.value(row)) } : column)),
        rows: report.rows,
        totals: report.totals
      });
    } catch (err) {
      toast.error(err?.message || 'Could not make the PDF', TOAST_OPTIONS);
    }
  };

  const handleDelete = async (entry) => {
    if (!window.confirm(`Delete the ${shiftLabel(entry.shift)} of ${formatDay(dayKeyOf(entry))}?`)) return;
    try {
      await apiClient.delete(`/plant-shifts/${entry._id}`);
      toast.success('Shift deleted', TOAST_OPTIONS);
      loadData();
    } catch (err) {
      toast.error((typeof err === 'string' ? err : err?.message) || 'Could not delete the shift', TOAST_OPTIONS);
    }
  };

  const entryActions = (entry) => (
    <div className="flex justify-end gap-1">
      {/* Staff edit only the entries they added; deleting is for the owner */}
      {canEditEntry(user, entry) && (
        <button type="button" className="icon-btn" title="Edit" aria-label="Edit" onClick={() => setPopup({ editing: entry })}><Pencil size={15} /></button>
      )}
      {canDeleteEntries(user) && (
        <button type="button" className="icon-btn text-rose-600" title="Delete" aria-label="Delete" onClick={() => handleDelete(entry)}><Trash2 size={15} /></button>
      )}
    </div>
  );

  const cell = (column, row) => {
    const value = column.value(row);
    return (
      <td key={column.key} className={`tbl-cell whitespace-nowrap ${column.type === 'number' ? 'text-right' : ''} ${column.strong ? 'font-bold text-slate-900' : ''} ${column.tone || ''}`}>
        {column.key === 'notes'
          ? <div className="max-w-[14rem] truncate text-slate-500" title={value || undefined}>{value || '-'}</div>
          : column.show(value)}
      </td>
    );
  };

  const canAdd = canAddEntries(user);
  const chartEmpty = report.rows.length === 0;

  const charts = (() => {
    if (chartEmpty) return null;
    if (reportKey === 'daily' || reportKey === 'shift') {
      return (
        <div className="grid gap-3 lg:grid-cols-2">
          <ChartPanel title="Production by Day" hint="MT, day and night shift">
            <BarChart data={dayPoints}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={12} />
              <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={48} />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v, n) => [fmtTons(v), n]} />
              <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="day" name="Day Shift" stackId="p" fill={COLOR.day} />
              <Bar dataKey="night" name="Night Shift" stackId="p" fill={COLOR.night} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ChartPanel>
          <ChartPanel title="Downtime by Day" hint="Hours lost, by cause">
            <BarChart data={dayPoints}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={12} />
              <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={36} />
              <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v, n) => [fmtHours(v), n]} />
              <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
              {DOWNTIME.map((item, index) => <Bar key={item.key} dataKey={item.key} name={item.short} stackId="d" fill={item.color} radius={index === DOWNTIME.length - 1 ? [4, 4, 0, 0] : undefined} />)}
            </BarChart>
          </ChartPanel>
        </div>
      );
    }
    if (reportKey === 'monthly') {
      return (
        <ChartPanel title="Production by Month" hint="MT">
          <BarChart data={monthPoints}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={56} />
            <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [fmtTons(v), 'Production']} />
            <Bar dataKey="production" name="Production" fill={COLOR.production} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartPanel>
      );
    }
    if (reportKey === 'downtime') {
      return (
        <ChartPanel title="Downtime by Month" hint="Hours lost, by cause">
          <BarChart data={monthPoints}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={44} />
            <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v, n) => [fmtHours(v), n]} />
            <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
            {DOWNTIME.map((item, index) => <Bar key={item.key} dataKey={item.key} name={item.short} stackId="d" fill={item.color} radius={index === DOWNTIME.length - 1 ? [4, 4, 0, 0] : undefined} />)}
          </BarChart>
        </ChartPanel>
      );
    }
    if (reportKey === 'tph' || reportKey === 'utilization') {
      const isTph = reportKey === 'tph';
      return (
        <ChartPanel title={isTph ? 'Average Crusher TPH by Day' : 'Plant Utilization by Day'} hint={isTph ? 'Production ÷ operating hours' : 'Operating ÷ scheduled hours, %'}>
          <LineChart data={dayPoints}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={12} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={40} domain={isTph ? ['auto', 'auto'] : [0, 100]} />
            <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [isTph ? `${fmtTph(v)} TPH` : fmtPct(v), isTph ? 'Avg TPH' : 'Utilization']} />
            <Line type="monotone" dataKey={isTph ? 'avgTph' : 'utilization'} stroke={isTph ? COLOR.tph : COLOR.utilization} strokeWidth={2.5} dot={{ r: 3 }} />
          </LineChart>
        </ChartPanel>
      );
    }
    return (
      <ChartPanel title="Lifetime Operating Hours" hint="Running total of hours the plant ran">
        <LineChart data={lifetimePoints}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} />
          <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={52} />
          <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => [fmtHours(v), 'Lifetime hours']} />
          <Line type="monotone" dataKey="hours" stroke={COLOR.cumulative} strokeWidth={2.5} dot={{ r: 3 }} />
        </LineChart>
      </ChartPanel>
    );
  })();

  return (
    <div className="page-fade-in space-y-4 px-3 pb-8 pt-4 md:space-y-5 lg:px-6 lg:pt-5">
      {popup && (
        <PlantShiftPopup
          entries={entries}
          editing={popup.editing || null}
          preset={popup.preset}
          onClose={() => setPopup(null)}
          onSaved={() => { setPopup(null); loadData(); }}
        />
      )}
      {showRange && (
        <CustomRangePopup
          from={custom.from}
          to={custom.to}
          onClose={() => setShowRange(false)}
          onApply={(from, to) => { setCustom({ from, to }); setPeriodKey('custom'); setShowRange(false); }}
        />
      )}

      <div className="page-header">
        <div className="min-w-0">
          <h1 className="page-title">Plant Operations</h1>
          <p className="page-subtitle">Daily plant hours, downtime, crusher TPH and production, shift by shift</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="icon-btn" title="Refresh" aria-label="Refresh" onClick={loadData}>
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
          {canAdd && (
            <button type="button" className="btn-primary" onClick={() => setPopup({})}>
              <Plus size={18} /> Add Shift Entry
            </button>
          )}
        </div>
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>}

      {/* Today's two shifts */}
      <section className="panel flex flex-col gap-3 p-3 md:flex-row md:items-center md:justify-between md:p-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Today · {formatDay(today)}</p>
          <p className="text-sm text-slate-600">Day and night shifts add up to the day's summary.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {SHIFTS.map((item) => {
            const entry = stats.todayShifts.get(item.key);
            const Icon = item.key === 'day' ? Sun : Moon;
            return entry ? (
              <button
                key={item.key}
                type="button"
                onClick={() => canEditEntry(user, entry) && setPopup({ editing: entry })}
                className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-left text-sm"
              >
                <Icon size={16} className="text-emerald-600" />
                <span>
                  <span className="flex items-center gap-1 font-semibold text-emerald-800">{item.label} <CheckCircle2 size={14} /></span>
                  <span className="block text-xs text-emerald-700">{fmtHours(entry.operatingHours)} run · {fmtTons(entry.production)}</span>
                </span>
              </button>
            ) : (
              <button
                key={item.key}
                type="button"
                disabled={!canAdd}
                onClick={() => setPopup({ preset: { shiftDate: today, shift: item.key } })}
                className="flex items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white px-3 py-2 text-left text-sm hover:border-primary-400 hover:bg-primary-50 disabled:opacity-60"
              >
                <Icon size={16} className="text-slate-400" />
                <span>
                  <span className="block font-semibold text-slate-700">{item.label}</span>
                  <span className="block text-xs text-slate-500">{canAdd ? 'Not entered · add' : 'Not entered'}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="grid grid-cols-2 gap-2.5 md:gap-4 lg:grid-cols-5">
        <StatCard icon={Clock} tone="blue" label="Today's Operating Hours" value={fmtHours(stats.today.operating)} hint={stats.today.shifts ? `of ${fmtHours(stats.today.scheduled)} scheduled` : 'No shift entered yet'} />
        <StatCard icon={Factory} tone="emerald" label="Today's Production" value={fmtTons(stats.today.production)} />
        <StatCard icon={Gauge} tone="indigo" label="Today's Avg TPH" value={stats.today.operating ? fmtTph(stats.today.avgTph) : '-'} hint="Production ÷ operating hours" />
        <StatCard icon={Activity} tone="teal" label="Today's Utilization" value={fmtPct(stats.today.utilization)} hint="Operating ÷ scheduled" />
        <div className="col-span-2 lg:col-span-1">
          <StatCard icon={Wrench} tone="rose" label="Today's Downtime" value={fmtHours(stats.today.downtime)} hint={stats.today.unaccounted ? `+ ${fmtHours(stats.today.unaccounted)} unaccounted` : undefined} />
        </div>
      </section>

      <section className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 md:gap-4">
        <StatCard icon={CalendarDays} tone="amber" label="Monthly Operating Hours" value={fmtHours(stats.month.operating)} hint={`${formatMonth(monthKey)} · ${stats.monthDays} day${stats.monthDays === 1 ? '' : 's'} · ${fmtPct(stats.month.utilization)} utilization`} />
        <StatCard icon={TrendingUp} tone="emerald" label="Monthly Production" value={fmtTons(stats.month.production)} hint={stats.month.operating ? `Avg ${fmtTph(stats.month.avgTph)} TPH` : formatMonth(monthKey)} />
        <StatCard icon={Hourglass} tone="slate" label="Lifetime Operating Hours" value={fmtHours(stats.lifetime.operating)} hint={stats.firstDay ? `Since ${formatDay(stats.firstDay)} · ${fmtTons(stats.lifetime.production)}` : 'No entries yet'} />
      </section>

      {/* Reports */}
      <section className="panel">
        <div className="panel-header flex flex-col gap-3">
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900"><FileText size={16} /> {report.title}</h2>
              <p className="text-xs text-slate-500">
                {report.lifetime
                  ? 'Every month since the first entry · the period does not apply'
                  : `${rangeLabel} · ${rangeSum.shifts} shift${rangeSum.shifts === 1 ? '' : 's'} · ${fmtHours(rangeSum.operating)} run · ${fmtTons(rangeSum.production)} · ${fmtPct(rangeSum.utilization)} utilization`}
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn-secondary btn-sm" onClick={exportExcel} disabled={!report.rows.length}><Download size={14} /> Excel</button>
              <button type="button" className="btn-secondary btn-sm" onClick={exportPdf} disabled={!report.rows.length}><Download size={14} /> PDF</button>
            </div>
          </div>
          <Segmented options={REPORTS} value={reportKey} onChange={setReportKey} />
          {!report.lifetime && (
            <div className="flex flex-wrap items-center gap-2">
              <Segmented options={PERIODS} value={periodKey} onChange={(key) => (key === 'custom' ? setShowRange(true) : setPeriodKey(key))} />
              {periodKey === 'custom' && <CustomRangeButton from={custom.from} to={custom.to} onClick={() => setShowRange(true)} />}
            </div>
          )}
        </div>

        {/* Downtime split for the period */}
        {!report.lifetime && rangeSum.shifts > 0 && (
          <div className="grid grid-cols-2 gap-2 border-b border-slate-100 px-3 py-3 sm:grid-cols-3 md:px-4 lg:grid-cols-6">
            {[...DOWNTIME.map((item) => ({ label: item.label, value: rangeSum[item.key], color: item.color })), { label: 'Total Downtime', value: rangeSum.downtime, color: '#be123c' }, { label: 'Unaccounted', value: rangeSum.unaccounted, color: '#94a3b8' }].map((item) => (
              <div key={item.label} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />{item.label}</p>
                <p className="text-base font-bold text-slate-900">{fmtHours(item.value)}</p>
                <p className="text-[11px] text-slate-400">{rangeSum.scheduled ? fmtPct(round((item.value / rangeSum.scheduled) * 100, 1)) : '-'} of scheduled</p>
              </div>
            ))}
          </div>
        )}

        {loading && entries.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16">
            <div className="h-9 w-9 animate-spin rounded-full border-4 border-primary-600 border-r-transparent" />
            <p className="text-sm text-slate-400">Loading plant shifts…</p>
          </div>
        ) : report.rows.length === 0 ? (
          <EmptyState
            title={entries.length === 0 ? 'No shift entered yet' : 'No shifts in this period'}
            hint={entries.length === 0 ? 'Use "Add Shift Entry" after each shift: hours run, downtime and crusher TPH.' : 'Pick a longer period.'}
          />
        ) : (
          <div className="space-y-3 p-3 md:p-4">
            {charts}
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[960px] text-left text-sm">
                <thead>
                  <tr>
                    {report.columns.map((column) => (
                      <th key={column.key} className={`tbl-head whitespace-nowrap ${column.type === 'number' ? 'text-right' : ''}`}>{column.header}</th>
                    ))}
                    {(report.actions || report.expandable) && <th className="tbl-head text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row) => (
                    <Fragment key={row._id || row.key}>
                      <tr className={`tbl-row ${report.expandable ? 'bg-slate-50/60 font-semibold' : ''}`}>
                        {report.columns.map((column) => cell(column, row))}
                        {report.actions && <td className="tbl-cell">{entryActions(row)}</td>}
                        {report.expandable && (
                          <td className="tbl-cell text-right">
                            {canAdd && row.entries.length < 2 && (
                              <button
                                type="button"
                                className="btn-secondary btn-sm whitespace-nowrap"
                                onClick={() => setPopup({ preset: { shiftDate: row.key, shift: row.entries[0]?.shift === 'day' ? 'night' : 'day' } })}
                              >
                                <Plus size={13} /> {row.entries[0]?.shift === 'day' ? 'Night' : 'Day'}
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                      {/* The day's shifts under its summary */}
                      {report.expandable && row.entries.map((entry) => (
                        <tr key={entry._id} className="tbl-row text-xs text-slate-600">
                          <td className="tbl-cell whitespace-nowrap pl-6">
                            <span className="flex items-center gap-1.5">
                              {entry.shift === 'day' ? <Sun size={13} className="text-amber-500" /> : <Moon size={13} className="text-indigo-500" />}
                              {shiftLabel(entry.shift)}
                            </span>
                          </td>
                          <td className="tbl-cell"><div className="max-w-[9rem] truncate text-slate-500" title={entry.notes || undefined}>{entry.notes || ''}</div></td>
                          <td className="tbl-cell whitespace-nowrap text-right">{fmtHours(entry.scheduledHours)}</td>
                          <td className="tbl-cell whitespace-nowrap text-right">{fmtHours(entry.operatingHours)}</td>
                          {DOWNTIME.map((item) => <td key={item.key} className="tbl-cell whitespace-nowrap text-right">{fmtHours(entry[item.key])}</td>)}
                          <td className="tbl-cell whitespace-nowrap text-right text-rose-700">{fmtHours(DOWNTIME.reduce((sum, item) => sum + num(entry[item.key]), 0))}</td>
                          <td className="tbl-cell whitespace-nowrap text-right">{fmtHours(entry.unaccountedHours)}</td>
                          <td className="tbl-cell whitespace-nowrap text-right">{fmtTons(entry.production)}</td>
                          <td className="tbl-cell whitespace-nowrap text-right">{num(entry.tph) ? fmtTph(entry.tph) : '-'}</td>
                          <td className="tbl-cell whitespace-nowrap text-right">{fmtPct(num(entry.scheduledHours) ? (num(entry.operatingHours) / num(entry.scheduledHours)) * 100 : null)}</td>
                          <td className="tbl-cell">{entryActions(entry)}</td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-300 bg-slate-100 font-bold text-slate-900">
                    {report.columns.map((column, index) => {
                      const value = report.totals?.[column.key];
                      return (
                        <td key={column.key} className={`tbl-cell whitespace-nowrap ${column.type === 'number' ? 'text-right' : ''}`}>
                          {index === 0 ? 'Total' : value === undefined || value === null ? '' : column.show(value)}
                        </td>
                      );
                    })}
                    {(report.actions || report.expandable) && <td className="tbl-cell" />}
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Timer size={12} /> Avg TPH = production ÷ operating hours · Utilization = operating ÷ scheduled hours · Downtime = mechanical + electrical + no-feed + other
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
