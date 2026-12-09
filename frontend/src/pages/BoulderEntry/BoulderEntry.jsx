import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Building2, Camera, ChevronDown, Eye, Loader2, Plus, Scale, Truck, Upload } from 'lucide-react';
import { toast } from 'react-toastify';
import apiClient from '../../utils/api';
import { useAuth } from '../../context/AuthContext';
import { handlePopupFormKeyDown } from '../../utils/popupFormKeyboard';
import { useFloatingDropdownPosition } from '../../utils/useFloatingDropdownPosition';
import { getSmartVehicleMatch, normalizeVehicleValue } from '../../utils/vehicleMatching';
import DocumentScannerPreview from '../../components/DocumentScannerPreview';
import FormPopup from '../../components/FormPopup';
import FormSection from '../../components/FormSection';
import OptionList from '../../components/OptionList';
import Segmented from '../../components/Segmented';
import AddVehiclePopup from '../Vehicle/component/AddVehiclePopup';
import AddSupplierPopup from './AddSupplierPopup';

const isCompleteVehicleNumber = (value) => normalizeVehicleValue(value).length >= 9;

const formatDateForInput = (value = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const formatTimeForInput = (value = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const hours = `${date.getHours()}`.padStart(2, '0');
  const minutes = `${date.getMinutes()}`.padStart(2, '0');
  return `${hours}:${minutes}`;
};

const initialFormData = {
  entryMode: 'single',
  vehicleId: '',
  partyId: '',
  vehicleNo: '',
  partyName: '',
  // Boulder from our own quarry / own work: no supplier and nothing owed for the boulder
  ownBoulder: false,
  boulderDate: formatDateForInput(),
  // Both optional
  slipNo: '',
  rstNo: '',
  entryTime: '',
  exitTime: '',
  tareWeight: '',
  grossWeight: '',
  netWeight: '',
  averageWeightTon: '',
  tripCount: '',
  // Empty until picked: goes by whichever boulder rate the supplier has
  boulderRateBasis: '',
  // Per-trip transport with several locations: the one this load came from
  transportLocation: '',
  // Blasting of this load by another supplier: that supplier and its rate per ton (blank rate = the supplier's own rate)
  blastingPartyId: '',
  blastingRatePerTon: '',
  slipImg: ''
};

const BOULDER_RATE_BASES = [
  { value: 'per_ton', label: 'Per Ton' },
  { value: 'per_trip', label: 'Per Trip' }
];

// The supplier's boulder rates; a non-supplier has none
const getSupplierRates = (party) => {
  const isSupplier = party?.type === 'supplier';
  const toRate = (value) => (isSupplier ? Math.max(0, Number(value || 0) || 0) : 0);
  return {
    perTon: toRate(party?.boulderRatePerTon),
    perTrip: toRate(party?.boulderRatePerTrip)
  };
};

/**
 * Transport for the load, from the vehicle's pay terms. A hired vehicle paid per ton or per trip costs that much and is
 * paid to its owner; a per-trip rate is the picked location's, or the only location's. My own vehicle, one on monthly
 * rent, or one paid per km adds nothing here.
 */
const getVehicleTransport = (vehicle, transportLocation = '') => {
  const none = { transport: 0, transportBasis: 'per_ton', tripLocations: [], ownerId: '', isMonthly: false };
  if (vehicle?.ownership !== 'hired' || !vehicle?.partyId) return none;

  const ownerId = String(typeof vehicle.partyId === 'object' ? vehicle.partyId._id : vehicle.partyId);
  const toRate = (value) => Math.max(0, Number(value || 0) || 0);
  if (vehicle.hireBasis === 'per_month') return { ...none, ownerId, isMonthly: true };
  if (vehicle.hireBasis === 'per_ton') return { ...none, ownerId, transport: toRate(vehicle.hireRate) };
  if (vehicle.hireBasis === 'per_trip') {
    const tripLocations = vehicle.tripRates || [];
    const trip = tripLocations.find((row) => row.location === transportLocation) || (tripLocations.length === 1 ? tripLocations[0] : null);
    return { ...none, ownerId, transport: toRate(trip?.rate), transportBasis: 'per_trip', tripLocations };
  }
  return { ...none, ownerId };
};

const getDefaultRateBasis = (rates) => (rates.perTon <= 0 && rates.perTrip > 0 ? 'per_trip' : 'per_ton');

const describeSupplierRates = (party) => {
  const rates = getSupplierRates(party);
  return [
    rates.perTon > 0 ? `₹${rates.perTon.toLocaleString('en-IN')} / ton` : '',
    rates.perTrip > 0 ? `₹${rates.perTrip.toLocaleString('en-IN')} / trip` : ''
  ].filter(Boolean).join(' · ');
};

// The supplier list's first choice: no supplier, for boulder from our own quarry / own work
const NA_SUPPLIER_ID = '__na__';
const NA_SUPPLIER = { _id: NA_SUPPLIER_ID, name: 'N/A' };
const NA_LABEL = 'N/A';

const toPartyId = (value) => String((typeof value === 'object' ? value?._id : value) || '');

const getBlastingRate = (party) => Math.max(0, Number(party?.blastingRatePerTon || 0) || 0);

const formatRupees = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const sortVehiclesByTypePreference = (vehicles, preferredType) => [...vehicles].sort((a, b) => {
  const aPreferred = a?.vehicleType === preferredType ? 0 : 1;
  const bPreferred = b?.vehicleType === preferredType ? 0 : 1;
  if (aPreferred !== bPreferred) return aPreferred - bPreferred;

  return String(a?.vehicleNo || a?.vehicleNumber || '').localeCompare(String(a?.vehicleNo || a?.vehicleNumber || ''));
});

// weighment: a closed weighbridge ticket to make this entry from (weights, RST and times come from the kanta)
export default function BoulderEntry({ onModalFinish = null, editingEntry = null, weighment = null }) {
  const { user } = useAuth();
  // Settings → "We manage our own boulder": a new entry starts with supplier N/A
  const ownBoulderDefault = Boolean(user?.ownBoulderDefault);
  const startForm = useMemo(() => ({ ...initialFormData, ownBoulder: ownBoulderDefault }), [ownBoulderDefault]);
  const [formData, setFormData] = useState(startForm);
  // Weights read from the weighbridge; every change to them is put back
  const lockedWeightsRef = useRef(null);
  const weighmentVehiclePickedRef = useRef(false);
  const [vehicleQuery, setVehicleQuery] = useState('');
  const [vehicles, setVehicles] = useState([]);
  const [parties, setParties] = useState([]);
  const [partyQuery, setPartyQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [uploadingSlip, setUploadingSlip] = useState(false);
  const [isOcrLoading, setIsOcrLoading] = useState(false);
  const [ocrMode, setOcrMode] = useState('');
  const [showVehicleForm, setShowVehicleForm] = useState(false);
  const [showSupplierForm, setShowSupplierForm] = useState(false);
  const [isVehicleSectionActive, setIsVehicleSectionActive] = useState(false);
  const [isPartySectionActive, setIsPartySectionActive] = useState(false);
  const [vehicleListIndex, setVehicleListIndex] = useState(-1);
  const [partyListIndex, setPartyListIndex] = useState(-1);
  const [scannerState, setScannerState] = useState(null);
  const [ocrVehicleMismatch, setOcrVehicleMismatch] = useState(null);
  const vehicleSectionRef = useRef(null);
  const vehicleInputRef = useRef(null);
  const partySectionRef = useRef(null);
  const partyInputRef = useRef(null);
  const dateInputRef = useRef(null);
  const ocrFileInputRef = useRef(null);
  const ocrCameraInputRef = useRef(null);
  
  const getVehicleDisplayName = (vehicle) => String(vehicle?.vehicleNumber || vehicle?.vehicleNo || '').trim();
  const getPartyDisplayName = (party) => String(party?.partyName || party?.name || '').trim();
  const getVehiclePartyId = (vehicle) => (
    typeof vehicle?.partyId === 'object'
      ? vehicle?.partyId?._id || ''
      : vehicle?.partyId || ''
  );
  const isEditing = Boolean(editingEntry?._id);
  const isBulkMode = formData.entryMode === 'bulk';

  const selectedParty = useMemo(() => {
    const normalizedPartyName = String(formData.partyName || '').trim().toLowerCase();
    if (!normalizedPartyName) return null;

    return parties.find((party) => (
      String(party?.partyName || party?.name || '').trim().toLowerCase() === normalizedPartyName
    )) || null;
  }, [formData.partyName, parties]);

  const supplierRates = useMemo(() => getSupplierRates(selectedParty), [selectedParty]);
  const boulderVehicle = useMemo(() => {
    const typed = String(formData.vehicleNo || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    return vehicles.find((vehicle) => String(vehicle._id) === String(formData.vehicleId || ''))
      || (typed ? vehicles.find((vehicle) => String(vehicle.vehicleNo || '').replace(/[^A-Z0-9]/gi, '').toUpperCase() === typed) : null)
      || null;
  }, [vehicles, formData.vehicleId, formData.vehicleNo]);
  const vehicleTransport = useMemo(() => getVehicleTransport(boulderVehicle, formData.transportLocation), [boulderVehicle, formData.transportLocation]);
  const transportOwnerName = getPartyDisplayName(parties.find((party) => String(party._id) === vehicleTransport.ownerId)) || 'the vehicle owner';
  const boulderRateBasis = formData.boulderRateBasis || getDefaultRateBasis(supplierRates);
  const boulderRate = boulderRateBasis === 'per_trip' ? supplierRates.perTrip : supplierRates.perTon;

  // Bulk mode total in kg: trips x average weight per trip (entered in tons).
  const bulkTotalWeight = useMemo(() => {
    const trips = Math.floor(Number(formData.tripCount || 0));
    const averageTon = Number(formData.averageWeightTon || 0);
    if (!Number.isFinite(trips) || trips <= 0 || !Number.isFinite(averageTon) || averageTon <= 0) return 0;
    return trips * averageTon * 1000;
  }, [formData.averageWeightTon, formData.tripCount]);

  // A per-ton rate goes on the net weight; a per-trip rate on the trips (one for a single entry)
  const payableTons = Math.max(0, (isBulkMode ? bulkTotalWeight : Number(formData.netWeight || 0)) / 1000) || 0;
  const payableTrips = isBulkMode ? Math.max(0, Math.floor(Number(formData.tripCount || 0)) || 0) : 1;
  const boulderAmount = (boulderRateBasis === 'per_trip' ? payableTrips : payableTons) * boulderRate;
  const transportAmount = (vehicleTransport.transportBasis === 'per_trip' ? payableTrips : payableTons) * vehicleTransport.transport;
  // Suppliers ticked "does blasting"; an entry being edited keeps its own even if that tick was taken off since
  const blastingParties = parties.filter((party) => (party.type === 'supplier' && party.doesBlasting) || (formData.blastingPartyId && String(party._id) === String(formData.blastingPartyId)));
  const blastingParty = formData.blastingPartyId ? parties.find((party) => String(party._id) === String(formData.blastingPartyId)) || null : null;
  const showBlasting = blastingParties.length > 0 || Boolean(formData.blastingPartyId);
  const blastingRate = !formData.blastingPartyId
    ? 0
    : String(formData.blastingRatePerTon ?? '').trim() !== ''
      ? Math.max(0, Number(formData.blastingRatePerTon) || 0)
      : getBlastingRate(blastingParty);
  const blastingAmount = payableTons * blastingRate;
  const boulderTotalAmount = boulderAmount + transportAmount + blastingAmount;
  // Transport or blasting is paid to someone else, so the load's total is shown under them
  const hasExtraCharges = vehicleTransport.transport > 0 || Boolean(formData.blastingPartyId);

  useEffect(() => {
    fetchVehicles();
    fetchParties();
  }, []);

  useEffect(() => {
    requestAnimationFrame(() => {
      dateInputRef.current?.focus();
    });
  }, []);

  useEffect(() => {
    if (!editingEntry?._id) {
      if (weighment) {
        const times = [weighment.first?.at, weighment.second?.at].filter(Boolean).sort((a, b) => new Date(a) - new Date(b));
        const weights = {
          grossWeight: String(weighment.grossKg ?? ''),
          tareWeight: String(weighment.tareKg ?? ''),
          netWeight: String(weighment.netKg ?? '')
        };
        lockedWeightsRef.current = weights;
        weighmentVehiclePickedRef.current = false;
        setFormData({
          ...startForm,
          ...weights,
          entryMode: 'single',
          vehicleNo: String(weighment.vehicleNo || '').toUpperCase(),
          rstNo: String(weighment.rstNo || ''),
          entryTime: times[0] ? formatTimeForInput(times[0]) : '',
          exitTime: times[1] ? formatTimeForInput(times[1]) : '',
          weighmentId: weighment._id
        });
        setVehicleQuery(String(weighment.vehicleNo || '').toUpperCase());
        setPartyQuery('');
        return;
      }
      lockedWeightsRef.current = null;
      setFormData(startForm);
      setVehicleQuery('');
      setPartyQuery('');
      return;
    }

    lockedWeightsRef.current = editingEntry.weighmentId
      ? {
        grossWeight: String(editingEntry.grossWeight ?? ''),
        tareWeight: String(editingEntry.tareWeight ?? ''),
        netWeight: String(editingEntry.netWeight ?? '')
      }
      : null;

    const vehicleId = typeof editingEntry.vehicleId === 'object'
      ? editingEntry.vehicleId?._id || ''
      : editingEntry.vehicleId || '';
    const vehicleNo = getVehicleDisplayName(editingEntry.vehicleId) || editingEntry.vehicleNo || '';

    const entryMode = editingEntry.entryMode === 'bulk' ? 'bulk' : 'single';
    setFormData({
      entryMode,
      vehicleId,
      partyId: editingEntry.ownBoulder ? '' : editingEntry.partyId || '',
      vehicleNo,
      partyName: editingEntry.ownBoulder ? '' : editingEntry.partyName || '',
      ownBoulder: Boolean(editingEntry.ownBoulder),
      boulderDate: formatDateForInput(editingEntry.boulderDate || editingEntry.createdAt),
      entryTime: editingEntry.entryTime || formatTimeForInput(editingEntry.boulderDate || editingEntry.createdAt),
      exitTime: editingEntry.exitTime || '',
      tareWeight: editingEntry.tareWeight === 0 ? '0' : String(editingEntry.tareWeight || ''),
      grossWeight: editingEntry.grossWeight === 0 ? '0' : String(editingEntry.grossWeight || ''),
      netWeight: editingEntry.netWeight === 0 ? '0' : String(editingEntry.netWeight || ''),
      averageWeightTon: entryMode === 'bulk' ? String(Number(editingEntry.averageWeight || 0) / 1000) : '',
      tripCount: entryMode === 'bulk' ? String(editingEntry.tripCount || '') : '',
      boulderRateBasis: editingEntry.boulderRateBasis || 'per_ton',
      transportLocation: editingEntry.transportLocation || '',
      blastingPartyId: toPartyId(editingEntry.blastingPartyId),
      blastingRatePerTon: editingEntry.blastingPartyId ? String(editingEntry.blastingRatePerTon ?? '') : '',
      slipImg: editingEntry.slipImg || '',
      slipNo: editingEntry.slipNo || '',
      rstNo: editingEntry.rstNo || ''
    });
    setVehicleQuery(vehicleNo);
    setPartyQuery(editingEntry.ownBoulder ? '' : editingEntry.partyName || '');
  }, [editingEntry, weighment, startForm]);

  const filteredVehicles = useMemo(() => {
    const search = vehicleQuery.trim().toLowerCase();
    if (!search) return vehicles;
    const exactMatch = vehicles.find((vehicle) => (
      normalizeVehicleValue(getVehicleDisplayName(vehicle)) === normalizeVehicleValue(search)
    ));

    if (isCompleteVehicleNumber(search) && !exactMatch) {
      return [];
    }

    return vehicles.filter((vehicle) => getVehicleDisplayName(vehicle).toLowerCase().includes(search));
  }, [vehicles, vehicleQuery]);

  const filteredParties = useMemo(() => {
    const search = partyQuery.trim().toLowerCase();
    const selectedPartyName = String(formData.partyName || '').trim().toLowerCase();
    if (isPartySectionActive && search && search === selectedPartyName) {
      return parties;
    }
    if (!search) return parties;
    return parties.filter((party) => String(party?.partyName || party?.name || '').trim().toLowerCase().includes(search));
  }, [parties, partyQuery, formData.partyName, isPartySectionActive]);

  // N/A first while the box is empty, shows N/A, or the typed text matches it
  const partyOptions = useMemo(() => {
    const search = partyQuery.trim().toLowerCase();
    const showNa = formData.ownBoulder || !search || 'n/a'.includes(search) || search === 'na';
    return showNa ? [NA_SUPPLIER, ...filteredParties] : filteredParties;
  }, [filteredParties, partyQuery, formData.ownBoulder]);

  useEffect(() => {
    setVehicleListIndex(filteredVehicles.length > 0 ? 0 : -1);
  }, [filteredVehicles]);

  useEffect(() => {
    if (partyOptions.length === 0) {
      setPartyListIndex(-1);
      return;
    }

    const selectedPartyName = String(formData.partyName || '').trim().toLowerCase();
    const typedPartyName = String(partyQuery || '').trim().toLowerCase();
    const shouldHighlightSelectedParty = (
      isPartySectionActive
      && typedPartyName
      && typedPartyName === selectedPartyName
      && selectedPartyName
    );

    if (shouldHighlightSelectedParty) {
      const selectedIndex = partyOptions.findIndex((party) => (
        String(party?.partyName || party?.name || '').trim().toLowerCase() === selectedPartyName
      ));
      setPartyListIndex(selectedIndex >= 0 ? selectedIndex : 0);
      return;
    }

    setPartyListIndex((prev) => {
      if (prev < 0) return 0;
      if (prev >= partyOptions.length) return partyOptions.length - 1;
      return prev;
    });
  }, [partyOptions, formData.partyName, isPartySectionActive, partyQuery]);

  const vehicleDropdownStyle = useFloatingDropdownPosition(
    vehicleSectionRef,
    isVehicleSectionActive,
    [filteredVehicles.length, vehicleListIndex]
  );

  const partyDropdownStyle = useFloatingDropdownPosition(
    partySectionRef,
    isPartySectionActive,
    [partyOptions.length, partyListIndex]
  );

  const fetchVehicles = async () => {
    try {
      const response = await apiClient.get('/vehicles');
      const vehicleList = Array.isArray(response) ? response : [];
      setVehicles(sortVehiclesByTypePreference(vehicleList, 'boulder'));
    } catch (error) {
      console.error('Error fetching vehicles:', error);
    }
  };

  const fetchParties = async () => {
    try {
      const response = await apiClient.get('/parties');
      setParties(Array.isArray(response) ? response : []);
    } catch (error) {
      console.error('Error fetching parties:', error);
    }
  };

  const updateWeights = (nextValues) => {
    if (lockedWeightsRef.current) return { ...nextValues, ...lockedWeightsRef.current };
    const tareWeight = parseFloat(nextValues.tareWeight) || 0;
    const grossWeight = parseFloat(nextValues.grossWeight) || 0;
    const netWeight = grossWeight > 0 && tareWeight > 0 ? Math.max(grossWeight - tareWeight, 0) : '';

    return {
      ...nextValues,
      netWeight: netWeight === '' ? '' : String(netWeight)
    };
  };

  const selectVehicle = (vehicle) => {
    if (!vehicle) return;

    const vehicleName = getVehicleDisplayName(vehicle);
    // A hired vehicle's owner is filled in as the supplier only when it is a supplier; a vehicle owner who only
    // carries the load is paid its transport separately
    const ownerId = getVehiclePartyId(vehicle);
    const owner = ownerId ? parties.find((party) => String(party._id) === String(ownerId)) : null;
    const linkedParty = !formData.ownBoulder && owner && (vehicle.ownership !== 'hired' || owner.type === 'supplier') ? owner : null;
    const linkedPartyId = linkedParty ? ownerId : '';
    const linkedPartyName = getPartyDisplayName(linkedParty);
    setFormData((prev) => updateWeights({
      ...prev,
      vehicleId: vehicle._id,
      partyId: linkedPartyId || prev.partyId,
      vehicleNo: vehicleName,
      tareWeight: vehicle?.unladenWeight ?? prev.tareWeight,
      partyName: linkedPartyName || prev.partyName,
      transportLocation: ''
    }));
    setVehicleQuery(vehicleName);
    if (linkedPartyName) {
      setPartyQuery(linkedPartyName);
      const selectedPartyIndex = parties.findIndex((party) => String(party._id) === String(linkedPartyId));
      setPartyListIndex(selectedPartyIndex >= 0 ? selectedPartyIndex : 0);
    }
    setIsVehicleSectionActive(false);
    setOcrVehicleMismatch(null);
  };

  // An entry from a ticket: once the lists load, pick the saved vehicle so its supplier and transport fill in
  useEffect(() => {
    if (!weighment || editingEntry?._id || weighmentVehiclePickedRef.current || !vehicles.length) return;
    weighmentVehiclePickedRef.current = true;
    const typed = String(weighment.vehicleNo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const match = vehicles.find((vehicle) => getVehicleDisplayName(vehicle).toUpperCase().replace(/[^A-Z0-9]/g, '') === typed);
    if (match) selectVehicle(match);
  }, [weighment, editingEntry, vehicles, parties]);

  const openInlineVehicleForm = () => {
    setIsVehicleSectionActive(false);
    setShowVehicleForm(true);
  };

  const closeInlineVehicleForm = (shouldRefocusVehicle = true) => {
    setShowVehicleForm(false);
    if (!shouldRefocusVehicle) return;
    requestAnimationFrame(() => {
      vehicleInputRef.current?.focus();
      vehicleInputRef.current?.select?.();
      setIsVehicleSectionActive(true);
    });
  };

  const openInlineSupplierForm = () => {
    setIsPartySectionActive(false);
    setShowSupplierForm(true);
  };

  const closeInlineSupplierForm = () => {
    setShowSupplierForm(false);
    requestAnimationFrame(() => partyInputRef.current?.focus());
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => updateWeights({ ...prev, [name]: value }));
  };

  const handleVehicleFocus = () => {
    setIsVehicleSectionActive(true);
    setVehicleListIndex(filteredVehicles.length > 0 ? 0 : -1);
  };

  const handleVehicleInputChange = (event) => {
    const value = String(event.target.value || '').toUpperCase();
    setVehicleQuery(value);
    setIsVehicleSectionActive(true);
    setOcrVehicleMismatch(null);
    setFormData((prev) => ({
      ...prev,
      vehicleId: '',
      vehicleNo: value
    }));
  };

  const handleVehicleInputKeyDown = (event) => {
    if (event.key === 'Control' && !event.altKey && !event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      openInlineVehicleForm();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setIsVehicleSectionActive(true);
      setVehicleListIndex((prev) => {
        if (filteredVehicles.length === 0) return -1;
        return prev < filteredVehicles.length - 1 ? prev + 1 : 0;
      });
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setIsVehicleSectionActive(true);
      setVehicleListIndex((prev) => {
        if (filteredVehicles.length === 0) return -1;
        return prev > 0 ? prev - 1 : filteredVehicles.length - 1;
      });
      return;
    }
    if (event.key === 'Enter' && isVehicleSectionActive && filteredVehicles.length > 0) {
      event.preventDefault();
      const selectedVehicle = filteredVehicles[vehicleListIndex] || filteredVehicles[0];
      if (selectedVehicle) {
        selectVehicle(selectedVehicle);
      }
      return;
    }
  };

  // Supplier N/A (own boulder): no supplier, nothing to pay for the boulder
  const setOwnBoulder = (ownBoulder) => {
    setFormData((prev) => ({ ...prev, ownBoulder, partyId: '', partyName: '', boulderRateBasis: '' }));
    setPartyQuery('');
    setIsPartySectionActive(false);
  };

  const selectParty = (party) => {
    if (party?._id === NA_SUPPLIER_ID) {
      setOwnBoulder(true);
      return;
    }
    const partyName = String(party?.partyName || party?.name || '').trim();
    if (!partyName) return;
    setPartyQuery(partyName);
    setFormData((prev) => ({ ...prev, ownBoulder: false, partyId: party._id || '', partyName, boulderRateBasis: getDefaultRateBasis(getSupplierRates(party)), transportLocation: '' }));
    setIsPartySectionActive(false);
  };

  const findPartyByName = useCallback((partyName) => {
    const normalizedPartyName = String(partyName || '').trim().toLowerCase();
    if (!normalizedPartyName) return null;

    return parties.find((party) => {
      const candidateName = String(party?.partyName || party?.name || '').trim().toLowerCase();
      return candidateName === normalizedPartyName;
    }) || null;
  }, [parties]);

  const ensureVehicleExists = useCallback(async () => {
    const normalizedVehicleNo = normalizeVehicleValue(formData.vehicleNo);
    const partyName = String(formData.partyName || '').trim();

    if (!normalizedVehicleNo || !partyName) {
      return formData.vehicleId || '';
    }

    const matchedVehicle = vehicles.find((vehicle) => (
      normalizeVehicleValue(getVehicleDisplayName(vehicle)) === normalizedVehicleNo
    )) || null;

    if (matchedVehicle?._id) {
      if (String(formData.vehicleId || '') !== String(matchedVehicle._id)) {
        selectVehicle(matchedVehicle);
      }
      return matchedVehicle._id;
    }

    const matchedParty = findPartyByName(partyName);
    if (!matchedParty?._id) {
      return formData.vehicleId || '';
    }

    const createdVehicle = await apiClient.post('/vehicles', {
      partyId: matchedParty._id,
      vehicleNo: String(formData.vehicleNo || '').trim().toUpperCase(),
      unladenWeight: Number(formData.tareWeight || 0),
      vehicleType: 'boulder'
    });

    if (createdVehicle?._id) {
      setVehicles((prev) => sortVehiclesByTypePreference([
        createdVehicle,
        ...prev.filter((item) => String(item._id) !== String(createdVehicle._id))
      ], 'boulder'));
      selectVehicle(createdVehicle);
      return createdVehicle._id;
    }

    return formData.vehicleId || '';
  }, [findPartyByName, formData.partyName, formData.tareWeight, formData.vehicleId, formData.vehicleNo, selectVehicle, vehicles]);

  const handlePartyFocus = () => {
    setIsPartySectionActive(true);
  };

  const handlePartyInputChange = (event) => {
    const value = event.target.value;
    setPartyQuery(value);
    setIsPartySectionActive(true);
    // Typing a name means a supplier, not N/A
    setFormData((prev) => ({ ...prev, ownBoulder: false, partyId: '', partyName: value }));
  };

  const handlePartyInputKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setIsPartySectionActive(true);
      setPartyListIndex((prev) => {
        if (partyOptions.length === 0) return -1;
        return prev < partyOptions.length - 1 ? prev + 1 : 0;
      });
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setIsPartySectionActive(true);
      setPartyListIndex((prev) => {
        if (partyOptions.length === 0) return -1;
        return prev > 0 ? prev - 1 : partyOptions.length - 1;
      });
      return;
    }
    if (event.key === 'Enter' && isPartySectionActive && partyOptions.length > 0) {
      event.preventDefault();
      const selectedParty = partyOptions[partyListIndex] || partyOptions[0];
      if (selectedParty) {
        selectParty(selectedParty);
      }
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isBulkMode) {
      if (!formData.vehicleNo || bulkTotalWeight <= 0) {
        toast.error('Please fill vehicle no, average weight and no. of trips');
        return;
      }
    } else if (!formData.vehicleNo || !formData.tareWeight || !formData.grossWeight) {
      toast.error('Please fill in all required fields');
      return;
    }
    setLoading(true);
    try {
      const ensuredVehicleId = await ensureVehicleExists();
      const basePayload = {
        vehicleId: ensuredVehicleId || formData.vehicleId || undefined,
        partyId: formData.ownBoulder ? undefined : selectedParty?._id || formData.partyId || undefined,
        vehicleNo: formData.vehicleNo.toUpperCase(),
        partyName: formData.ownBoulder ? '' : String(formData.partyName || '').trim(),
        ownBoulder: Boolean(formData.ownBoulder),
        boulderDate: formData.boulderDate,
        slipNo: String(formData.slipNo || '').trim().toUpperCase(),
        rstNo: String(formData.rstNo || '').trim().toUpperCase(),
        entryTime: formData.entryTime,
        exitTime: formData.exitTime,
        boulderRateBasis,
        transportLocation: formData.transportLocation,
        blastingPartyId: formData.blastingPartyId || '',
        blastingRatePerTon: formData.blastingPartyId ? String(formData.blastingRatePerTon ?? '').trim() : '',
        slipImg: formData.slipImg,
        ...(!isEditing && formData.weighmentId ? { weighmentId: formData.weighmentId } : {})
      };
      const payload = isBulkMode
        ? {
            ...basePayload,
            entryMode: 'bulk',
            tripCount: Math.floor(Number(formData.tripCount)),
            averageWeight: Number(formData.averageWeightTon) * 1000
          }
        : {
            ...basePayload,
            entryMode: 'single',
            tareWeight: parseFloat(formData.tareWeight),
            grossWeight: parseFloat(formData.grossWeight),
            netWeight: parseFloat(formData.netWeight)
          };

      if (isEditing) {
        await apiClient.put(`/boulders/${editingEntry._id}`, payload);
        toast.success('Boulder entry updated successfully');
      } else {
        await apiClient.post('/boulders', payload);
        toast.success('Boulder entry created successfully');
      }
      setFormData(startForm);
      setVehicleQuery('');
      setPartyQuery('');
      if (onModalFinish) onModalFinish();
    } catch (error) {
      // apiClient rejects with the response body: { message, error }
      toast.error(error?.error || error?.message || 'Error saving boulder entry');
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    if (onModalFinish) onModalFinish();
  };

  // Picking a blasting party fills in its rate, which can then be changed for this load
  const handleBlastingPartyChange = (event) => {
    const partyId = event.target.value;
    const party = parties.find((item) => String(item._id) === String(partyId));
    const rate = getBlastingRate(party);
    setFormData((prev) => ({ ...prev, blastingPartyId: partyId, blastingRatePerTon: partyId && rate > 0 ? String(rate) : '' }));
  };

  const handleSlipUploadChange = useCallback((event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) setScannerState({ file, type: 'upload' });
  }, []);

  const handleOcrFill = useCallback((data) => {
    if (!data) return;
    const ocrRaw = String(data.vehicleNo || '').trim().toUpperCase();
    const grossWeight = Number(data.grossWeight || 0);
    const tareWeight = Number(data.tareWeight || 0);
    const netWeight = Number(data.netWeight || 0) || Math.max(grossWeight - tareWeight, 0);
    const hasExtractedFields = Boolean(ocrRaw || grossWeight > 0 || tareWeight > 0 || netWeight > 0 || data.boulderDate || data.entryTime || data.exitTime);

    if (ocrRaw) {
      const matchResult = getSmartVehicleMatch(ocrRaw, vehicles, getVehicleDisplayName);
      const { matchedVehicle, isMismatch, matchedValue } = matchResult;
      if (isMismatch) setOcrVehicleMismatch({ ocrValue: ocrRaw, matchedValue });
      else setOcrVehicleMismatch(null);
      if (matchedVehicle) selectVehicle(matchedVehicle);
      else {
        setVehicleQuery(ocrRaw);
        setFormData((prev) => ({ ...prev, vehicleNo: ocrRaw, vehicleId: '' }));
      }
    }

    setFormData((prev) => updateWeights({
      ...prev,
      grossWeight: grossWeight > 0 ? grossWeight : prev.grossWeight,
      tareWeight: tareWeight > 0 ? tareWeight : prev.tareWeight,
      netWeight: netWeight > 0 ? netWeight : prev.netWeight,
      boulderDate: data.boulderDate || prev.boulderDate,
      // Slip number from the slip, unless one was already typed
      slipNo: prev.slipNo || String(data.slipNo || '').trim().toUpperCase(),
      entryTime: data.entryTime || prev.entryTime,
      exitTime: data.exitTime || prev.exitTime,
      slipImg: data.slipImg || prev.slipImg
    }));

    if (hasExtractedFields) toast.success('Boulder slip data extracted!', { autoClose: 1500 });
  }, [vehicles, selectVehicle]);

  const uploadSlipFile = useCallback(async (file) => {
    const body = new FormData();
    body.append('slip', file);
    const response = await apiClient.post('/uploads/slip', body, { headers: { 'Content-Type': 'multipart/form-data' } });
    return response?.url || response?.relativePath || '';
  }, []);

  const sendImageToOcr = useCallback(async (file) => {
    if (!file) return;
    setIsOcrLoading(true);
    try {
      const slipImg = await uploadSlipFile(file);
      setFormData((prev) => ({ ...prev, slipImg: slipImg || prev.slipImg }));
      const fd = new FormData();
      fd.append('image', file);
      const baseURL = String(apiClient.defaults.baseURL || '/api').replace(/\/+$/, '');
      const response = await fetch(`${baseURL}/ocr/extract-boulder`, { method: 'POST', body: fd, credentials: 'include' });
      if (!response.ok) {
        const err = await response.json().catch(() => ({ message: 'OCR failed' }));
        throw new Error(err.message || 'OCR failed');
      }
      const data = await response.json();
      handleOcrFill({ ...data, slipImg });
    } catch (error) {
      console.error('Boulder OCR error:', error);
      toast.error(error.message || 'Error scanning boulder slip');
    } finally {
      setIsOcrLoading(false);
      setOcrMode('');
    }
  }, [handleOcrFill, uploadSlipFile]);

  const handleOcrFileChange = useCallback((event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) setScannerState({ file, type: 'ocr' });
  }, []);

  const handleOcrCameraChange = useCallback((event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) setScannerState({ file, type: 'ocr' });
  }, []);

  const isSlipPreviewImage = /\.(jpg|jpeg|png|gif|webp|bmp|svg)$/i.test(String(formData.slipImg || ''));
  const formatKg = (value) => `${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg`;
  const formatTon = (kg) => `${(Number(kg || 0) / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ton`;
  const payableWeight = isBulkMode ? bulkTotalWeight : Number(formData.netWeight || 0);

  const slipButtons = !isBulkMode && (
    <>
      <button
        type="button"
        onClick={() => { setOcrMode('camera'); ocrCameraInputRef.current?.click(); }}
        disabled={isOcrLoading}
        title="Take a photo of the weighbridge slip"
        className="flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold text-white ring-1 ring-white/25 transition hover:bg-white/25 disabled:opacity-60"
      >
        {isOcrLoading && ocrMode === 'camera' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
        <span className="hidden sm:inline">Scan Slip</span>
      </button>
      <button
        type="button"
        onClick={() => { setOcrMode('upload'); ocrFileInputRef.current?.click(); }}
        disabled={isOcrLoading}
        title="Upload a slip photo and fill the form from it"
        className="flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-semibold text-white ring-1 ring-white/25 transition hover:bg-white/25 disabled:opacity-60"
      >
        {isOcrLoading && ocrMode === 'upload' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
        <span className="hidden sm:inline">Upload Slip</span>
      </button>
    </>
  );

  return (
    <>
      <input ref={ocrCameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleOcrCameraChange} tabIndex={-1} />
      <input ref={ocrFileInputRef} type="file" accept="image/*" className="hidden" onChange={handleOcrFileChange} tabIndex={-1} />

      <FormPopup
        title={isEditing ? 'Edit Boulder Entry' : 'Add Boulder Entry'}
        subtitle={isBulkMode ? 'All trips of one vehicle at once' : 'Boulder coming in on the weighbridge'}
        submitLabel={loading ? 'Saving...' : isEditing ? 'Update Entry' : 'Save Entry'}
        submitDisabled={loading || isOcrLoading}
        maxWidth="max-w-3xl"
        headerActions={slipButtons}
        onSubmit={handleSubmit}
        onClose={handleClose}
        onKeyDown={(e) => handlePopupFormKeyDown(e, handleClose)}
      >
        {lockedWeightsRef.current ? (
          <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-200">
            Weights from weighbridge{formData.rstNo || weighment?.rstNo ? ` RST ${formData.rstNo || weighment?.rstNo}` : ''}: they cannot be changed here.
          </p>
        ) : (
        <Segmented
          className="w-full [&>button]:flex-1 [&>button]:justify-center"
          options={[
            { key: 'single', label: 'Single Slip', shortLabel: 'Single' },
            { key: 'bulk', label: 'Bulk Trips', shortLabel: 'Bulk' }
          ]}
          value={formData.entryMode}
          onChange={(mode) => setFormData((prev) => ({ ...prev, entryMode: mode }))}
        />
        )}

        <FormSection number={1} title="Vehicle & Supplier" tone="blue">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor="boulder-date-input">Date</label>
              <input id="boulder-date-input" ref={dateInputRef} className="input" type="date" name="boulderDate" value={formData.boulderDate || ''} onChange={handleChange} autoFocus />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="label mb-0" htmlFor="boulder-vehicle-input">Vehicle No. <span className="text-rose-500">*</span></label>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={openInlineVehicleForm} className="text-xs font-semibold text-primary-600 hover:underline">+ New</button>
              </div>
              <div
                ref={vehicleSectionRef}
                className="relative"
                onBlurCapture={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setIsVehicleSectionActive(false); }}
              >
                <Truck className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="boulder-vehicle-input"
                  ref={vehicleInputRef}
                  className="input pl-9 pr-9 font-semibold uppercase"
                  type="text"
                  value={vehicleQuery}
                  onFocus={handleVehicleFocus}
                  onChange={handleVehicleInputChange}
                  onKeyDown={handleVehicleInputKeyDown}
                  placeholder="CG04AB1234"
                  autoComplete="off"
                />
                <ChevronDown className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 transition-transform ${isVehicleSectionActive ? 'rotate-180' : ''}`} />
                {isVehicleSectionActive && vehicleDropdownStyle && (
                  <OptionList
                    style={vehicleDropdownStyle}
                    options={filteredVehicles}
                    activeIndex={vehicleListIndex}
                    emptyText={vehicleQuery ? 'Not saved yet. Pick a supplier and it is added on save.' : 'No vehicles yet.'}
                    getKey={(vehicle) => vehicle._id}
                    getLabel={getVehicleDisplayName}
                    getHint={(vehicle) => (Number(vehicle.unladenWeight || 0) > 0 ? `Tare ${formatKg(vehicle.unladenWeight)}` : '')}
                    isSelected={(vehicle) => String(formData.vehicleId || '') === String(vehicle._id)}
                    onHover={setVehicleListIndex}
                    onPick={selectVehicle}
                    footer={(
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={openInlineVehicleForm}
                        className="flex w-full items-center gap-2 border-t border-slate-100 px-3 py-2 text-left text-sm font-semibold text-primary-600 transition hover:bg-primary-50"
                      >
                        <Plus className="h-4 w-4" />
                        Add New Vehicle
                        <kbd className="ml-auto rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">Ctrl</kbd>
                      </button>
                    )}
                  />
                )}
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="label mb-0" htmlFor="boulder-party-input">Supplier</label>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={openInlineSupplierForm} className="text-xs font-semibold text-primary-600 hover:underline">+ Add New</button>
              </div>
              <div
                ref={partySectionRef}
                className="relative"
                onBlurCapture={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setIsPartySectionActive(false); }}
              >
                <Building2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="boulder-party-input"
                  ref={partyInputRef}
                  className="input pl-9 pr-9"
                  type="text"
                  name="partyName"
                  value={formData.ownBoulder ? NA_LABEL : partyQuery}
                  onFocus={(event) => {
                    // N/A is picked: typing replaces it with a supplier search
                    if (formData.ownBoulder) event.target.select();
                    handlePartyFocus();
                  }}
                  onChange={handlePartyInputChange}
                  onKeyDown={handlePartyInputKeyDown}
                  placeholder="Search supplier, or N/A if none"
                  autoComplete="off"
                />
                <ChevronDown className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 transition-transform ${isPartySectionActive ? 'rotate-180' : ''}`} />
                {isPartySectionActive && partyDropdownStyle && (
                  <OptionList
                    style={partyDropdownStyle}
                    options={partyOptions}
                    activeIndex={partyListIndex}
                    emptyText="No matching supplier."
                    getKey={(party) => party._id}
                    getLabel={getPartyDisplayName}
                    getHint={(party) => (party._id === NA_SUPPLIER_ID ? 'No supplier: own boulder, nothing to pay' : describeSupplierRates(party))}
                    isSelected={(party) => (party._id === NA_SUPPLIER_ID ? Boolean(formData.ownBoulder) : String(formData.partyId || '') === String(party._id))}
                    onHover={setPartyListIndex}
                    onPick={selectParty}
                  />
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor="boulder-slip-input">Slip No</label>
              <input
                id="boulder-slip-input"
                className="input uppercase placeholder:normal-case"
                type="text"
                name="slipNo"
                value={formData.slipNo || ''}
                onChange={handleChange}
                maxLength={40}
                autoComplete="off"
                placeholder="Optional"
              />
            </div>
            <div>
              <label className="label" htmlFor="boulder-rst-input">RST No</label>
              {/* A weighbridge entry keeps the RST of its ticket */}
              <input
                id="boulder-rst-input"
                className="input uppercase placeholder:normal-case"
                type="text"
                name="rstNo"
                value={formData.rstNo || ''}
                onChange={handleChange}
                readOnly={Boolean(lockedWeightsRef.current)}
                maxLength={40}
                autoComplete="off"
                placeholder="Optional"
              />
            </div>
          </div>

          {formData.slipImg && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div>
                <label className="label" htmlFor="boulder-entry-time">Entry Time</label>
                <input id="boulder-entry-time" className="input" type="time" name="entryTime" value={formData.entryTime || ''} onChange={handleChange} />
              </div>
              <div>
                <label className="label" htmlFor="boulder-exit-time">Exit Time</label>
                <input id="boulder-exit-time" className="input" type="time" name="exitTime" value={formData.exitTime || ''} onChange={handleChange} />
              </div>
            </div>
          )}

          {ocrVehicleMismatch && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-inset ring-amber-200">
              <span className="flex items-center gap-1.5">
                <AlertCircle className="h-4 w-4 shrink-0" />
                Slip says <b>{ocrVehicleMismatch.ocrValue}</b>, closest saved vehicle is <b>{ocrVehicleMismatch.matchedValue}</b>.
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setVehicleQuery(ocrVehicleMismatch.ocrValue);
                    setFormData((prev) => ({ ...prev, vehicleNo: ocrVehicleMismatch.ocrValue, vehicleId: '' }));
                    setOcrVehicleMismatch(null);
                  }}
                  className="rounded-md bg-white px-2 py-1 font-semibold ring-1 ring-amber-300 hover:bg-amber-100"
                >
                  Use slip
                </button>
                <button type="button" onClick={() => setOcrVehicleMismatch(null)} className="rounded-md bg-amber-600 px-2 py-1 font-semibold text-white hover:bg-amber-700">
                  Keep saved
                </button>
              </div>
            </div>
          )}
        </FormSection>

        {isBulkMode ? (
          <FormSection number={2} title="Trips" tone="emerald">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div>
                <label className="label" htmlFor="boulder-avg-weight">Avg. Weight / Trip (ton) <span className="text-rose-500">*</span></label>
                <input id="boulder-avg-weight" className="input text-right font-semibold" type="number" name="averageWeightTon" value={formData.averageWeightTon || ''} onChange={handleChange} placeholder="10" step="0.01" min="0" />
              </div>
              <div>
                <label className="label" htmlFor="boulder-trips">No. of Trips <span className="text-rose-500">*</span></label>
                <input id="boulder-trips" className="input text-right font-semibold" type="number" name="tripCount" value={formData.tripCount || ''} onChange={handleChange} placeholder="20" step="1" min="1" />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <p className="label">Total Weight</p>
                <p className="flex min-h-[2.5rem] items-center justify-end rounded-lg bg-white px-3 text-sm font-bold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                  {bulkTotalWeight > 0 ? formatTon(bulkTotalWeight) : '-'}
                </p>
              </div>
            </div>
            {bulkTotalWeight > 0 && (
              <p className="text-xs text-slate-500">
                {Math.floor(Number(formData.tripCount))} trips × {Number(formData.averageWeightTon).toLocaleString('en-IN', { maximumFractionDigits: 2 })} ton = {formatKg(bulkTotalWeight)}
              </p>
            )}
          </FormSection>
        ) : (
          <FormSection number={2} title="Weight" tone="emerald" hint={formData.vehicleId && !lockedWeightsRef.current ? 'Tare is filled from the saved vehicle. Change it if needed.' : ''}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div>
                <label className="label" htmlFor="boulder-gross">Gross (kg) <span className="text-rose-500">*</span></label>
                <input id="boulder-gross" className={`input text-right font-semibold ${lockedWeightsRef.current ? 'bg-slate-50' : ''}`} type="number" name="grossWeight" value={formData.grossWeight || ''} onChange={handleChange} placeholder="0" step="0.01" readOnly={Boolean(lockedWeightsRef.current)} />
              </div>
              <div>
                <label className="label" htmlFor="boulder-tare">Tare (kg) <span className="text-rose-500">*</span></label>
                <input id="boulder-tare" className={`input text-right font-semibold ${lockedWeightsRef.current ? 'bg-slate-50' : ''}`} type="number" name="tareWeight" value={formData.tareWeight || ''} onChange={handleChange} placeholder="0" step="0.01" readOnly={Boolean(lockedWeightsRef.current)} />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <p className="label">Net Weight</p>
                <p className="flex min-h-[2.5rem] items-center justify-between gap-2 rounded-lg bg-white px-3 text-sm ring-1 ring-inset ring-emerald-200">
                  <Scale className="h-4 w-4 shrink-0 text-emerald-500" />
                  {Number(formData.netWeight || 0) > 0 ? (
                    <span className="text-right">
                      <span className="font-bold text-emerald-700">{formatKg(formData.netWeight)}</span>
                      <span className="ml-1.5 text-xs text-slate-500">{formatTon(formData.netWeight)}</span>
                    </span>
                  ) : <span className="text-slate-400">Gross − Tare</span>}
                </p>
              </div>
            </div>
          </FormSection>
        )}

        {showBlasting && (
          <FormSection
            number={3}
            title="Blasting"
            tone="rose"
            hint="Who blasted this boulder, if it was done by another supplier. It is paid to them, apart from the boulder supplier."
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="col-span-2 sm:col-span-1">
                <label className="label" htmlFor="boulder-blasting-party">Blasting Supplier</label>
                <select
                  id="boulder-blasting-party"
                  className="input"
                  value={formData.blastingPartyId}
                  onChange={handleBlastingPartyChange}
                >
                  <option value="">No outside blasting</option>
                  {blastingParties.map((party) => (
                    <option key={party._id} value={party._id}>
                      {getPartyDisplayName(party)}{getBlastingRate(party) > 0 ? ` · ₹${getBlastingRate(party).toLocaleString('en-IN')}/ton` : ''}
                    </option>
                  ))}
                </select>
              </div>
              {formData.blastingPartyId && (
                <>
                  <div>
                    <label className="label" htmlFor="boulder-blasting-rate">Rate Per Ton</label>
                    <div className="relative">
                      <input
                        id="boulder-blasting-rate"
                        className="input pr-14 text-right font-semibold"
                        type="number"
                        name="blastingRatePerTon"
                        value={formData.blastingRatePerTon}
                        onChange={handleChange}
                        min="0"
                        step="0.01"
                        placeholder="0"
                      />
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-slate-400">₹/ton</span>
                    </div>
                  </div>
                  <div>
                    <p className="label">Blasting Amount</p>
                    <p className="flex min-h-[2.5rem] items-center justify-end rounded-lg bg-white px-3 text-sm font-bold text-rose-700 ring-1 ring-inset ring-rose-200">
                      {formatRupees(blastingAmount)}
                    </p>
                  </div>
                </>
              )}
            </div>
            {formData.blastingPartyId && payableTons > 0 && blastingRate > 0 && (
              <p className="text-xs text-slate-500">
                {formatTon(payableWeight)} × ₹{blastingRate.toLocaleString('en-IN')} / ton = {formatRupees(blastingAmount)}, to {getPartyDisplayName(blastingParty)}
              </p>
            )}
          </FormSection>
        )}

        <FormSection number={showBlasting ? 4 : 3} title="Amount" tone="indigo">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
            <div className="space-y-2">
              {/* No supplier on an own boulder, so no rate to choose */}
              {!formData.ownBoulder && (
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">Boulder charged</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {BOULDER_RATE_BASES.map((option) => {
                    const active = boulderRateBasis === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setFormData((prev) => ({ ...prev, boulderRateBasis: option.value }))}
                        aria-pressed={active}
                        className={`rounded-lg border px-3 py-1 text-xs font-semibold transition ${active ? 'border-primary-600 bg-primary-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}
                      >
                        {option.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              )}
              {vehicleTransport.tripLocations.length > 1 && (
                <div className="flex items-center gap-2">
                  <label className="text-xs font-semibold text-slate-600" htmlFor="boulder-transport-location">Transport from</label>
                  <select
                    id="boulder-transport-location"
                    className="input max-w-[16rem] py-1.5 text-sm"
                    value={formData.transportLocation}
                    onChange={(event) => setFormData((prev) => ({ ...prev, transportLocation: event.target.value }))}
                  >
                    <option value="">Select location</option>
                    {vehicleTransport.tripLocations.map((row) => (
                      <option key={row.location} value={row.location}>{row.location} · ₹{Number(row.rate || 0).toLocaleString('en-IN')}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="rounded-lg bg-white px-3 py-2.5 text-sm ring-1 ring-inset ring-indigo-200">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <span className="text-slate-600">
                    {boulderRate > 0
                      ? boulderRateBasis === 'per_trip'
                        ? <>Boulder: {payableTrips} trip{payableTrips === 1 ? '' : 's'} × ₹{boulderRate.toLocaleString('en-IN')} / trip</>
                        : <>Boulder: {formatTon(payableWeight)} × ₹{boulderRate.toLocaleString('en-IN')} / ton</>
                      : formData.ownBoulder
                        ? <span className="text-emerald-700">Supplier N/A (own boulder): nothing to pay for the boulder</span>
                        : <span className="text-amber-700">{selectedParty ? `No boulder rate ${boulderRateBasis === 'per_trip' ? 'per trip' : 'per ton'} set for this supplier` : 'Pick a supplier to see the amount'}</span>}
                  </span>
                  <span className={hasExtraCharges ? 'font-semibold text-slate-800' : 'text-base font-bold text-slate-900'}>{formatRupees(boulderAmount)}</span>
                </div>
                {vehicleTransport.transport > 0 && (
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <span className="text-slate-600">
                      {vehicleTransport.transportBasis === 'per_trip'
                        ? <>Transport to {transportOwnerName}: {payableTrips} trip{payableTrips === 1 ? '' : 's'} × ₹{vehicleTransport.transport.toLocaleString('en-IN')} / trip</>
                        : <>Transport to {transportOwnerName}: {formatTon(payableWeight)} × ₹{vehicleTransport.transport.toLocaleString('en-IN')} / ton</>}
                    </span>
                    <span className="font-semibold text-slate-800">{formatRupees(transportAmount)}</span>
                  </div>
                )}
                {formData.blastingPartyId && (
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                    <span className="text-slate-600">
                      {blastingRate > 0
                        ? <>Blasting to {getPartyDisplayName(blastingParty) || 'the blasting party'}: {formatTon(payableWeight)} × ₹{blastingRate.toLocaleString('en-IN')} / ton</>
                        : <span className="text-amber-700">Enter the blasting rate per ton</span>}
                    </span>
                    <span className="font-semibold text-slate-800">{formatRupees(blastingAmount)}</span>
                  </div>
                )}
                {hasExtraCharges && (
                  <div className="mt-1.5 flex items-center justify-between border-t border-slate-200 pt-1.5">
                    <span className="font-semibold text-slate-700">Total cost of this load</span>
                    <span className="text-base font-bold text-slate-900">{formatRupees(boulderTotalAmount)}</span>
                  </div>
                )}
                {vehicleTransport.isMonthly && (
                  <p className="mt-1 text-xs text-slate-500">This vehicle is on monthly rent, so no transport is added for this load.</p>
                )}
              </div>
            </div>

            {formData.slipImg && (
              <a
                href={formData.slipImg}
                target="_blank"
                rel="noreferrer"
                className="group flex items-center gap-2 rounded-lg bg-white p-1.5 pr-3 text-xs font-semibold text-slate-600 ring-1 ring-inset ring-slate-200 transition hover:text-primary-700 hover:ring-primary-300"
              >
                {isSlipPreviewImage
                  ? <img src={formData.slipImg} alt="Weighbridge slip" className="h-10 w-10 rounded-md object-cover" />
                  : <span className="flex h-10 w-10 items-center justify-center rounded-md bg-slate-100"><Eye className="h-4 w-4" /></span>}
                View slip
              </a>
            )}
          </div>
        </FormSection>
      </FormPopup>

      {isOcrLoading && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-3 bg-white/75 backdrop-blur-sm">
          <Loader2 className="h-10 w-10 animate-spin text-primary-600" />
          <p className="text-sm font-semibold text-primary-700">Reading the slip...</p>
        </div>
      )}

      {scannerState && (
        <DocumentScannerPreview
          file={scannerState.file}
          onCancel={() => setScannerState(null)}
          onConfirm={async (processedFile) => {
            const type = scannerState.type;
            setScannerState(null);
            if (type === 'ocr') await sendImageToOcr(processedFile);
            else {
              try {
                setUploadingSlip(true);
                const url = await uploadSlipFile(processedFile);
                setFormData((prev) => ({ ...prev, slipImg: url }));
                toast.success('Slip uploaded successfully');
              } catch (error) {
                toast.error(error?.message || 'Error uploading slip');
              } finally {
                setUploadingSlip(false);
              }
            }
          }}
        />
      )}

      {showVehicleForm ? (
        <AddVehiclePopup
          vehicle={null}
          defaultVehicleType="boulder"
          onClose={() => closeInlineVehicleForm(true)}
          onSave={fetchVehicles}
          onVehicleSaved={async (savedVehicle) => {
            if (!savedVehicle) return;
            setVehicles((prev) => sortVehiclesByTypePreference([savedVehicle, ...prev.filter((item) => String(item._id) !== String(savedVehicle._id))], 'boulder'));
            selectVehicle(savedVehicle);
            closeInlineVehicleForm(true);
          }}
        />
      ) : null}

      {showSupplierForm ? (
        <AddSupplierPopup
          initialName={formData.ownBoulder || formData.partyId ? '' : partyQuery.trim()}
          onClose={closeInlineSupplierForm}
          onSaved={(savedSupplier) => {
            setParties((prev) => [savedSupplier, ...prev.filter((item) => String(item._id) !== String(savedSupplier._id))]);
            selectParty(savedSupplier);
            setShowSupplierForm(false);
          }}
        />
      ) : null}
    </>
  );
}
