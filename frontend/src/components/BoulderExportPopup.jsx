import { createElement, useEffect, useState } from 'react';
import { BarChart3, ClipboardList, Download, FileSpreadsheet, FileText, X } from 'lucide-react';
import { formatRangeLabel, toLocalDateInput } from './CustomRangePopup';

const REPORTS = [
  { key: 'entries', label: 'Boulder Entries', hint: 'Every boulder entry, one per line', icon: ClipboardList },
  { key: 'monthly', label: 'Monthly Report', hint: 'Production vs sales in tons, material wise', icon: BarChart3 }
];

const FORMATS = [
  { key: 'pdf', label: 'PDF', hint: 'Ready to print', icon: FileText },
  { key: 'excel', label: 'Excel', hint: 'To edit or calculate', icon: FileSpreadsheet }
];

// Short periods suit the entries; whole months and years suit the monthly report
const getPresets = (report) => {
  const now = new Date();
  const [year, month] = [now.getFullYear(), now.getMonth()];
  const today = toLocalDateInput(now);
  const monthStart = (back) => toLocalDateInput(new Date(year, month - back, 1));
  const lastMonth = { label: 'Last Month', from: monthStart(1), to: toLocalDateInput(new Date(year, month, 0)) };
  const thisMonth = { label: 'This Month', from: monthStart(0), to: today };
  if (report === 'entries') {
    const yesterday = toLocalDateInput(new Date(year, month, now.getDate() - 1));
    return [
      { label: 'Today', from: today, to: today },
      { label: 'Yesterday', from: yesterday, to: yesterday },
      thisMonth,
      lastMonth
    ];
  }
  // The financial year runs April to March
  const fyStart = month >= 3 ? year : year - 1;
  return [
    thisMonth,
    lastMonth,
    { label: 'Last 3 Months', from: monthStart(2), to: today },
    { label: 'Last 6 Months', from: monthStart(5), to: today },
    { label: 'This Fin. Year', from: toLocalDateInput(new Date(fyStart, 3, 1)), to: today },
    { label: 'Last Fin. Year', from: toLocalDateInput(new Date(fyStart - 1, 3, 1)), to: toLocalDateInput(new Date(fyStart, 2, 31)) }
  ];
};

const choiceClass = (active) => `flex items-center gap-2.5 rounded-xl border-2 px-3 py-2.5 text-left transition ${
  active ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-slate-200 bg-white text-slate-700 hover:border-primary-300'
}`;

function Choices({ label, options, value, onChange }) {
  return (
    <div>
      <p className="label">{label}</p>
      <div className="grid grid-cols-2 gap-2">
        {options.map(({ key, label: name, hint, icon }) => (
          <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)} className={choiceClass(value === key)}>
            {createElement(icon, { size: 20, className: 'shrink-0' })}
            <span className="min-w-0">
              <span className="block text-sm font-bold">{name}</span>
              <span className="block text-[11px] leading-tight text-slate-500">{hint}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Boulder page export: what to export, PDF or Excel, and the period.
 * Render only while open. canSeeMonthly: the monthly report has sales in it, so it is for the owner only.
 * onExport({ report, format, from, to })
 */
export default function BoulderExportPopup({ from, to, canSeeMonthly, busy, onExport, onClose }) {
  const [report, setReport] = useState('entries');
  const [format, setFormat] = useState('pdf');
  const [range, setRange] = useState({ from, to });

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopImmediatePropagation();
        onClose();
      }
    };
    // Capture phase so the page's own Escape handler (go Home) does not also fire
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  const pickReport = (next) => {
    if (next === report) return;
    setReport(next);
    // The monthly report starts on this financial year, the entries on the period of the page
    if (next === 'monthly') {
      const year = getPresets('monthly').find((preset) => preset.label === 'This Fin. Year');
      setRange({ from: year.from, to: year.to });
    } else {
      setRange({ from, to });
    }
  };

  const canExport = Boolean(range.from && range.to && range.from <= range.to) && !busy;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-sm" onClick={onClose}>
      <div
        className="flex max-h-[94vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Export boulder"
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <h3 className="text-lg font-bold text-slate-900">Export</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="icon-btn"><X size={18} /></button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {canSeeMonthly && <Choices label="What to export" options={REPORTS} value={report} onChange={pickReport} />}
          <Choices label="File type" options={FORMATS} value={format} onChange={setFormat} />
          <div>
            <p className="label">Period</p>
            <div className={`mb-2.5 grid gap-2 ${report === 'monthly' ? 'grid-cols-3' : 'grid-cols-2'}`}>
              {getPresets(report).map((preset) => {
                const active = range.from === preset.from && range.to === preset.to;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setRange({ from: preset.from, to: preset.to })}
                    className={`rounded-lg px-2 py-2 text-xs font-semibold ring-1 ring-inset transition ${
                      active ? 'bg-primary-600 text-white ring-primary-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="label" htmlFor="boulder-export-from">From</label>
                <input id="boulder-export-from" type="date" className="input" value={range.from} max={range.to || undefined} onChange={(e) => setRange({ ...range, from: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="boulder-export-to">To</label>
                <input id="boulder-export-to" type="date" className="input" value={range.to} min={range.from || undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} />
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50 px-5 py-3">
          <p className="min-w-0 text-xs font-semibold text-slate-500">{formatRangeLabel(range.from, range.to)}</p>
          <button type="button" className="btn-primary shrink-0" disabled={!canExport} onClick={() => onExport({ report, format, ...range })}>
            <Download size={16} /> {busy ? 'Exporting...' : `Export ${format === 'pdf' ? 'PDF' : 'Excel'}`}
          </button>
        </div>
      </div>
    </div>
  );
}
