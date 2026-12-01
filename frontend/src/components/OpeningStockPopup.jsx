import { useState } from 'react';
import { toast } from 'react-toastify';
import apiClient from '../utils/api';
import FormPopup from './FormPopup';
import FormSection from './FormSection';
import { toLocalDateInput } from './CustomRangePopup';

/**
 * An opening boulder figure (dump stock, or all the boulder at the site): the date it was counted and how many tons.
 * Saved with PUT endpoint { date, weight (kg), notes }; Remove saves 0, which clears it.
 */
export default function OpeningStockPopup({ endpoint, title, subtitle, hint, weightLabel, opening, onClose, onSaved }) {
  const [date, setDate] = useState(() => (opening?.date ? toLocalDateInput(new Date(opening.date)) : toLocalDateInput(new Date())));
  const [tons, setTons] = useState(() => (opening?.weight ? String(Number(opening.weight) / 1000) : ''));
  const [notes, setNotes] = useState(opening?.notes || '');
  const [saving, setSaving] = useState(false);

  const save = async (weightKg) => {
    setSaving(true);
    try {
      await apiClient.put(endpoint, { date, weight: weightKg, notes });
      toast.success(weightKg > 0 ? 'Opening saved' : 'Opening removed');
      onSaved();
    } catch (err) {
      toast.error(err?.message || 'Could not save the opening stock');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = () => {
    const value = Number(tons);
    if (!date) {
      toast.error('Pick the date');
      return;
    }
    if (!Number.isFinite(value) || value <= 0) {
      toast.error('Enter the opening stock in tons');
      return;
    }
    save(Math.round(value * 1000 * 1000) / 1000);
  };

  return (
    <FormPopup
      title={title}
      subtitle={subtitle}
      submitLabel={saving ? 'Saving…' : 'Save'}
      submitDisabled={saving}
      onSubmit={handleSubmit}
      onClose={onClose}
      headerActions={opening?.weight > 0 ? (
        <button type="button" disabled={saving} className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white ring-1 ring-white/40 transition hover:bg-white/20" onClick={() => window.confirm('Remove the opening? The stock will start from 0.') && save(0)}>
          Remove
        </button>
      ) : null}
    >
      <FormSection number={1} title="Opening Stock" tone="amber" hint={hint}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="opening-date">As on date</label>
            <input id="opening-date" type="date" className="input" value={date} max={toLocalDateInput(new Date())} onChange={(event) => setDate(event.target.value)} required />
          </div>
          <div>
            <label className="label" htmlFor="opening-tons">{weightLabel}</label>
            <input id="opening-tons" type="number" inputMode="decimal" min="0" step="any" className="input" value={tons} onChange={(event) => setTons(event.target.value)} placeholder="e.g. 250" required autoFocus />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="opening-notes">Notes</label>
          <input id="opening-notes" type="text" maxLength={200} className="input" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="How it was counted (optional)" />
        </div>
      </FormSection>
    </FormPopup>
  );
}
