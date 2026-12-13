import { useMemo, useState } from 'react';
import { AlertTriangle, History, Pencil } from 'lucide-react';
import { toast } from 'react-toastify';
import apiClient from '../utils/api';
import FormPopup from './FormPopup';
import FormSection from './FormSection';
import {
  DOWNTIME, MAX_SCHEDULED, SHIFTS, dayKeyOf, fmtHours, fmtPct, fmtTons, formErrors, formatDay, num, shiftLabel, todayKey, workOut
} from '../utils/plantOps';

const TOAST_OPTIONS = { position: 'top-right', autoClose: 2200 };
const FIELDS = ['scheduledHours', 'operatingHours', ...DOWNTIME.map((item) => item.key), 'tph'];

// Form values from an entry (numbers as text for the inputs; 0 shows as empty)
const valuesOf = (entry) => ({
  shiftDate: dayKeyOf(entry),
  shift: entry.shift,
  ...Object.fromEntries(FIELDS.map((key) => [key, key === 'scheduledHours' ? String(entry[key] ?? MAX_SCHEDULED) : (num(entry[key]) ? String(entry[key]) : '')])),
  notes: entry.notes || ''
});

// A new entry: today, the shift not entered yet (day first)
const blankValues = (entries, preset = {}) => {
  const shiftDate = preset.shiftDate || todayKey();
  const taken = new Set(entries.filter((entry) => dayKeyOf(entry) === shiftDate).map((entry) => entry.shift));
  const shift = preset.shift || (taken.has('day') && !taken.has('night') ? 'night' : 'day');
  return { shiftDate, shift, scheduledHours: String(MAX_SCHEDULED), operatingHours: '', ...Object.fromEntries(DOWNTIME.map((item) => [item.key, ''])), tph: '', notes: '' };
};

