import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { Package, Truck, X } from 'lucide-react';
import apiClient from '../utils/api';
import { USED_FOR_OPTIONS, describeVehicle, sortVehiclesForFuel, usedForName, usedForOf } from '../utils/diesel';
import { handlePopupFormKeyDown } from '../utils/popupFormKeyboard';
import { useFloatingDropdownPosition } from '../utils/useFloatingDropdownPosition';

const TOAST_OPTIONS = {
  position: 'top-right',
  autoClose: 2200
};

const initialFormData = {
  usedFor: 'vehicle',
  vehicle: '',
  materialType: '',
  usedQty: '',
  usedDate: new Date().toISOString().slice(0, 10),
  notes: ''
};

const formatQty = (value) => Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });

const OPTION_CLASS = 'rounded-lg border px-2 py-2 text-sm font-semibold transition';
const ACTIVE_OPTION_CLASS = 'border-primary-600 bg-primary-50 text-primary-700 ring-1 ring-primary-600';
const INACTIVE_OPTION_CLASS = 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50';

function MaterialUsedForm({
  formData,
  setFormData,
  materials,
  loading,
  editingId,
  onSave,
  onClose,
  vehicleQuery,
  materialQuery,
  vehicleSectionRef,
  materialSectionRef,
  vehicleInputRef,
  materialInputRef,
  filteredVehicles,
  filteredMaterials,
  vehicleListIndex,
  materialListIndex,
  isVehicleSectionActive,
  isMaterialSectionActive,
  setVehicleListIndex,
  setMaterialListIndex,
  setIsVehicleSectionActive,
  setIsMaterialSectionActive,
  handleVehicleFocus,
  handleMaterialFocus,
  handleVehicleInputChange,
  handleMaterialInputChange,
  handleVehicleInputKeyDown,
  handleMaterialInputKeyDown,
  getVehicleDisplayName,
  getMaterialDisplayName,
  getMaterialStockText,
  selectVehicle,
  selectMaterial,
  onUsedForChange
}) {
  const vehicleDropdownStyle = useFloatingDropdownPosition(vehicleSectionRef, isVehicleSectionActive, [filteredVehicles.length, vehicleListIndex]);
  const materialDropdownStyle = useFloatingDropdownPosition(materialSectionRef, isMaterialSectionActive, [filteredMaterials.length, materialListIndex]);
  const handleCancel = typeof onClose === 'function' ? onClose : () => {};

  // Stock preview is skipped while editing: the saved entry's quantity is already out of current stock.
  const selectedMaterial = editingId ? null : materials.find((material) => material._id === formData.materialType);
  const unit = String(selectedMaterial?.unit || '').trim();
  const inStock = Number(selectedMaterial?.currentStock) || 0;
  const usedQty = Number(formData.usedQty) || 0;
  const stockAfter = Math.round((inStock - usedQty) * 100) / 100;
  const exceedsStock = Boolean(selectedMaterial) && stockAfter < 0;
  // An item not used in vehicles (a motor, a belt) is issued at the plant: no vehicle to pick
  const pickedMaterial = materials.find((material) => material._id === formData.materialType);
  const plantOnly = pickedMaterial?.usedInVehicle === false;

  return (
    <div className="flex max-h-[95vh] w-full max-w-lg flex-col overflow-hidden rounded-xl bg-white shadow-2xl md:rounded-2xl">
      <div className="flex-shrink-0 bg-gradient-to-r from-primary-700 to-primary-500 p-3 text-white md:px-5 md:py-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold md:text-xl">{editingId ? 'Edit Material Issued' : 'Add Material Issued'}</h2>
            <p className="mt-0.5 text-xs text-primary-100 md:text-sm">Diesel or material given to a vehicle, DG set or the plant</p>
          </div>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close popup" className="shrink-0 rounded-lg p-1.5 text-white transition hover:bg-white/20 md:p-2">
              <X size={22} />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-3 md:space-y-4 md:p-6">
        {plantOnly ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 ring-1 ring-slate-200">
            <span className="font-semibold text-slate-800">{pickedMaterial.name}</span> is used at the plant, so no vehicle is needed.
            {' '}To give it to vehicles, tick &quot;Used in vehicles&quot; on the item in Stock.
          </p>
        ) : (
        <div>
          <label className="label">Given To</label>
          <div className="grid grid-cols-3 gap-2">
            {USED_FOR_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => onUsedForChange(option.key)}
                aria-pressed={formData.usedFor === option.key}
                className={`${OPTION_CLASS} ${formData.usedFor === option.key ? ACTIVE_OPTION_CLASS : INACTIVE_OPTION_CLASS}`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        )}

        <div>
          <label className="label">Material *</label>
          <div
            ref={materialSectionRef}
            className="relative"
            onBlurCapture={(event) => {
              const nextFocused = event.relatedTarget;
              if (materialSectionRef.current && nextFocused instanceof Node && materialSectionRef.current.contains(nextFocused)) return;
              setIsMaterialSectionActive(false);
            }}
          >
            <div className="relative">
              <Package className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                ref={materialInputRef}
                type="text"
                value={materialQuery}
                onFocus={(event) => event.target.select()}
                onClick={() => (isMaterialSectionActive ? setIsMaterialSectionActive(false) : handleMaterialFocus())}
                onChange={handleMaterialInputChange}
                onKeyDown={handleMaterialInputKeyDown}
                className="input pl-9"
                placeholder="Type to search material"
                autoComplete="off"
              />
            </div>

            {isMaterialSectionActive && materialDropdownStyle && (
              <div
                className="fixed z-[80] overflow-hidden rounded-xl border border-amber-200 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.18)]"
                style={materialDropdownStyle}
                onClick={(event) => event.stopPropagation()}
              >
                <div className="flex items-center justify-between border-b border-amber-100 bg-gradient-to-r from-amber-50 to-yellow-50 px-3 py-2">
                  <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-700">Material List</span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-700 shadow-sm">
                    {filteredMaterials.length}
                  </span>
                </div>
                <div className="overflow-y-auto py-1" style={{ maxHeight: materialDropdownStyle.maxHeight }}>
                  {filteredMaterials.length === 0 ? (
                    <div className="px-3 py-3 text-center text-[13px] text-slate-500">No matching materials found.</div>
                  ) : (
                    filteredMaterials.map((material, index) => {
                      const isActive = index === materialListIndex;
                      const isSelected = String(formData.materialType || '') === String(material._id);
                      return (
                        <button
                          key={material._id}
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onMouseEnter={() => setMaterialListIndex(index)}
                          onClick={() => selectMaterial(material)}
                          className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[13px] transition ${
                            isActive
                              ? 'bg-yellow-200 text-amber-950'
                              : isSelected
                              ? 'bg-yellow-50 text-amber-800'
                              : 'text-slate-700 hover:bg-amber-50'
                          }`}
                        >
                          <span className="truncate font-medium">{getMaterialDisplayName(material)}</span>
                          <span className="shrink-0 rounded-full border border-amber-200 bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
                            {getMaterialStockText(material)}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {selectedMaterial && (
          <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-xl bg-slate-200 ring-1 ring-slate-200">
            {[
              { label: 'In Stock', value: `${formatQty(inStock)} ${unit}`, tone: 'text-slate-900' },
              { label: 'Used', value: usedQty > 0 ? `− ${formatQty(usedQty)} ${unit}` : '-', tone: 'text-amber-700' },
              { label: 'Stock After', value: `${formatQty(stockAfter)} ${unit}`, tone: exceedsStock ? 'text-rose-700' : 'text-emerald-700' }
            ].map((stat) => (
              <div key={stat.label} className="bg-white px-3 py-2">
                <dt className="text-[11px] font-medium text-slate-500">{stat.label}</dt>
                <dd className={`truncate text-sm font-bold ${stat.tone}`}>{stat.value}</dd>
              </div>
            ))}
          </dl>
        )}

        {!plantOnly && formData.usedFor === 'vehicle' && (
        <div>
          <label className="label">Vehicle *</label>
          <div
            ref={vehicleSectionRef}
            className="relative"
            onFocusCapture={handleVehicleFocus}
            onBlurCapture={(event) => {
              const nextFocused = event.relatedTarget;
              if (vehicleSectionRef.current && nextFocused instanceof Node && vehicleSectionRef.current.contains(nextFocused)) return;
              setIsVehicleSectionActive(false);
            }}
          >
            <div className="relative">
              <Truck className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                ref={vehicleInputRef}
                type="text"
                value={vehicleQuery}
                onFocus={(event) => event.target.select()}
                onChange={handleVehicleInputChange}
                onKeyDown={handleVehicleInputKeyDown}
                className="input pl-9"
                placeholder="Pick or type vehicle number"
                autoComplete="off"
              />
            </div>

            {isVehicleSectionActive && vehicleDropdownStyle && (
              <div
                className="fixed z-[80] overflow-hidden rounded-xl border border-amber-200 bg-white shadow-[0_18px_40px_rgba(15,23,42,0.18)]"
                style={vehicleDropdownStyle}
                onClick={(event) => event.stopPropagation()}
              >
                <div className="flex items-center justify-between border-b border-amber-100 bg-gradient-to-r from-amber-50 to-yellow-50 px-3 py-2">
                  <span className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-700">Vehicle List</span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-700 shadow-sm">
                    {filteredVehicles.length}
                  </span>
                </div>
                <div className="overflow-y-auto py-1" style={{ maxHeight: vehicleDropdownStyle.maxHeight }}>
                  {filteredVehicles.length === 0 ? (
                    <div className="px-3 py-3 text-center text-[13px] text-slate-500">No matching vehicles found.</div>
                  ) : (
                    filteredVehicles.map((vehicle, index) => {
                      const isActive = index === vehicleListIndex;
                      const isSelected = String(formData.vehicle || '') === String(vehicle._id);
                      return (
                        <button
                          key={vehicle._id}
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onMouseEnter={() => setVehicleListIndex(index)}
                          onClick={() => selectVehicle(vehicle)}
                          className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[13px] transition ${
                            isActive
                              ? 'bg-yellow-200 text-amber-950'
                              : isSelected
                              ? 'bg-yellow-50 text-amber-800'
                              : 'text-slate-700 hover:bg-amber-50'
                          }`}
                        >
                          <span className="truncate font-medium">{getVehicleDisplayName(vehicle)}</span>
                          <span className="shrink-0 text-[11px] text-slate-500">{describeVehicle(vehicle)}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Used Qty *</label>
            <div className="relative">
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={formData.usedQty}
                onChange={(event) => setFormData((prev) => ({ ...prev, usedQty: event.target.value }))}
                data-used-qty
                placeholder="0"
                className={`input ${unit ? 'pr-14' : ''}`}
              />
              {unit && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-slate-400">{unit}</span>}
            </div>
            {exceedsStock && <p className="mt-1 text-xs font-medium text-rose-600">Only {formatQty(inStock)} {unit} in stock</p>}
          </div>
          <div>
            <label className="label">Used Date</label>
            <input
              type="date"
              value={formData.usedDate}
              onChange={(event) => setFormData((prev) => ({ ...prev, usedDate: event.target.value }))}
              className="input"
            />
          </div>
        </div>

        <div>
          <label className="label">Notes</label>
          <textarea
            rows="2"
            value={formData.notes}
            onChange={(event) => setFormData((prev) => ({ ...prev, notes: event.target.value }))}
            placeholder="Optional"
            className="input resize-none"
          />
        </div>
      </div>

      <div className="flex flex-shrink-0 justify-end gap-2 border-t border-slate-200 bg-slate-50 p-3 md:gap-3 md:p-4 [&>button]:flex-1 md:[&>button]:flex-none">
        <button type="button" className="btn-secondary" onClick={handleCancel}>Cancel</button>
        <button type="button" className="btn-primary px-8" onClick={onSave} disabled={loading}>
          {loading ? 'Saving...' : editingId ? 'Update' : 'Save'}
        </button>
      </div>
    </div>
  );
}

export default function MaterialUsed({ modalOnly = false, onModalFinish = null, presetMaterialId = '', editEntry = null }) {
  const [entries, setEntries] = useState([]);
  const [vehicles, setVehicles] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [formData, setFormData] = useState(initialFormData);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [editingId, setEditingId] = useState('');
  const [error, setError] = useState('');
  const [vehicleQuery, setVehicleQuery] = useState('');
  const [materialQuery, setMaterialQuery] = useState('');
  const [isVehicleSectionActive, setIsVehicleSectionActive] = useState(false);
  const [isMaterialSectionActive, setIsMaterialSectionActive] = useState(false);
  const [vehicleListIndex, setVehicleListIndex] = useState(-1);
  const [materialListIndex, setMaterialListIndex] = useState(-1);
  const vehicleSectionRef = useRef(null);
  const materialSectionRef = useRef(null);
  const vehicleInputRef = useRef(null);
  const materialInputRef = useRef(null);

  const selectedMaterial = useMemo(
    () => materials.find((material) => material._id === formData.materialType) || null,
    [formData.materialType, materials]
  );

  const getVehicleDisplayName = (vehicle) => String(vehicle?.vehicleNumber || vehicle?.vehicleNo || '').trim();
  const getMaterialDisplayName = (material) => {
    const name = String(material?.name || material?.materialTypeName || '').trim();
    const unit = String(material?.unit || '').trim();
    return unit ? `${name} (${unit})` : name;
  };

  const getMaterialStockText = (material) => {
    const quantity = Number(material?.currentStock ?? material?.stock ?? 0);
    const unit = String(material?.unit || '').trim();
    return `${quantity.toLocaleString('en-IN', { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ''}`;
  };

  const filteredVehicles = useMemo(() => {
    const searchValue = String(vehicleQuery || '').trim().toLowerCase();
    if (!searchValue) return vehicles;
    // The box still holding the picked vehicle is not a search: list them all to switch
    const picked = vehicles.find((vehicle) => vehicle._id === formData.vehicle);
    if (picked && getVehicleDisplayName(picked).toLowerCase() === searchValue) return vehicles;
    return vehicles.filter((vehicle) => getVehicleDisplayName(vehicle).toLowerCase().includes(searchValue));
  }, [vehicles, vehicleQuery, formData.vehicle]);

  const filteredMaterials = useMemo(() => {
    const searchValue = String(materialQuery || '').trim().toLowerCase();
    if (!searchValue) return materials;
    // The box opens holding Diesel (or the picked item): show every item, not just that one
    if (selectedMaterial && getMaterialDisplayName(selectedMaterial).toLowerCase() === searchValue) return materials;
    return materials.filter((material) => getMaterialDisplayName(material).toLowerCase().includes(searchValue));
  }, [materials, materialQuery, selectedMaterial]);

  const resetForm = () => {
    setFormData(initialFormData);
    setEditingId('');
    setVehicleQuery('');
    setMaterialQuery('');
    setVehicleListIndex(-1);
    setMaterialListIndex(-1);
    setIsVehicleSectionActive(false);
    setIsMaterialSectionActive(false);
  };

  const fetchEntries = async (searchValue = search) => {
    try {
      setFetching(true);
      setError('');
      const response = await apiClient.get('/material-used', { params: { search: searchValue } });
      setEntries(Array.isArray(response?.data) ? response.data : Array.isArray(response) ? response : []);
    } catch (err) {
      setError(err.message || 'Error fetching material issued entries');
    } finally {
      setFetching(false);
    }
  };

  // A new entry starts with the item it was opened from (an item's report), otherwise Diesel: it is what is given out most
  const prefillDiesel = (materialList) => {
    const preset = (presetMaterialId && materialList.find((material) => String(material._id) === String(presetMaterialId)))
      || materialList.find((material) => material.isDiesel);
    if (!preset) return;
    setFormData((prev) => (prev.materialType ? prev : { ...prev, materialType: preset._id }));
    setMaterialQuery((prev) => prev || getMaterialDisplayName(preset));
  };

  const fetchOptions = async ({ prefill = false } = {}) => {
    try {
      const [vehicleResponse, materialResponse] = await Promise.all([
        apiClient.get('/vehicles'),
        apiClient.get('/products')
      ]);
      const materialList = Array.isArray(materialResponse?.data)
        ? materialResponse.data
        : Array.isArray(materialResponse)
        ? materialResponse
        : [];
      setVehicles(sortVehiclesForFuel(Array.isArray(vehicleResponse) ? vehicleResponse : []));
      setMaterials(materialList);
      if (prefill) prefillDiesel(materialList);
    } catch (err) {
      setError(err.message || 'Error loading material options');
    }
  };

  useEffect(() => {
    fetchEntries('');
    fetchOptions({ prefill: true });
  }, []);

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      fetchEntries(search);
    }, 250);

    return () => clearTimeout(timeoutId);
  }, [search]);

  const handleSave = async () => {
    const usedFor = selectedMaterial?.usedInVehicle === false ? 'other' : formData.usedFor;
    if (usedFor === 'vehicle' && !formData.vehicle) {
      toast.error('Select the vehicle from the list', TOAST_OPTIONS);
      return;
    }

    if (!formData.materialType) {
      toast.error('Material type is required', TOAST_OPTIONS);
      return;
    }

    if (!(Number(formData.usedQty) > 0)) {
      toast.error('Used quantity must be greater than 0', TOAST_OPTIONS);
      return;
    }

    if (!editingId && selectedMaterial && Number(formData.usedQty) > Number(selectedMaterial.currentStock || 0)) {
      toast.error(`Only ${getMaterialStockText(selectedMaterial)} in stock`, TOAST_OPTIONS);
      return;
    }

    const payload = {
      usedFor,
      vehicle: usedFor === 'vehicle' ? formData.vehicle : null,
      materialType: formData.materialType,
      usedQty: Number(formData.usedQty),
      usedDate: formData.usedDate || undefined,
      notes: formData.notes
    };

    try {
      setLoading(true);
      if (editingId) {
        await apiClient.put(`/material-used/${editingId}`, payload);
        toast.success('Material issued entry updated successfully', TOAST_OPTIONS);
      } else {
        await apiClient.post('/material-used', payload);
        toast.success('Material issued entry added successfully', TOAST_OPTIONS);
      }
      resetForm();
      await fetchEntries();
      await fetchOptions({ prefill: true });
      if (modalOnly && onModalFinish) {
        onModalFinish();
      }
    } catch (err) {
      toast.error(err.message || 'Error saving material issued entry', TOAST_OPTIONS);
    } finally {
      setLoading(false);
    }
  };

  const handleEdit = (entry) => {
    setEditingId(entry._id);
    setFormData({
      usedFor: usedForOf(entry),
      vehicle: entry.vehicle?._id || '',
      materialType: entry.materialType?._id || '',
      usedQty: entry.usedQty || '',
      usedDate: entry.usedDate ? new Date(entry.usedDate).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
      notes: entry.notes || ''
    });
    setVehicleQuery(entry.vehicleNo || '');
    setMaterialQuery(entry.materialTypeName || entry.materialType?.name || '');
  };

  // The whole list opens on focus; Enter only picks a vehicle once something is typed or an arrow key moved the highlight
  const handleVehicleFocus = () => {
    setIsVehicleSectionActive(true);
    setVehicleListIndex(vehicleQuery.trim() && filteredVehicles.length > 0 ? 0 : -1);
  };

  // Opened from a list's Edit button: start on that entry
  const editEntryId = editEntry?._id;
  const editLoaded = useRef(null);
  useEffect(() => {
    if (!editEntry || editLoaded.current === editEntryId) return;
    editLoaded.current = editEntryId;
    handleEdit(editEntry);
  });

  const handleUsedForChange = (usedFor) => {
    setFormData((prev) => (prev.usedFor === usedFor ? prev : { ...prev, usedFor }));
  };



  const handleMaterialFocus = () => {
    setIsMaterialSectionActive(true);
    setMaterialListIndex(filteredMaterials.length > 0 ? 0 : -1);
  };

  const selectVehicle = (vehicle) => {
    setFormData((prev) => ({ ...prev, vehicle: vehicle?._id || '' }));
    setVehicleQuery(vehicle ? getVehicleDisplayName(vehicle) : '');
    setIsVehicleSectionActive(false);
  };

  const selectMaterial = (material) => {
    setFormData((prev) => {
      const previous = materials.find((item) => item._id === prev.materialType);
      const backToVehicle = previous?.usedInVehicle === false && material?.usedInVehicle !== false;
      return { ...prev, materialType: material?._id || '', usedFor: backToVehicle ? 'vehicle' : prev.usedFor };
    });
    setMaterialQuery(material ? getMaterialDisplayName(material) : '');
    setIsMaterialSectionActive(false);
  };

  const handleVehicleInputChange = (event) => {
    const value = event.target.value;
    setVehicleQuery(value);
    setIsVehicleSectionActive(true);
    setVehicleListIndex(value.trim() ? 0 : -1);
    if (!value.trim()) {
      setFormData((prev) => ({ ...prev, vehicle: '' }));
      return;
    }
    const exactMatch = vehicles.find((vehicle) => getVehicleDisplayName(vehicle).toLowerCase() === value.trim().toLowerCase());
    setFormData((prev) => ({ ...prev, vehicle: exactMatch?._id || '' }));
  };

  const handleMaterialInputChange = (event) => {
    const value = event.target.value;
    setMaterialQuery(value);
    setIsMaterialSectionActive(true);
    if (!value.trim()) {
      setFormData((prev) => ({ ...prev, materialType: '' }));
      return;
    }
    const exactMatch = materials.find((material) => getMaterialDisplayName(material).toLowerCase() === value.trim().toLowerCase());
    setFormData((prev) => ({ ...prev, materialType: exactMatch?._id || '' }));
  };

  const handleVehicleInputKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setIsVehicleSectionActive(true);
      setVehicleListIndex((prev) => (filteredVehicles.length === 0 ? -1 : prev < filteredVehicles.length - 1 ? prev + 1 : 0));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setIsVehicleSectionActive(true);
      setVehicleListIndex((prev) => (filteredVehicles.length === 0 ? -1 : prev > 0 ? prev - 1 : filteredVehicles.length - 1));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (isVehicleSectionActive && filteredVehicles.length > 0 && vehicleListIndex !== -1) {
        selectVehicle(filteredVehicles[vehicleListIndex]);
      }
      focusQuantity();
    }
  };

  const handleMaterialInputKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setIsMaterialSectionActive(true);
      setMaterialListIndex((prev) => (filteredMaterials.length === 0 ? -1 : prev < filteredMaterials.length - 1 ? prev + 1 : 0));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setIsMaterialSectionActive(true);
      setMaterialListIndex((prev) => (filteredMaterials.length === 0 ? -1 : prev > 0 ? prev - 1 : filteredMaterials.length - 1));
      return;
    }
    if (event.key === 'Enter' && isMaterialSectionActive && filteredMaterials.length > 0) {
      event.preventDefault();
      const material = filteredMaterials[materialListIndex] || filteredMaterials[0];
      selectMaterial(material);
      // Next: the vehicle when this item goes to vehicles and Vehicle is chosen, otherwise the quantity
      requestAnimationFrame(() => {
        if (vehicleInputRef.current && material?.usedInVehicle !== false) vehicleInputRef.current.focus();
        else focusQuantity();
      });
    }
  };

  const focusQuantity = () => {
    requestAnimationFrame(() => {
      materialInputRef.current?.closest('form')?.querySelector('input[data-used-qty]')?.focus();
    });
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Delete this material issued entry?')) {
      return;
    }

    try {
      await apiClient.delete(`/material-used/${id}`);
      toast.success('Material issued entry deleted successfully', TOAST_OPTIONS);
      if (editingId === id) {
        resetForm();
      }
      await fetchEntries();
      await fetchOptions();
    } catch (err) {
      toast.error(err.message || 'Error deleting material issued entry', TOAST_OPTIONS);
    }
  };

  const pageContent = (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <div className="rounded-[28px] border border-slate-200 bg-[linear-gradient(135deg,rgba(255,255,255,0.98),rgba(245,243,255,0.96),rgba(238,242,255,0.94))] p-6 shadow-[0_28px_70px_rgba(15,23,42,0.08)]">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.24em] text-violet-500">Voucher</p>
            <h1 className="mt-2 text-3xl font-bold text-slate-900">Material Issued</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">Use this voucher when purchased material is consumed. Stock reduces automatically against the selected material.</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Total Entries</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{entries.length}</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Selected Unit</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{selectedMaterial?.unit || '-'}</p>
            </div>
          </div>
        </div>
      </div>

      <MaterialUsedForm
        formData={formData}
        setFormData={setFormData}
        materials={materials}
        loading={loading}
        editingId={editingId}
        onSave={handleSave}
        onClose={resetForm}
        vehicleQuery={vehicleQuery}
        materialQuery={materialQuery}
        vehicleSectionRef={vehicleSectionRef}
        materialSectionRef={materialSectionRef}
        vehicleInputRef={vehicleInputRef}
        materialInputRef={materialInputRef}
        filteredVehicles={filteredVehicles}
        filteredMaterials={filteredMaterials}
        vehicleListIndex={vehicleListIndex}
        materialListIndex={materialListIndex}
        isVehicleSectionActive={isVehicleSectionActive}
        isMaterialSectionActive={isMaterialSectionActive}
        setVehicleListIndex={setVehicleListIndex}
        setMaterialListIndex={setMaterialListIndex}
        setIsVehicleSectionActive={setIsVehicleSectionActive}
        setIsMaterialSectionActive={setIsMaterialSectionActive}
        handleVehicleFocus={handleVehicleFocus}
        handleMaterialFocus={handleMaterialFocus}
        handleVehicleInputChange={handleVehicleInputChange}
        handleMaterialInputChange={handleMaterialInputChange}
        handleVehicleInputKeyDown={handleVehicleInputKeyDown}
        handleMaterialInputKeyDown={handleMaterialInputKeyDown}
        getVehicleDisplayName={getVehicleDisplayName}
        getMaterialDisplayName={getMaterialDisplayName}
        getMaterialStockText={getMaterialStockText}
        selectVehicle={selectVehicle}
        selectMaterial={selectMaterial}
        onUsedForChange={handleUsedForChange}
      />

      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-[0_24px_60px_rgba(15,23,42,0.08)]">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-lg font-bold text-slate-900">Material Usage History</p>
            <p className="mt-1 text-sm text-slate-500">Search by vehicle number, material name, or notes.</p>
          </div>
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search material issued..."
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-violet-400 focus:ring-2 focus:ring-violet-100 md:max-w-xs"
          />
        </div>

        {error && (
          <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        )}

        <div className="mt-5 overflow-x-auto">
          <table className="min-w-full border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-slate-600">
                <th className="border-y border-slate-200 px-4 py-3 font-semibold">Used Date</th>
                <th className="border-y border-slate-200 px-4 py-3 font-semibold">Given To</th>
                <th className="border-y border-slate-200 px-4 py-3 font-semibold">Material Type</th>
                <th className="border-y border-slate-200 px-4 py-3 font-semibold">Used Qty</th>
                <th className="border-y border-slate-200 px-4 py-3 font-semibold">Notes</th>
                <th className="border-y border-slate-200 px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {fetching ? (
                <tr>
                  <td colSpan="6" className="px-4 py-10 text-center text-slate-500">Loading material issued entries...</td>
                </tr>
              ) : entries.length === 0 ? (
                <tr>
                  <td colSpan="6" className="px-4 py-10 text-center text-slate-500">No material issued entries found.</td>
                </tr>
              ) : (
                entries.map((entry) => (
                  <tr key={entry._id} className="border-b border-slate-100 hover:bg-slate-50/80">
                    <td className="px-4 py-3 text-slate-700">
                      {entry.usedDate ? new Date(entry.usedDate).toLocaleDateString('en-GB') : '-'}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800">{usedForName(entry) || 'Plant / Other'}</td>
                    <td className="px-4 py-3 text-slate-700">{entry.materialTypeName || entry.materialType?.name || '-'}</td>
                    <td className="px-4 py-3 text-slate-700">{entry.usedQty} {entry.unit || entry.materialType?.unit || ''}</td>
                    <td className="px-4 py-3 text-slate-600">{entry.notes || '-'}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => handleEdit(entry)}
                          className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 transition hover:bg-slate-100"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(entry._id)}
                          className="rounded-lg border border-rose-200 px-3 py-1.5 font-medium text-rose-700 transition hover:bg-rose-50"
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );

  if (modalOnly) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 md:p-4" onClick={onModalFinish}>
        <div className="w-full max-w-lg" onClick={(event) => event.stopPropagation()}>
          <form onSubmit={(event) => { event.preventDefault(); handleSave(); }} onKeyDown={(e) => handlePopupFormKeyDown(e, onModalFinish)}>
            <MaterialUsedForm
              formData={formData}
              setFormData={setFormData}
              materials={materials}
              loading={loading}
              editingId={editingId}
              onSave={handleSave}
              onClose={onModalFinish}
              vehicleQuery={vehicleQuery}
              materialQuery={materialQuery}
              vehicleSectionRef={vehicleSectionRef}
              materialSectionRef={materialSectionRef}
              vehicleInputRef={vehicleInputRef}
              materialInputRef={materialInputRef}
              filteredVehicles={filteredVehicles}
              filteredMaterials={filteredMaterials}
              vehicleListIndex={vehicleListIndex}
              materialListIndex={materialListIndex}
              isVehicleSectionActive={isVehicleSectionActive}
              isMaterialSectionActive={isMaterialSectionActive}
              setVehicleListIndex={setVehicleListIndex}
              setMaterialListIndex={setMaterialListIndex}
              setIsVehicleSectionActive={setIsVehicleSectionActive}
              setIsMaterialSectionActive={setIsMaterialSectionActive}
              handleVehicleFocus={handleVehicleFocus}
              handleMaterialFocus={handleMaterialFocus}
              handleVehicleInputChange={handleVehicleInputChange}
              handleMaterialInputChange={handleMaterialInputChange}
              handleVehicleInputKeyDown={handleVehicleInputKeyDown}
              handleMaterialInputKeyDown={handleMaterialInputKeyDown}
              getVehicleDisplayName={getVehicleDisplayName}
              getMaterialDisplayName={getMaterialDisplayName}
              getMaterialStockText={getMaterialStockText}
              selectVehicle={selectVehicle}
              selectMaterial={selectMaterial}
              onUsedForChange={handleUsedForChange}
            />
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top,rgba(139,92,246,0.12),transparent_25%),linear-gradient(180deg,#f8fafc_0%,#eef2ff_42%,#f8fafc_100%)] px-4 py-6">
      {pageContent}
    </div>
  );
}
