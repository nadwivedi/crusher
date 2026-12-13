import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Factory, FileDown, Layers, Package, Percent } from 'lucide-react';
import { toast } from 'react-toastify';
import apiClient from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import StatCard from '../../components/StatCard';
import { TOPIC_IMAGES } from '../../utils/topicImages';
import FormPopup from '../../components/FormPopup';
import { getMaterialOptions, toMaterialValue } from '../../utils/materials';
import { downloadExcel, getExportFileName } from '../../utils/excelExport';
import { downloadPdf } from '../../utils/pdfExport';

const tonsOf = (kg) => Number(kg || 0) / 1000;
const formatTons = (kg) => `${tonsOf(kg).toLocaleString('en-IN', { maximumFractionDigits: 2 })} T`;
const formatPercent = (value) => `${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
const formatDate = (value) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const todayKey = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

// A material's name as the owner knows it: the list's label, else the saved value with a capital letter
const labelOf = (options, material) => {
  const option = options.find((item) => item.value === material);
  if (option) return option.label;
  const text = String(material || 'Other');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/**
 * Production vs Sales (owner): the lifetime estimate of each material's stock.
 * Boulder in (opening boulder + all boulder crushed since) × the material's production % = estimated produced;
 * − its sales (tons) = estimated stock. The % split is the owner's own estimate, set here.
 */
export default function ProductionStock() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    apiClient.get('/boulders/production-overview')
      .then((response) => {
        if (!live) return;
        setData(response);
        setError('');
      })
      .catch((err) => live && setError(err.message || 'Could not load the production overview'))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [reloadKey]);

  const options = useMemo(() => getMaterialOptions(user), [user]);

  const report = useMemo(() => {
    if (!data) return null;
    const boulderIn = Number(data.boulderIn || 0);
    const shareOf = new Map((data.shares || []).map((item) => [item.material, Number(item.percent || 0)]));
    const salesOf = new Map((data.sales || []).map((item) => [item.material, item]));
    // Materials with a % first, in the usual order, then any other material that was sold
    const order = [...options.map((item) => item.value), ...[...shareOf.keys(), ...salesOf.keys()]];
    const materials = [...new Set(order)].filter((material) => shareOf.has(material) || salesOf.has(material));
    const rows = materials.map((material) => {
      const percent = shareOf.get(material) || 0;
      const sale = salesOf.get(material) || {};
      const produced = percent > 0 ? (boulderIn * percent) / 100 : null;
      const sold = Number(sale.weight || 0);
      return {
        material,
        label: labelOf(options, material),
        percent,
        produced,
        sold,
        stock: produced === null ? null : produced - sold,
        soldShare: produced ? (sold / produced) * 100 : null,
        unweighedCount: Number(sale.unweighedCount || 0),
        unweighedCft: Number(sale.unweighedCft || 0)
      };
    }).sort((a, b) => Number(b.percent > 0) - Number(a.percent > 0));
    const totalPercent = rows.reduce((sum, row) => sum + row.percent, 0);
    const produced = rows.reduce((sum, row) => sum + (row.produced || 0), 0);
    const sold = rows.reduce((sum, row) => sum + row.sold, 0);
    const soldWithShare = rows.reduce((sum, row) => sum + (row.produced !== null ? row.sold : 0), 0);
    return {
      boulderIn,
      rows,
      totalPercent,
      lossPercent: Math.max(0, 100 - totalPercent),
      loss: totalPercent > 0 ? (boulderIn * Math.max(0, 100 - totalPercent)) / 100 : 0,
      produced,
      sold,
      stock: produced - soldWithShare,
      unweighedCount: rows.reduce((sum, row) => sum + row.unweighedCount, 0)
    };
  }, [data, options]);

  const openEdit = () => {
    const current = new Map((data?.shares || []).map((item) => [item.material, String(item.percent)]));
    const list = [...new Set([...options.map((item) => item.value), ...current.keys()])]
      .map((material) => ({ material, label: labelOf(options, material), percent: current.get(material) || '' }));
    setEditing(list);
  };

  const editTotal = (editing || []).reduce((sum, item) => sum + Math.max(0, Number(item.percent || 0)), 0);

  const saveShares = async () => {
    if (editTotal > 100.001) {
      toast.error(`The %s add up to ${formatPercent(editTotal)}; keep them to 100% at most`);
      return;
    }
    setSaving(true);
    try {
      await apiClient.put('/boulders/production-shares', {
        shares: editing
          .filter((item) => Number(item.percent || 0) > 0)
          .map((item) => ({ material: toMaterialValue(item.material), percent: Number(item.percent) }))
      });
      toast.success('Production % saved', { autoClose: 1200 });
      setEditing(null);
      setReloadKey((key) => key + 1);
    } catch (err) {
      toast.error(err.message || 'Could not save the production %');
    } finally {
      setSaving(false);
    }
  };

  const since = data?.since ? formatDate(data.since) : '';
  const periodLabel = since ? `Lifetime, from the opening boulder on ${since}` : 'Lifetime, from your first entry';

  const handleExport = useCallback(async (format) => {
    if (!report) return;
    setExporting(true);
    try {
      const columns = [
        { key: 'material', header: 'Material', width: 18, value: (row) => row.label },
        { key: 'percent', header: 'Production %', type: 'number', format: '#,##0.00', width: 13, value: (row) => row.percent || '' },
        { key: 'produced', header: 'Est. Produced (T)', type: 'number', format: '#,##0.00', width: 17, value: (row) => (row.produced === null ? '' : tonsOf(row.produced)) },
        { key: 'sold', header: 'Sold (T)', type: 'number', format: '#,##0.00', width: 13, value: (row) => tonsOf(row.sold) },
        { key: 'stock', header: 'Est. Stock (T)', type: 'number', format: '#,##0.00', width: 15, value: (row) => (row.stock === null ? '' : tonsOf(row.stock)) },
        { key: 'soldShare', header: 'Sold %', type: 'number', format: '#,##0', width: 9, value: (row) => (row.soldShare === null ? '' : row.soldShare) },
        { key: 'note', header: 'Note', width: 30, value: (row) => [row.percent ? '' : 'No production % set', row.unweighedCount ? `${row.unweighedCount} cft sales not weighed (${row.unweighedCft.toLocaleString('en-IN')} cft)` : ''].filter(Boolean).join('; ') }
      ];
      const rows = [
        ...report.rows,
        ...(report.lossPercent > 0 && report.totalPercent > 0 ? [{ label: 'Loss / Wastage', percent: report.lossPercent, produced: report.loss, sold: 0, stock: null, soldShare: null, unweighedCount: 0 }] : [])
      ];
      const totals = { material: 'Total', percent: report.totalPercent + (report.totalPercent > 0 ? report.lossPercent : 0), produced: tonsOf(report.produced), sold: tonsOf(report.sold), stock: tonsOf(report.stock) };
      const companyName = String(user?.name || '').trim();
      const titleLines = [
        'Production vs Sales (Estimated Stock)',
        periodLabel,
        `Boulder in: ${formatTons(report.boulderIn)} (opening ${formatTons(data?.opening?.weight)} + boulder entries ${formatTons(data?.crushedFromBoulder)} + dump to hopper ${formatTons(data?.crushedFromDump)})`,
        'Estimated produced = boulder in x production %; estimated stock = estimated produced - sold'
      ];
      const fromDay = data?.since ? String(new Date(data.since).toISOString()).slice(0, 10) : todayKey();
      if (format === 'pdf') {
        await downloadPdf({ fileName: getExportFileName('Production vs Sales', fromDay, todayKey(), 'pdf'), title: companyName || titleLines[0], subtitle: companyName ? titleLines : titleLines.slice(1), columns, rows, totals, orientation: 'portrait' });
      } else {
        await downloadExcel({ fileName: getExportFileName('Production vs Sales', fromDay, todayKey()), sheet: 'Production vs Sales', titleLines: companyName ? [companyName, ...titleLines] : titleLines, columns, rows, totals });
      }
      toast.success('Report downloaded', { autoClose: 1200 });
    } catch (err) {
      toast.error(err.message || 'Could not export the report');
    } finally {
      setExporting(false);
    }
  }, [report, data, user, periodLabel]);

  const stockTone = (value) => (value === null ? 'text-slate-400' : value < 0 ? 'text-rose-600' : 'text-emerald-700');
  const barTone = (share) => (share > 100 ? 'bg-rose-500' : share > 85 ? 'bg-amber-500' : 'bg-emerald-500');
  const hasShares = (report?.totalPercent || 0) > 0;

  return (
    <div className="page-fade-in max-w-6xl space-y-4 px-3 pb-8 pt-4 md:space-y-5 lg:px-6 lg:pt-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          <Link to="/reports" aria-label="Back to reports" className="icon-btn shrink-0"><ArrowLeft size={18} /></Link>
          <div className="min-w-0">
            <h1 className="page-title">Production vs Sales</h1>
            <p className="page-subtitle">Estimated stock of each material · {periodLabel}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-secondary inline-flex items-center gap-1.5 px-3" disabled={!report || exporting} onClick={() => handleExport('excel')}>
            <FileDown size={16} /> Excel
          </button>
          <button type="button" className="btn-secondary inline-flex items-center gap-1.5 px-3" disabled={!report || exporting} onClick={() => handleExport('pdf')}>
            <FileDown size={16} /> PDF
          </button>
          <button type="button" className="btn-primary inline-flex items-center gap-1.5 px-4" disabled={!data} onClick={openEdit}>
            <Percent size={16} /> Edit Production %
          </button>
        </div>
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-semibold text-rose-700">{error}</div>}
      {loading && !data && <div className="panel px-4 py-10 text-center text-sm text-slate-500">Loading...</div>}

      {report && (
        <>
          {!data.since && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              No opening boulder is set, so this counts from your first entry. Set it on the{' '}
              <Link to="/reports/boulder-ledger" className="font-bold underline">Boulder Ledger</Link> for an exact stock.
            </div>
          )}

          <section className="grid grid-cols-2 gap-2 md:gap-3 lg:grid-cols-4">
            <StatCard compact image={TOPIC_IMAGES.boulder.image} tone="slate" label="Boulder In (lifetime)" value={formatTons(report.boulderIn)}
              hint={`Opening ${formatTons(data.opening?.weight)} + crushed ${formatTons(Number(data.crushedFromBoulder || 0) + Number(data.crushedFromDump || 0))}`} />
            <StatCard compact icon={Factory} tone="indigo" label="Est. Produced" value={hasShares ? formatTons(report.produced) : '—'}
              hint={hasShares ? `${formatPercent(report.totalPercent)} of boulder in` : 'Set the production %'} />
            <StatCard compact {...TOPIC_IMAGES.sales} tone="blue" label="Total Sold" value={formatTons(report.sold)}
              hint={report.unweighedCount ? `${report.unweighedCount} cft sales not weighed` : 'All materials'} />
            <StatCard compact icon={Package} tone={report.stock < 0 ? 'rose' : 'emerald'} label="Est. Stock" value={hasShares ? formatTons(report.stock) : '—'}
              hint="Produced − sold" />
          </section>

          {!hasShares ? (
            <section className="panel flex flex-col items-center px-4 py-10 text-center">
              <Layers className="mb-3 h-10 w-10 text-slate-300" />
              <p className="text-sm font-bold text-slate-800">Set your production %</p>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                Out of 100 ton of boulder, how much comes out as each material? For example 40mm 25%, 20mm 30%, 10mm 20%, Dust 20%.
                The stock of each material is estimated from it.
              </p>
              <button type="button" className="btn-primary mt-4 inline-flex items-center gap-1.5 px-4" onClick={openEdit}>
                <Percent size={16} /> Set Production %
              </button>
            </section>
          ) : null}

          {report.rows.length > 0 && (
            <section className="panel overflow-hidden">
              <div className="panel-header flex flex-wrap items-baseline justify-between gap-2 py-2.5">
                <h2 className="text-sm font-bold text-slate-900">Material wise</h2>
                <p className="text-xs text-slate-500">Est. produced = boulder in × production % · Est. stock = produced − sold</p>
              </div>

              {/* Phones: one card per material */}
              <ul className="divide-y divide-slate-100 md:hidden">
                {report.rows.map((row) => (
                  <li key={row.material} className="px-4 py-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-sm font-bold text-slate-900">{row.label} <span className="text-xs font-semibold text-slate-400">{row.percent ? formatPercent(row.percent) : 'No %'}</span></p>
                      <p className={`text-sm font-black ${stockTone(row.stock)}`}>{row.stock === null ? '—' : formatTons(row.stock)}</p>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Produced {row.produced === null ? '—' : formatTons(row.produced)} · Sold {formatTons(row.sold)}
                    </p>
                    {row.soldShare !== null && (
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
                        <div className={`h-full ${barTone(row.soldShare)}`} style={{ width: `${Math.min(100, row.soldShare)}%` }} />
                      </div>
                    )}
                    {row.unweighedCount > 0 && <p className="mt-1 text-[11px] text-amber-700">+ {row.unweighedCount} cft sale{row.unweighedCount === 1 ? '' : 's'} not weighed ({row.unweighedCft.toLocaleString('en-IN')} cft)</p>}
                  </li>
                ))}
              </ul>

              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left">
                  <thead>
                    <tr>
                      <th className="tbl-head px-5">Material</th>
                      <th className="tbl-head text-right">Production %</th>
                      <th className="tbl-head text-right">Est. Produced</th>
                      <th className="tbl-head text-right">Sold</th>
                      <th className="tbl-head text-right">Est. Stock</th>
                      <th className="tbl-head w-48 px-5">Sold of Produced</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((row) => (
                      <tr key={row.material} className="tbl-row">
                        <td className="px-5 py-2.5">
                          <p className="text-sm font-bold text-slate-900">{row.label}</p>
                          {row.unweighedCount > 0 && <p className="text-[11px] text-amber-700">+ {row.unweighedCount} cft sale{row.unweighedCount === 1 ? '' : 's'} not weighed ({row.unweighedCft.toLocaleString('en-IN')} cft)</p>}
                        </td>
                        <td className="px-3 py-2.5 text-right text-sm font-semibold text-slate-700">
                          {row.percent ? formatPercent(row.percent) : <button type="button" className="text-xs font-bold text-blue-600 hover:underline" onClick={openEdit}>Set %</button>}
                        </td>
                        <td className="px-3 py-2.5 text-right text-sm text-slate-700">{row.produced === null ? '—' : formatTons(row.produced)}</td>
                        <td className="px-3 py-2.5 text-right text-sm text-slate-700">{formatTons(row.sold)}</td>
                        <td className={`px-3 py-2.5 text-right text-sm font-black ${stockTone(row.stock)}`}>{row.stock === null ? '—' : formatTons(row.stock)}</td>
                        <td className="px-5 py-2.5">
                          {row.soldShare === null ? <span className="text-xs text-slate-400">—</span> : (
                            <div className="flex items-center gap-2">
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                                <div className={`h-full ${barTone(row.soldShare)}`} style={{ width: `${Math.min(100, row.soldShare)}%` }} />
                              </div>
                              <span className={`w-11 text-right text-xs font-bold ${row.soldShare > 100 ? 'text-rose-600' : 'text-slate-600'}`}>{Math.round(row.soldShare)}%</span>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                    {hasShares && report.lossPercent > 0 && (
                      <tr className="tbl-row">
                        <td className="px-5 py-2.5 text-sm font-semibold text-slate-500">Loss / Wastage</td>
                        <td className="px-3 py-2.5 text-right text-sm text-slate-500">{formatPercent(report.lossPercent)}</td>
                        <td className="px-3 py-2.5 text-right text-sm text-slate-500">{formatTons(report.loss)}</td>
                        <td className="px-3 py-2.5 text-right text-sm text-slate-400">—</td>
                        <td className="px-3 py-2.5 text-right text-sm text-slate-400">—</td>
                        <td className="px-5 py-2.5" />
                      </tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50">
                      <td className="px-5 py-2.5 text-sm font-black text-slate-900">Total</td>
                      <td className="px-3 py-2.5 text-right text-sm font-bold text-slate-900">{hasShares ? '100%' : '—'}</td>
                      <td className="px-3 py-2.5 text-right text-sm font-bold text-slate-900">{hasShares ? formatTons(report.produced) : '—'}</td>
                      <td className="px-3 py-2.5 text-right text-sm font-bold text-slate-900">{formatTons(report.sold)}</td>
                      <td className={`px-3 py-2.5 text-right text-sm font-black ${stockTone(hasShares ? report.stock : null)}`}>{hasShares ? formatTons(report.stock) : '—'}</td>
                      <td className="px-5 py-2.5" />
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-[11px] text-slate-500 md:px-5">
                An estimate from your production %. A red stock means more was sold than estimated: the % of that material may be low, or there was old stock.
              </p>
            </section>
          )}
        </>
      )}

      {editing && (
        <FormPopup
          title="Production %"
          subtitle="Out of 100 ton of boulder, how much comes out as each material"
          submitLabel={saving ? 'Saving...' : 'Save'}
          submitDisabled={saving || editTotal > 100.001}
          onSubmit={saveShares}
          onClose={() => !saving && setEditing(null)}
        >
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-3">
            {editing.map((item, index) => (
              <label key={item.material} className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-700">{item.label}</span>
                <div className="relative">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    className="input pr-7 text-right font-semibold"
                    value={item.percent}
                    placeholder="0"
                    onChange={(event) => setEditing((list) => list.map((row, i) => (i === index ? { ...row, percent: event.target.value } : row)))}
                  />
                  <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">%</span>
                </div>
              </label>
            ))}
          </div>
          <div className={`flex items-center justify-between rounded-xl border px-3 py-2 text-sm font-bold ${editTotal > 100.001 ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
            <span>Total {formatPercent(editTotal)}</span>
            <span>{editTotal > 100.001 ? 'More than 100%' : `Loss / wastage ${formatPercent(Math.max(0, 100 - editTotal))}`}</span>
          </div>
          <p className="text-[11px] text-slate-500">Leave a material empty if your plant does not make it. Whatever is left of 100% counts as loss.</p>
        </FormPopup>
      )}
    </div>
  );
}