function HoursInput({ id, label, value, onChange, hint, unit = 'hr', max }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <div className="relative">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min="0"
          max={max}
          step="any"
          className="input pr-12 text-right font-semibold"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onWheel={(event) => event.currentTarget.blur()}
          placeholder="0"
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">{unit}</span>
      </div>
      {hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

function ResultTile({ label, value, tone = 'slate', hint }) {
  const tones = {
    slate: 'border-slate-200 bg-white text-slate-900',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    rose: 'border-rose-200 bg-rose-50 text-rose-700',
    amber: 'border-amber-200 bg-amber-50 text-amber-800',
    blue: 'border-blue-200 bg-blue-50 text-blue-800'
  };
  return (
    <div className={`rounded-lg border px-3 py-2 ${tones[tone]}`}>
      <p className="text-[11px] font-semibold uppercase tracking-wide opacity-70">{label}</p>
      <p className="text-lg font-bold leading-tight">{value}</p>
      {hint && <p className="text-[11px] opacity-70">{hint}</p>}
    </div>
  );
}

/**
 * Add or edit one shift of the crusher plant. Unaccounted hours and production are worked out as you type;
 * the same date and shift cannot be entered twice (the popup offers to edit the one already there).
 */
export default function PlantShiftPopup({ entries, editing = null, preset, onClose, onSaved }) {
  const [current, setCurrent] = useState(editing);
  const [values, setValues] = useState(() => (editing ? valuesOf(editing) : blankValues(entries, preset)));
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState(null);

  const set = (key) => (value) => setValues((prev) => ({ ...prev, [key]: value }));
  const result = workOut(values);
  const errors = formErrors(values);

  // The same date and shift entered already, other than the one being edited
  const duplicate = useMemo(() => entries.find((entry) => (
    dayKeyOf(entry) === values.shiftDate && entry.shift === values.shift && String(entry._id) !== String(current?._id || '')
  )), [entries, values.shiftDate, values.shift, current]);

  const editInstead = (entry) => {
    setCurrent(entry);
    setValues(valuesOf(entry));
    setHistory(null);
  };

  const loadHistory = async () => {
    try {
      const response = await apiClient.get(`/plant-shifts/${current._id}/history`);
      setHistory(Array.isArray(response?.data) ? response.data : []);
    } catch (err) {
      toast.error(err?.message || 'Could not load the history', TOAST_OPTIONS);
    }
  };

  const handleSubmit = async () => {
    if (!values.shiftDate) {
      toast.error('Enter the date', TOAST_OPTIONS);
      return;
    }
    if (duplicate) {
      toast.error(`${shiftLabel(values.shift)} of ${formatDay(values.shiftDate)} is already entered`, TOAST_OPTIONS);
      return;
    }
    if (errors.length) {
      toast.error(errors[0], TOAST_OPTIONS);
      return;
    }
    setSaving(true);
    const body = { ...values, ...Object.fromEntries(FIELDS.map((key) => [key, values[key] === '' ? 0 : Number(values[key])])) };
    try {
      if (current) await apiClient.put(`/plant-shifts/${current._id}`, body);
      else await apiClient.post('/plant-shifts', body);
      toast.success(current ? 'Shift updated' : 'Shift saved', TOAST_OPTIONS);
      onSaved?.();
    } catch (err) {
      toast.error((typeof err === 'string' ? err : err?.message) || 'Could not save the shift', TOAST_OPTIONS);
    } finally {
      setSaving(false);
    }
  };

  const shiftInfo = SHIFTS.find((item) => item.key === values.shift) || SHIFTS[0];
  const unaccountedBad = result.unaccounted < -0.001;

  return (
    <FormPopup
      title={current ? `Edit ${shiftLabel(current.shift)} · ${formatDay(dayKeyOf(current))}` : 'Daily Shift Entry'}
      subtitle="Plant hours, downtime and crusher TPH for one shift"
      maxWidth="max-w-3xl"
      submitLabel={saving ? 'Saving…' : current ? 'Update Shift' : 'Save Shift'}
      submitDisabled={saving || Boolean(duplicate) || errors.length > 0}
      onSubmit={handleSubmit}
      onClose={onClose}
    >
      <FormSection number={1} title="Basic Information" tone="blue">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="label" htmlFor="plant-date">Date</label>
            <input id="plant-date" type="date" className="input" value={values.shiftDate} max={todayKey()} onChange={(event) => set('shiftDate')(event.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="plant-shift">Shift</label>
            <select id="plant-shift" className="input" value={values.shift} onChange={(event) => set('shift')(event.target.value)}>
              {SHIFTS.map((item) => <option key={item.key} value={item.key}>{item.label} ({item.time})</option>)}
            </select>
          </div>
          <HoursInput id="plant-scheduled" label="Scheduled Hours" value={values.scheduledHours} onChange={set('scheduledHours')} max={MAX_SCHEDULED} hint={`${shiftInfo.time} · up to ${MAX_SCHEDULED} hr`} />
        </div>
        {duplicate && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <span className="flex items-center gap-2"><AlertTriangle size={16} /> {shiftLabel(values.shift)} of {formatDay(values.shiftDate)} is already entered.</span>
            <button type="button" className="btn-secondary btn-sm" onClick={() => editInstead(duplicate)}><Pencil size={14} /> Edit that entry</button>
          </div>
        )}
      </FormSection>

      <FormSection number={2} title="Operational Information" tone="amber" hint="Operating hours + every downtime + unaccounted hours = scheduled hours. Unaccounted hours are worked out.">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <HoursInput id="plant-operating" label="Actual Operating Hours" value={values.operatingHours} onChange={set('operatingHours')} max={values.scheduledHours} />
          {DOWNTIME.map((item) => (
            <HoursInput key={item.key} id={`plant-${item.key}`} label={item.label} value={values[item.key]} onChange={set(item.key)} />
          ))}
          <div>
            <span className="label">Unaccounted Hours</span>
            <div className={`input flex items-center justify-end font-bold ${unaccountedBad ? 'border-rose-400 bg-rose-50 text-rose-700' : 'bg-slate-50 text-slate-700'}`}>
              {fmtHours(result.unaccounted)}
            </div>
            <p className="mt-1 text-[11px] text-slate-500">Worked out</p>
          </div>
        </div>
      </FormSection>

      <FormSection number={3} title="Crusher Production" tone="emerald" hint="Total production = operating hours × crusher TPH">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <HoursInput id="plant-tph" label="Crusher TPH" unit="MT/hr" value={values.tph} onChange={set('tph')} />
          <div className="sm:col-span-2">
            <label className="label" htmlFor="plant-notes">Notes</label>
            <input id="plant-notes" type="text" className="input" value={values.notes} maxLength={500} onChange={(event) => set('notes')(event.target.value)} placeholder="e.g. jaw plate changed, power cut 2 to 3 PM" />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <ResultTile label="Total Production" value={fmtTons(result.production)} tone="emerald" hint={`${fmtHours(result.operating)} × ${num(values.tph) || 0} TPH`} />
          <ResultTile label="Total Downtime" value={fmtHours(result.downtime)} tone="rose" />
          <ResultTile label="Unaccounted" value={fmtHours(result.unaccounted)} tone={unaccountedBad ? 'rose' : 'amber'} />
          <ResultTile label="Utilization" value={fmtPct(result.utilization)} tone="blue" hint="Operating ÷ scheduled" />
        </div>
        {errors.length > 0 && (
          <ul className="space-y-0.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
            {errors.map((error) => <li key={error}>{error}</li>)}
          </ul>
        )}
      </FormSection>

      {current && (
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
          {history === null ? (
            <button type="button" className="flex items-center gap-1.5 font-semibold text-primary-700" onClick={loadHistory}>
              <History size={15} /> Show edit history
            </button>
          ) : history.length === 0 ? (
            <p className="text-slate-500">Not edited since it was entered.</p>
          ) : (
            <div className="space-y-2">
              <p className="font-semibold text-slate-700">Before each edit</p>
              {history.map((item, index) => (
                <div key={index} className="rounded-md bg-slate-50 px-2 py-1.5 text-xs text-slate-600">
                  <p className="font-semibold text-slate-700">
                    {new Date(item.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    {item.by ? ` · edited by ${item.by}` : ''}
                  </p>
                  <p>
                    {shiftLabel(item.values?.shift)} {formatDay(String(item.values?.shiftDate || '').slice(0, 10))} · Run {fmtHours(item.values?.operatingHours)} of {fmtHours(item.values?.scheduledHours)}
                    {' '}· Down {fmtHours(DOWNTIME.reduce((sum, d) => sum + num(item.values?.[d.key]), 0))} · {num(item.values?.tph)} TPH · {fmtTons(item.values?.production)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </FormPopup>
  );
}
