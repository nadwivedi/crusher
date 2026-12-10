import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, CalendarDays, Eye, FilePlus2, FileText, Hash, MessageCircle, Package, Pencil, Plus, Printer, Trash2, Truck, User, Users
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import apiClient from '../utils/api';
import { getMaterialOptions } from '../utils/materials';

// A quotation for a party: the materials asked about (20mm, 40mm ...) with a rate per ton,
// per cubic feet, or both. Rates start from the ones saved in Settings and can be changed here.
// The quotation itself is not saved: it is printed / saved as PDF, or sent on WhatsApp.
// Its number runs per financial year (QT-2026-27-0001 ...) and is used up on the first print or send.

const TERMS_KEY = 'quotation.terms';
const DEFAULT_TERMS = [
  'Rates are ex-crusher (loading included, transport extra unless stated).',
  'Payment: advance / as agreed.',
  'Quantity as per weighbridge slip / vehicle measurement.',
  'Rates may change with royalty or government charges.'
].join('\n');

const BASIS = [
  { value: 'ton', label: 'Per Ton' },
  { value: 'cft', label: 'Per Cft' },
  { value: 'both', label: 'Both' }
];

const GST_MODES = [
  { value: 'none', label: 'No GST' },
  { value: 'extra', label: 'GST Extra' },
  { value: 'inclusive', label: 'GST Inclusive' }
];

const MATERIAL_NAMES = {
  dust: 'Stone Dust',
  wmm: 'WMM (Wet Mix Macadam)',
  gsb: 'GSB (Granular Sub Base)'
};

const materialName = (value, label) => {
  const key = String(value || '').toLowerCase();
  if (MATERIAL_NAMES[key]) return MATERIAL_NAMES[key];
  if (/^\d+(\.\d+)?\s*mm$/.test(key)) return `Stone Aggregate ${key.toUpperCase()}`;
  return label || value;
};

const toDateInput = (date) => {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const formatDate = (value) => {
  if (!value) return '-';
  const [y, m, d] = value.split('-');
  return `${d}-${m}-${y}`;
};

const formatRate = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '-';
  return n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
};

let rowSeq = 0;
const nextRowId = () => `row-${++rowSeq}`;

const buildRows = (user) => {
  const rates = user?.materialRates || {};
  const customs = Array.isArray(user?.customMaterials) ? user.customMaterials : [];
  const rows = getMaterialOptions(user).map((option) => {
    const custom = option.custom
      ? customs.find((item) => String(item.name).trim().toLowerCase() === option.value)
      : null;
    const tonRate = Number(custom ? custom.rate : rates[option.tonKey]) || 0;
    const cftRate = Number(custom ? custom.ratePerCubicMeter : rates[option.cubicKey]) || 0;
    return {
      id: nextRowId(),
      name: materialName(option.value, option.label),
      tonRate: tonRate ? String(tonRate) : '',
      cftRate: cftRate ? String(cftRate) : '',
      include: tonRate > 0 || cftRate > 0
    };
  });
  // No rates saved yet: start with the two most asked sizes
  if (!rows.some((row) => row.include)) {
    rows.forEach((row) => { row.include = /20MM|40MM/.test(row.name); });
  }
  return rows;
};

const Card = ({ icon: Icon, title, step, action, children }) => (
  <section className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
    <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-50 text-primary-600">
          <Icon className="h-4 w-4" />
        </span>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Step {step}</p>
          <h2 className="text-sm font-bold text-slate-800">{title}</h2>
        </div>
      </div>
      {action}
    </div>
    <div className="p-4">{children}</div>
  </section>
);

