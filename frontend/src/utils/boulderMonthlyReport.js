import { formatRangeLabel } from '../components/CustomRangePopup';
import { downloadExcelSheets, getExportFileName } from './excelExport';
import { downloadPdfSections } from './pdfExport';
import { getMaterialOptions } from './materials';

const TON_FORMAT = '#,##0.00';
// Material columns that fit one landscape A4 page; more go in a further table
const MATERIALS_PER_TABLE = 10;

const toTons = (kg) => Number(kg || 0) / 1000;

const formatMonth = (key) => {
  const [year, month] = key.split('-').map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
};

// Every month of the period, also the ones with no entries
const listMonths = (from, to) => {
  const [endYear, endMonth] = to.split('-').map(Number);
  let [year, month] = from.split('-').map(Number);
  const months = [];
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
};

const chunk = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size));

const tonColumn = (key, header, value, width = 14) => ({ key, header, type: 'number', format: TON_FORMAT, width, value });

// GET /boulders/monthly-report → the three tables: production vs sales, sales by material each month, material totals
export const buildMonthlyTables = (report, from, to, user) => {
  const byMonth = new Map(listMonths(from, to).map((key) => [key, {
    key, label: formatMonth(key), entries: 0, dump: 0, produced: 0, sold: 0, trips: 0, materials: {}
  }]));
  (report.boulders || []).forEach((item) => { if (byMonth.has(item.month)) byMonth.get(item.month).entries = toTons(item.weight); });
  (report.fromDump || []).forEach((item) => { if (byMonth.has(item.month)) byMonth.get(item.month).dump = toTons(item.weight); });

  const materialMap = new Map();
  let unweighedSales = 0;
  let unweighedCft = 0;
  (report.sales || []).forEach((item) => {
    const row = byMonth.get(item.month);
    if (!row) return;
    const tons = toTons(item.weight);
    row.sold += tons;
    row.trips += item.count;
    row.materials[item.material] = (row.materials[item.material] || 0) + tons;
    const material = materialMap.get(item.material) || { value: item.material, trips: 0, tons: 0 };
    material.trips += item.count;
    material.tons += tons;
    materialMap.set(item.material, material);
    unweighedSales += item.unweighedCount;
    unweighedCft += item.unweighedCft;
  });

  const rows = [...byMonth.values()].map((row) => ({ ...row, produced: row.entries + row.dump }));
  const sum = (key) => rows.reduce((total, row) => total + row[key], 0);
  const total = { entries: sum('entries'), dump: sum('dump'), produced: sum('produced'), sold: sum('sold'), trips: sum('trips') };
  const percent = (part, whole) => (whole > 0 ? (part / whole) * 100 : '');

  // The usual order (60mm, 40mm, 20mm ... dust), then any other material
  const options = getMaterialOptions(user);
  const orderOf = (value) => {
    const index = options.findIndex((option) => option.value === value);
    return index < 0 ? options.length : index;
  };
  const materials = [...materialMap.values()]
    .map((material) => ({
      ...material,
      label: options.find((option) => option.value === material.value)?.label || material.value.toUpperCase()
    }))
    .sort((a, b) => orderOf(a.value) - orderOf(b.value) || a.label.localeCompare(b.label));

  const monthColumn = { key: 'month', header: 'Month', width: 14, value: (row) => row.label };
  // Material values are typed by the owner, so the keys get a prefix that no other column has
  const materialColumns = materials.map((material) => tonColumn(`m:${material.value}`, `${material.label} (Ton)`, (row) => row.materials[material.value] || ''));
  const materialTotals = {
    ...Object.fromEntries(materials.map((material) => [`m:${material.value}`, material.tons])),
    sold: total.sold
  };
  const soldColumn = tonColumn('sold', 'Total Sales (Ton)', (row) => row.sold, 18);

  return {
    isEmpty: total.produced === 0 && total.trips === 0,
    note: unweighedSales > 0
      ? `Not counted in tons: ${unweighedSales} sale${unweighedSales === 1 ? '' : 's'} with no weight (${unweighedCft.toLocaleString('en-IN', { maximumFractionDigits: 2 })} cft)`
      : '',
    comparison: {
      title: 'Monthly Production vs Sales',
      sheet: 'Production vs Sales',
      columns: [
        monthColumn,
        tonColumn('entries', 'Boulder Entries (Ton)', (row) => row.entries, 20),
        tonColumn('dump', 'From Dump (Ton)', (row) => row.dump, 17),
        tonColumn('produced', 'Total Production (Ton)', (row) => row.produced, 22),
        { key: 'trips', header: 'Sales Trips', type: 'number', format: '#,##0', width: 12, value: (row) => row.trips },
        tonColumn('sold', 'Total Sales (Ton)', (row) => row.sold, 18),
        tonColumn('difference', 'Production - Sales (Ton)', (row) => row.produced - row.sold, 23),
        { key: 'percent', header: 'Sales % of Production', type: 'number', format: '#,##0.0', width: 21, value: (row) => percent(row.sold, row.produced) }
      ],
      rows,
      totals: { ...total, difference: total.produced - total.sold, percent: percent(total.sold, total.produced) }
    },
    monthly: {
      title: 'Material Wise Sales by Month',
      sheet: 'Material by Month',
      columns: [monthColumn, ...materialColumns, soldColumn],
      pdfColumnSets: chunk(materialColumns, MATERIALS_PER_TABLE).map((part, index, all) => (
        [monthColumn, ...part, ...(index === all.length - 1 ? [soldColumn] : [])]
      )),
      rows,
      totals: materialTotals
    },
    materials: {
      title: 'Material Wise Sales Total',
      sheet: 'Material Total',
      columns: [
        { key: 'material', header: 'Material', width: 18, value: (row) => row.label },
        { key: 'trips', header: 'Sales Trips', type: 'number', format: '#,##0', width: 12, value: (row) => row.trips },
        tonColumn('tons', 'Sales (Ton)', (row) => row.tons, 16),
        { key: 'percent', header: '% of Sales', type: 'number', format: '#,##0.0', width: 12, value: (row) => percent(row.tons, total.sold) }
      ],
      rows: materials,
      totals: { trips: total.trips, tons: total.sold, percent: total.sold > 0 ? 100 : '' }
    }
  };
};

/** Download the report as 'pdf' or 'excel'. Returns false when the period has nothing in it. */
export const exportBoulderMonthlyReport = async ({ report, from, to, format, user, companyName }) => {
  const { isEmpty, note, comparison, monthly, materials } = buildMonthlyTables(report, from, to, user);
  if (isEmpty) return false;

  const name = 'Boulder Monthly Report';
  const heading = `${companyName ? `${companyName} - ` : ''}${name}`;
  const period = formatRangeLabel(from, to);
  const hasSales = materials.rows.length > 0;

  if (format === 'pdf') {
    await downloadPdfSections({
      fileName: getExportFileName(name, from, to, 'pdf'),
      title: heading,
      subtitle: [period, 'Production = boulder entries + boulder fed from the dump. Sales = net weight sold.', note],
      sections: [
        comparison,
        ...(hasSales ? monthly.pdfColumnSets.map((columns, index) => ({ ...monthly, columns, title: index === 0 ? monthly.title : `${monthly.title} (continued)` })) : []),
        ...(hasSales ? [materials] : [])
      ]
    });
  } else {
    await downloadExcelSheets({
      fileName: getExportFileName(name, from, to),
      sheets: [comparison, ...(hasSales ? [monthly, materials] : [])].map((table) => ({
        ...table,
        titleLines: [`${heading} - ${table.title}`, period, note].filter(Boolean)
      }))
    });
  }
  return true;
};