export default function Quotation() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const today = new Date();
  const validDefault = new Date(today);
  validDefault.setDate(validDefault.getDate() + 15);

  const [parties, setParties] = useState([]);
  const [party, setParty] = useState({ name: '', mobile: '', address: '' });
  // The next number while the quotation is being made; once printed or sent it is issued and kept
  const [quotationNo, setQuotationNo] = useState('');
  const [issued, setIssued] = useState(false);
  const [numberError, setNumberError] = useState('');
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState(toDateInput(today));
  const [validTill, setValidTill] = useState(toDateInput(validDefault));
  const [basis, setBasis] = useState(user?.defaultPricingMode === 'per_cubic_meter' ? 'cft' : 'ton');
  const [gstMode, setGstMode] = useState('none');
  const [gstRate, setGstRate] = useState(String(user?.gstRate ?? 5));
  const [rows, setRows] = useState(() => buildRows(user));
  const [delivery, setDelivery] = useState('');
  // Small screens show the form or the preview, picked by the tabs at the top
  const [view, setView] = useState('edit');
  const [terms, setTerms] = useState(() => localStorage.getItem(TERMS_KEY) ?? DEFAULT_TERMS);

  useEffect(() => {
    apiClient.get('/parties')
      .then((response) => setParties(Array.isArray(response) ? response : []))
      .catch(() => setParties([]));
  }, []);

  useEffect(() => { localStorage.setItem(TERMS_KEY, terms); }, [terms]);

  // The date decides the financial year, so the next number follows it until one is issued
  useEffect(() => {
    if (issued) return undefined;
    let active = true;
    apiClient.get(`/quotations/next-number?date=${encodeURIComponent(date)}`)
      .then((response) => { if (active) { setQuotationNo(response?.number || ''); setNumberError(''); } })
      .catch(() => { if (active) setNumberError('Could not read the quotation number'); });
    return () => { active = false; };
  }, [date, issued]);

  // Uses up the number the first time the quotation is printed or sent; later prints keep it
  const issueNumber = async () => {
    if (issued) return quotationNo;
    const response = await apiClient.post('/quotations/number', { date });
    const number = response?.number || quotationNo;
    flushSync(() => {
      setQuotationNo(number);
      setIssued(true);
      setNumberError('');
    });
    return number;
  };

  const withNumber = async (action, onFail) => {
    if (busy) return;
    setBusy(true);
    try {
      const number = await issueNumber();
      action(number);
    } catch {
      onFail?.();
      setNumberError('Could not give a quotation number. Check the internet and try again.');
    } finally {
      setBusy(false);
    }
  };

  const startNew = () => {
    setIssued(false);
    setParty({ name: '', mobile: '', address: '' });
    setDelivery('');
    setDate(toDateInput(new Date()));
  };

  useEffect(() => {
    document.title = party.name ? `Quotation - ${party.name}` : 'Quotation';
  }, [party.name]);

  const showTon = basis === 'ton' || basis === 'both';
  const showCft = basis === 'cft' || basis === 'both';
  const gstPercent = Number(gstRate) || 0;
  const showWithGst = gstMode === 'extra' && gstPercent > 0;
  const withGst = (rate) => (Number(rate) > 0 ? Number(rate) * (1 + gstPercent / 100) : 0);

  const quotedRows = rows.filter((row) => row.include && row.name.trim());

  const updateRow = (id, patch) => setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const removeRow = (id) => setRows((current) => current.filter((row) => row.id !== id));
  const addRow = () => setRows((current) => [...current, { id: nextRowId(), name: '', tonRate: '', cftRate: '', include: true }]);

  const pickParty = (id) => {
    const found = parties.find((item) => item._id === id);
    if (found) setParty({ name: found.name || '', mobile: found.mobile || '', address: found.address || '' });
  };

  const sellerPlace = [user?.district, user?.state].filter(Boolean).join(', ');
  const gstNote = gstMode === 'extra'
    ? `GST @ ${gstPercent}% extra on the above rates.`
    : gstMode === 'inclusive'
      ? `Rates are inclusive of GST${gstPercent ? ` @ ${gstPercent}%` : ''}.`
      : '';

  const whatsappText = useMemo(() => {
    const lines = [
      `*Quotation - ${user?.name || 'Crusher'}*`,
      `No: ${quotationNo || '-'}  Date: ${formatDate(date)}`,
      party.name ? `To: ${party.name}` : '',
      ''
    ];
    quotedRows.forEach((row) => {
      const parts = [];
      if (showTon && Number(row.tonRate) > 0) parts.push(`Rs ${formatRate(row.tonRate)}/ton`);
      if (showCft && Number(row.cftRate) > 0) parts.push(`Rs ${formatRate(row.cftRate)}/cft`);
      lines.push(`• ${row.name}: ${parts.join(' | ') || 'on request'}`);
    });
    if (gstNote) lines.push('', gstNote);
    if (delivery.trim()) lines.push(`Transport / Delivery: ${delivery.trim()}`);
    if (validTill) lines.push(`Valid till: ${formatDate(validTill)}`);
    if (user?.mobile) lines.push('', `Contact: ${user.mobile}`);
    return lines.filter((line, index) => line !== '' || (index > 0 && lines[index - 1] !== '')).join('\n');
  }, [user, quotationNo, date, party.name, quotedRows, showTon, showCft, gstNote, delivery, validTill]);

  const sendWhatsApp = () => {
    // Open the tab now (inside the click) so the browser does not block it, then fill it in
    const tab = window.open('', '_blank');
    withNumber((number) => {
      const digits = String(party.mobile || '').replace(/\D/g, '');
      const phone = digits.length === 10 ? `91${digits}` : digits;
      const text = whatsappText.replace(/^(No: )\S+/m, `$1${number}`);
      const url = `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
      if (tab) tab.location.href = url;
      else window.open(url, '_blank', 'noopener');
    }, () => tab?.close());
  };

  const printQuotation = () => withNumber(() => window.print());

  const goBack = () => {
    if (window.history.length > 1) navigate(-1);
    else navigate('/');
  };

  const TH = 'border border-slate-700 bg-slate-800 px-2.5 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-white';
  const TD = 'border border-slate-200 px-2.5 py-2 align-top';
  const segment = (active) => `flex-1 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-semibold transition sm:px-3 ${active ? 'bg-primary-600 text-white shadow-sm' : 'text-slate-600 hover:bg-white'}`;
  const label = 'block text-[11px] font-semibold uppercase tracking-wide text-slate-500';
  const canSend = quotedRows.length > 0 && !busy;

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-100 to-slate-50 pb-24 text-slate-900 lg:pb-8 print:bg-white print:p-0">
      <style>{'@page { size: A4; margin: 10mm; } @media print { body { background: #fff !important; } * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }'}</style>

      {/* Top bar */}
      <div className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur print:hidden">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button type="button" onClick={goBack} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50" aria-label="Back">
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold leading-tight sm:text-lg">Quotation</h1>
              <p className="flex items-center gap-1.5 truncate text-xs text-slate-500">
                <span className={`inline-block h-1.5 w-1.5 rounded-full ${issued ? 'bg-emerald-500' : 'bg-amber-400'}`} />
                {quotationNo || '…'} · {issued ? 'Issued' : 'Draft'}
              </p>
            </div>
          </div>
          <div className="hidden items-center gap-2 lg:flex">
            {issued && (
              <button type="button" onClick={startNew} className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50">
                <FilePlus2 className="h-4 w-4" /> New quotation
              </button>
            )}
            <button type="button" onClick={sendWhatsApp} disabled={!canSend} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-emerald-700/20 hover:bg-emerald-700 disabled:opacity-50">
              <MessageCircle className="h-4 w-4" /> WhatsApp
            </button>
            <button type="button" onClick={printQuotation} disabled={!canSend} className="btn-primary px-4">
              <Printer className="h-4 w-4" /> Print / Save PDF
            </button>
          </div>
          {issued && (
            <button type="button" onClick={startNew} className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-primary-600 ring-1 ring-primary-200 hover:bg-primary-50 lg:hidden">
              <FilePlus2 className="h-4 w-4" /> New
            </button>
          )}
        </div>

        {/* Mobile: switch between the form and the preview */}
        <div className="mx-auto flex max-w-6xl gap-1 px-3 pb-2.5 lg:hidden">
          <div className="flex w-full gap-1 rounded-xl bg-slate-100 p-1">
            <button type="button" className={segment(view === 'edit')} onClick={() => setView('edit')}>
              <span className="inline-flex items-center gap-1.5"><Pencil className="h-3.5 w-3.5" /> Details</span>
            </button>
            <button type="button" className={segment(view === 'preview')} onClick={() => setView('preview')}>
              <span className="inline-flex items-center gap-1.5"><Eye className="h-3.5 w-3.5" /> Preview{quotedRows.length ? ` (${quotedRows.length})` : ''}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="mx-auto mt-4 grid max-w-6xl gap-5 px-3 sm:px-4 lg:grid-cols-[minmax(0,430px)_minmax(0,1fr)] print:mt-0 print:block print:max-w-none print:px-0">
        {/* The form: not printed */}
        <div className={`space-y-4 print:hidden ${view === 'edit' ? '' : 'hidden lg:block'}`}>
          <Card icon={User} title="Party" step={1}>
            {parties.length > 0 && (
              <div className="relative mb-3">
                <Users className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <select className="input pl-9" value="" onChange={(e) => pickParty(e.target.value)}>
                  <option value="">Choose a saved party (or type below)</option>
                  {parties.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}
                </select>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>Party name
                <input className="input mt-1 normal-case tracking-normal" placeholder="e.g. Sharma Constructions" value={party.name} onChange={(e) => setParty({ ...party, name: e.target.value })} />
              </label>
              <label className={label}>Mobile
                <input className="input mt-1 normal-case tracking-normal" placeholder="10-digit number" inputMode="tel" value={party.mobile} onChange={(e) => setParty({ ...party, mobile: e.target.value })} />
              </label>
              <label className={`${label} sm:col-span-2`}>Address / Site
                <input className="input mt-1 normal-case tracking-normal" placeholder="Site or billing address" value={party.address} onChange={(e) => setParty({ ...party, address: e.target.value })} />
              </label>
            </div>
          </Card>

          <Card icon={CalendarDays} title="Details & Pricing" step={2}>
            <div className={`mb-3 flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 ring-1 ${issued ? 'bg-emerald-50 ring-emerald-200' : 'bg-slate-50 ring-slate-200'}`}>
              <div className="flex items-center gap-2">
                <Hash className={`h-4 w-4 ${issued ? 'text-emerald-600' : 'text-slate-400'}`} />
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Quotation No</p>
                  <p className={`text-sm font-bold ${issued ? 'text-emerald-700' : 'text-slate-800'}`}>{quotationNo || '…'}</p>
                </div>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${issued ? 'bg-emerald-600 text-white' : 'bg-amber-100 text-amber-700'}`}>
                {issued ? 'Issued' : 'Given on print / send'}
              </span>
            </div>
            {numberError && <p className="-mt-1 mb-3 rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-600">{numberError}</p>}

            <div className="grid grid-cols-2 gap-3">
              <label className={label}>Date
                <input type="date" className="input mt-1" value={date} disabled={issued} onChange={(e) => e.target.value && setDate(e.target.value)} />
              </label>
              <label className={label}>Valid Till
                <input type="date" className="input mt-1" value={validTill} onChange={(e) => setValidTill(e.target.value)} />
              </label>
            </div>

            <p className={`${label} mb-1 mt-4`}>Rate basis</p>
            <div className="flex gap-1 rounded-xl bg-slate-100 p-1">
              {BASIS.map((item) => (
                <button key={item.value} type="button" className={segment(basis === item.value)} onClick={() => setBasis(item.value)}>{item.label}</button>
              ))}
            </div>

            <p className={`${label} mb-1 mt-4`}>GST</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="flex flex-1 gap-1 rounded-xl bg-slate-100 p-1">
                {GST_MODES.map((item) => (
                  <button key={item.value} type="button" className={segment(gstMode === item.value)} onClick={() => setGstMode(item.value)}>{item.label}</button>
                ))}
              </div>
              {gstMode !== 'none' && (
                <div className="relative w-full sm:w-24">
                  <input className="input pr-7 text-right" inputMode="decimal" value={gstRate} onChange={(e) => setGstRate(e.target.value)} aria-label="GST rate" />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>
                </div>
              )}
            </div>
          </Card>

          <Card
            icon={Package}
            title="Materials"
            step={3}
            action={(
              <span className="rounded-full bg-primary-50 px-2.5 py-1 text-xs font-bold text-primary-700">
                {quotedRows.length} selected
              </span>
            )}
          >
            <div className="space-y-2">
              {rows.length === 0 && (
                <p className="rounded-xl border border-dashed border-slate-300 py-6 text-center text-sm text-slate-400">No materials yet. Add one below.</p>
              )}
              {rows.map((row) => (
                <div
                  key={row.id}
                  className={`rounded-xl border p-2.5 transition ${row.include ? 'border-primary-200 bg-primary-50/50' : 'border-slate-200 bg-white opacity-75 hover:opacity-100'}`}
                >
                  <div className="flex items-center gap-2">
                    <input type="checkbox" className="h-4 w-4 shrink-0 cursor-pointer accent-primary-600" checked={row.include} onChange={(e) => updateRow(row.id, { include: e.target.checked })} aria-label="Include in quotation" />
                    <input className="input min-h-0 min-w-0 flex-1 border-transparent bg-transparent px-1.5 py-1 text-sm font-semibold focus:bg-white" placeholder="Material name" value={row.name} onChange={(e) => updateRow(row.id, { name: e.target.value })} />
                    <button type="button" onClick={() => removeRow(row.id)} className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600" aria-label="Remove">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <div className={`mt-2 grid gap-2 pl-6 ${showTon && showCft ? 'grid-cols-2' : 'grid-cols-1'}`}>
                    {showTon && (
                      <div className="relative">
                        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">₹</span>
                        <input className="input min-h-0 py-1.5 pl-6 pr-12 text-right text-sm" inputMode="decimal" placeholder="0" value={row.tonRate} onChange={(e) => updateRow(row.id, { tonRate: e.target.value, include: true })} aria-label="Rate per ton" />
                        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">/ton</span>
                      </div>
                    )}
                    {showCft && (
                      <div className="relative">
                        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">₹</span>
                        <input className="input min-h-0 py-1.5 pl-6 pr-12 text-right text-sm" inputMode="decimal" placeholder="0" value={row.cftRate} onChange={(e) => updateRow(row.id, { cftRate: e.target.value, include: true })} aria-label="Rate per cft" />
                        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">/cft</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <button type="button" onClick={addRow} className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-primary-300 py-2.5 text-sm font-semibold text-primary-600 hover:bg-primary-50">
              <Plus className="h-4 w-4" /> Add item
            </button>
          </Card>

          <Card icon={FileText} title="Delivery & Terms" step={4}>
            <div className="space-y-3">
              <label className={label}>Transport / Delivery
                <div className="relative mt-1">
                  <Truck className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input className="input pl-9 normal-case tracking-normal" placeholder="e.g. Rs 1500 per trip to site, or Ex-crusher" value={delivery} onChange={(e) => setDelivery(e.target.value)} />
                </div>
              </label>
              <label className={label}>Terms
                <span className="ml-1 font-normal normal-case tracking-normal text-slate-400">(one per line, remembered for next time)</span>
                <textarea className="input mt-1 min-h-[120px] normal-case leading-relaxed tracking-normal" value={terms} onChange={(e) => setTerms(e.target.value)} />
              </label>
            </div>
          </Card>
        </div>

        {/* The quotation: what is printed */}
        <div className={`lg:sticky lg:top-20 lg:self-start ${view === 'preview' ? '' : 'hidden lg:block'} print:!block`}>
          <p className="mb-2 hidden items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 lg:flex print:hidden">
            <Eye className="h-3.5 w-3.5" /> Live preview
          </p>
          <div className="overflow-hidden rounded-2xl bg-white text-sm shadow-lg shadow-slate-300/40 ring-1 ring-slate-200 print:rounded-none print:shadow-none print:ring-0">
            <div className="h-1.5 bg-gradient-to-r from-primary-700 via-primary-500 to-primary-700" />
            <div className="p-4 sm:p-8 print:p-0 print:pt-3">
              <header className="border-b-2 border-slate-800 pb-3 text-center">
                <h2 className="text-xl font-extrabold uppercase tracking-wide text-slate-900 sm:text-2xl">{user?.name || 'Crusher'}</h2>
                {user?.businessAddress && <p className="mt-0.5 text-xs text-slate-600">{user.businessAddress}</p>}
                {sellerPlace && <p className="text-xs text-slate-600">{sellerPlace}</p>}
                <p className="mt-0.5 text-xs text-slate-600">
                  {[user?.mobile ? `Mobile: ${user.mobile}` : '', user?.email ? `Email: ${user.email}` : ''].filter(Boolean).join('  |  ')}
                </p>
                {user?.gstin && <p className="mt-1 inline-block rounded bg-slate-100 px-2 py-0.5 text-xs font-bold">GSTIN: {user.gstin}</p>}
              </header>

              <div className="my-4 flex items-center gap-3">
                <span className="h-px flex-1 bg-slate-300" />
                <h3 className="text-base font-bold uppercase tracking-[0.3em] text-primary-700">Quotation</h3>
                <span className="h-px flex-1 bg-slate-300" />
              </div>

              <section className="grid overflow-hidden rounded-lg border border-slate-300 sm:grid-cols-2 print:grid-cols-2">
                <div className="border-b border-slate-300 bg-slate-50 p-3 sm:border-b-0 sm:border-r print:border-b-0 print:border-r">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Quotation To</p>
                  <p className="mt-0.5 text-base font-bold">{party.name || '—'}</p>
                  {party.address && <p className="text-xs text-slate-700">{party.address}</p>}
                  {party.mobile && <p className="text-xs text-slate-700">Mobile: {party.mobile}</p>}
                </div>
                <dl className="grid grid-cols-[auto_1fr] content-start gap-x-4 gap-y-1.5 p-3 text-xs">
                  <dt className="font-semibold text-slate-500">Quotation No</dt><dd className="font-bold">{quotationNo || '-'}</dd>
                  <dt className="font-semibold text-slate-500">Date</dt><dd className="font-bold">{formatDate(date)}</dd>
                  {validTill && <><dt className="font-semibold text-slate-500">Valid Till</dt><dd className="font-bold">{formatDate(validTill)}</dd></>}
                </dl>
              </section>

              <p className="mt-4 text-xs text-slate-700">Dear Sir/Madam, as per your enquiry we are pleased to quote our rates as below:</p>

              <div className="mt-2 overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr>
                      <th className={`${TH} w-8`}>#</th>
                      <th className={TH}>Material</th>
                      {showTon && <th className={`${TH} text-right`}>Rate / Ton (Rs)</th>}
                      {showTon && showWithGst && <th className={`${TH} text-right`}>With GST / Ton</th>}
                      {showCft && <th className={`${TH} text-right`}>Rate / Cft (Rs)</th>}
                      {showCft && showWithGst && <th className={`${TH} text-right`}>With GST / Cft</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {quotedRows.length === 0 && (
                      <tr><td className={`${TD} py-6 text-center text-slate-400`} colSpan={6}>Tick a material to quote</td></tr>
                    )}
                    {quotedRows.map((row, index) => (
                      <tr key={row.id} className={index % 2 ? 'bg-slate-50' : 'bg-white'}>
                        <td className={`${TD} text-slate-500`}>{index + 1}</td>
                        <td className={`${TD} font-semibold`}>{row.name}</td>
                        {showTon && <td className={`${TD} text-right font-bold`}>{formatRate(row.tonRate)}</td>}
                        {showTon && showWithGst && <td className={`${TD} text-right text-slate-700`}>{formatRate(withGst(row.tonRate))}</td>}
                        {showCft && <td className={`${TD} text-right font-bold`}>{formatRate(row.cftRate)}</td>}
                        {showCft && showWithGst && <td className={`${TD} text-right text-slate-700`}>{formatRate(withGst(row.cftRate))}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(gstNote || delivery.trim()) && (
                <div className="mt-3 space-y-1 rounded-lg border-l-4 border-primary-500 bg-primary-50/50 px-3 py-2 text-xs">
                  {gstNote && <p><span className="font-semibold">GST:</span> {gstNote}</p>}
                  {delivery.trim() && <p><span className="font-semibold">Transport / Delivery:</span> {delivery.trim()}</p>}
                </div>
              )}

              {terms.trim() && (
                <div className="mt-4 text-xs">
                  <p className="border-b border-slate-200 pb-1 font-bold uppercase tracking-wide text-slate-700">Terms &amp; Conditions</p>
                  <ol className="mt-1.5 list-decimal space-y-0.5 pl-5 text-slate-700">
                    {terms.split('\n').map((line) => line.trim()).filter(Boolean).map((line, index) => <li key={index}>{line}</li>)}
                  </ol>
                </div>
              )}

              <footer className="mt-10 flex items-end justify-between gap-4 text-xs">
                <p className="italic text-slate-500">We look forward to your order.</p>
                <div className="text-right">
                  <p className="font-bold">For {user?.name || 'Crusher'}</p>
                  <p className="mt-10 border-t border-slate-400 pt-1 text-slate-600">Authorised Signatory</p>
                </div>
              </footer>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile: actions stay at the bottom of the screen */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-3 py-2.5 shadow-[0_-4px_12px_rgba(15,23,42,0.06)] backdrop-blur lg:hidden print:hidden">
        <div className="mx-auto flex max-w-6xl gap-2">
          <button type="button" onClick={sendWhatsApp} disabled={!canSend} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50">
            <MessageCircle className="h-4 w-4" /> WhatsApp
          </button>
          <button type="button" onClick={printQuotation} disabled={!canSend} className="btn-primary flex-1 rounded-xl py-3">
            <Printer className="h-4 w-4" /> Print / PDF
          </button>
        </div>
      </div>
    </div>
  );
}
