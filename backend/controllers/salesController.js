const mongoose = require("mongoose");
const Sales = require("../models/Sales");
const SaleReturn = require("../models/SaleReturn");
const Counter = require("../models/Counter");
const Receipt = require("../models/Receipt");
const Party = require("../models/Party");
const Vehicle = require("../models/Vehicle");
const User = require("../models/User");
const { scopedFilter, scopedIdFilter } = require("../utils/ownership");
const { applyCreatorFilter } = require("../middleware/staffAccess");
const { resolveAccountId } = require("../utils/accounts");
const {
  resolveSaleTransport,
  syncSaleTransportEntries,
  deleteSaleTransportEntries,
} = require("../utils/transport");
const {
  claimWeighment,
  linkWeighment,
  releaseWeighment,
  stripLockedFields,
  weighmentWeights,
} = require("../utils/weighbridge");

const SALE_TYPES = {
  CREDIT: "credit",
  CASH: "cash",
  PARTIAL: "partial",
};

const AUTO_RECEIPT_SOURCES = ["sale-payment", "sale-excess-payment"];

const toNumber = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const normalizeVehicleNo = (value) => String(value || "").trim().toUpperCase();

const normalizeSalesPayload = (payload = {}) => {
  const nextPayload = { ...payload };
  // Where an imported sale came from is fixed at import, never typed in
  delete nextPayload.importSource;

  if (Object.prototype.hasOwnProperty.call(nextPayload, "party") && !Object.prototype.hasOwnProperty.call(nextPayload, "partyId")) {
    nextPayload.partyId = nextPayload.party;
  }

  if (Object.prototype.hasOwnProperty.call(nextPayload, "materialType") && !Object.prototype.hasOwnProperty.call(nextPayload, "stoneSize")) {
    nextPayload.stoneSize = nextPayload.materialType;
  }

  if (Object.prototype.hasOwnProperty.call(nextPayload, "invoice") && !Object.prototype.hasOwnProperty.call(nextPayload, "invoiceNumber")) {
    nextPayload.invoiceNumber = nextPayload.invoice;
  }

  if (Object.prototype.hasOwnProperty.call(nextPayload, "vehicleWeight") && !Object.prototype.hasOwnProperty.call(nextPayload, "tareWeight")) {
    nextPayload.tareWeight = nextPayload.vehicleWeight;
  }

  if (Object.prototype.hasOwnProperty.call(nextPayload, "materialWeight") && !Object.prototype.hasOwnProperty.call(nextPayload, "netWeight")) {
    nextPayload.netWeight = nextPayload.materialWeight;
  }

  if (
    Object.prototype.hasOwnProperty.call(nextPayload, "netWeight")
    && !Object.prototype.hasOwnProperty.call(nextPayload, "grossWeight")
    && Object.prototype.hasOwnProperty.call(nextPayload, "vehicleWeight")
  ) {
    nextPayload.grossWeight = nextPayload.netWeight;
    nextPayload.netWeight = nextPayload.materialWeight !== undefined
      ? nextPayload.materialWeight
      : toNumber(nextPayload.grossWeight) - toNumber(nextPayload.tareWeight);
  }

  if (
    !Object.prototype.hasOwnProperty.call(nextPayload, "netWeight")
    && Object.prototype.hasOwnProperty.call(nextPayload, "grossWeight")
    && Object.prototype.hasOwnProperty.call(nextPayload, "tareWeight")
  ) {
    nextPayload.netWeight = toNumber(nextPayload.grossWeight) - toNumber(nextPayload.tareWeight);
  }

  if (Object.prototype.hasOwnProperty.call(nextPayload, "entryTime")) {
    nextPayload.entryTime = `${nextPayload.entryTime || ""}`.trim().slice(0, 5);
  }

  if (Object.prototype.hasOwnProperty.call(nextPayload, "exitTime")) {
    nextPayload.exitTime = `${nextPayload.exitTime || ""}`.trim().slice(0, 5);
  }

  nextPayload.pricingMode = nextPayload.pricingMode === "per_cubic_meter"
    ? "per_cubic_meter"
    : "per_ton";
  nextPayload.cubicMeterQty = Math.max(0, toNumber(nextPayload.cubicMeterQty));

  // A non-GST sale carries no GST amount
  if (Object.prototype.hasOwnProperty.call(nextPayload, "isGst")) {
    nextPayload.isGst = nextPayload.isGst === true || nextPayload.isGst === "true";
    nextPayload.gstRate = nextPayload.isGst ? Math.min(100, Math.max(0, toNumber(nextPayload.gstRate))) : 0;
    nextPayload.gstAmount = nextPayload.isGst ? Math.max(0, toNumber(nextPayload.gstAmount)) : 0;
  }

  // A sale without royalty carries no royalty number or amount
  if (Object.prototype.hasOwnProperty.call(nextPayload, "isRoyalty")) {
    nextPayload.isRoyalty = nextPayload.isRoyalty === true || nextPayload.isRoyalty === "true";
    nextPayload.royaltyNo = nextPayload.isRoyalty ? String(nextPayload.royaltyNo || "").trim().toUpperCase().slice(0, 40) : "";
    nextPayload.royaltyRate = nextPayload.isRoyalty ? Math.max(0, toNumber(nextPayload.royaltyRate)) : 0;
    nextPayload.royaltyQty = nextPayload.isRoyalty ? Math.max(0, toNumber(nextPayload.royaltyQty)) : 0;
    nextPayload.royaltyAmount = nextPayload.isRoyalty ? Math.max(0, toNumber(nextPayload.royaltyAmount)) : 0;
  }

  delete nextPayload.party;
  delete nextPayload.materialType;
  delete nextPayload.invoice;
  delete nextPayload.vehicleWeight;
  delete nextPayload.materialWeight;

  return nextPayload;
};

// fallbackMode is the saved sale's transport mode, for an update that does not send one
const resolveSalesVehicle = async (payload = {}, userId, fallbackMode = "party") => {
  const normalizedVehicleId = `${payload.vehicleId || ""}`.trim();
  const normalizedVehicleNo = normalizeVehicleNo(payload.vehicleNo);

  if (!normalizedVehicleId && !normalizedVehicleNo) {
    return payload;
  }

  // The party's own vehicle is just a typed number: it is linked when already in Vehicles, never added there
  const mode = payload.transportMode || fallbackMode || "party";
  if (!normalizedVehicleId && mode === "party") {
    const known = await Vehicle.findOne({ userId, vehicleNo: normalizedVehicleNo }).select("_id vehicleNo");
    return { ...payload, vehicleId: known ? known._id : null, vehicleNo: normalizedVehicleNo };
  }

  let vehicle = null;

  if (normalizedVehicleId) {
    if (!mongoose.Types.ObjectId.isValid(normalizedVehicleId)) {
      throw new Error("Invalid vehicle id");
    }

    vehicle = await Vehicle.findOne({ _id: normalizedVehicleId, userId });
    if (!vehicle) {
      throw new Error("Vehicle not found");
    }
  } else {
    vehicle = await Vehicle.findOne({ userId, vehicleNo: normalizedVehicleNo });

    if (!vehicle) {
      if (!payload.partyId || !mongoose.Types.ObjectId.isValid(payload.partyId)) {
        throw new Error("Party is required for new vehicle");
      }

      const party = await Party.findOne({ _id: payload.partyId, userId }).select("_id");
      if (!party) {
        throw new Error("Party not found");
      }

      vehicle = await Vehicle.create({
        userId,
        partyId: payload.partyId,
        vehicleNo: normalizedVehicleNo,
        unladenWeight: Math.max(0, toNumber(payload.tareWeight)),
        capacityCubicMeter: Math.max(0, toNumber(payload.cubicMeterQty)),
        vehicleType: "sales",
      });
    }
  }

  return {
    ...payload,
    vehicleId: vehicle._id,
    vehicleNo: vehicle.vehicleNo,
    tareWeight: Object.prototype.hasOwnProperty.call(payload, "tareWeight")
      ? payload.tareWeight
      : vehicle.unladenWeight,
  };
};

const serializeSale = (saleDoc) => {
  if (!saleDoc) return saleDoc;

  const sale = typeof saleDoc.toObject === "function" ? saleDoc.toObject() : { ...saleDoc };
  const tareWeight = toNumber(sale.tareWeight, toNumber(sale.vehicleWeight));
  const grossWeight = toNumber(sale.grossWeight, toNumber(sale.netWeight));
  const netWeight = toNumber(sale.netWeight, toNumber(sale.materialWeight, grossWeight - tareWeight));

  return {
    ...sale,
    party: sale.partyId || null,
    vehicleId: sale.vehicleId || null,
    materialType: sale.stoneSize || "",
    invoice: sale.invoiceNumber || "",
    entryTime: `${sale.entryTime || ""}`.trim().slice(0, 5),
    exitTime: `${sale.exitTime || ""}`.trim().slice(0, 5),
    tareWeight,
    grossWeight,
    netWeight,
    pricingMode: sale.pricingMode || "per_ton",
    cubicMeterQty: toNumber(sale.cubicMeterQty),
    isGst: Boolean(sale.isGst),
    gstRate: toNumber(sale.gstRate),
    gstAmount: toNumber(sale.gstAmount),
    isRoyalty: Boolean(sale.isRoyalty),
    royaltyNo: sale.royaltyNo || "",
    royaltyRate: toNumber(sale.royaltyRate),
    royaltyQty: toNumber(sale.royaltyQty),
    royaltyAmount: sale.isRoyalty ? toNumber(sale.royaltyAmount) : 0,
  };
};

const getNextReceiptNumber = async (userId) => {
  const lastEntry = await Receipt.findOne({ userId }).sort({ receiptNumber: -1 }).select("receiptNumber");
  return Math.max(1, Number(lastEntry?.receiptNumber || 0) + 1);
};

const getSalePaymentBreakdown = (totalAmountValue, paidAmountValue) => {
  const totalAmount = Math.max(0, toNumber(totalAmountValue));
  const paidAmount = Math.max(0, toNumber(paidAmountValue));
  const appliedAmount = Math.min(totalAmount, paidAmount);
  const pendingAmount = Math.max(0, totalAmount - paidAmount);
  const excessAmount = Math.max(0, paidAmount - totalAmount);

  let type = SALE_TYPES.CREDIT;
  if (paidAmount <= 0) {
    type = SALE_TYPES.CREDIT;
  } else if (paidAmount >= totalAmount) {
    type = SALE_TYPES.CASH;
  } else {
    type = SALE_TYPES.PARTIAL;
  }

  return {
    totalAmount,
    paidAmount,
    appliedAmount,
    pendingAmount,
    excessAmount,
    type,
  };
};

const syncSaleAutoReceipts = async (saleDoc, userId) => {
  const breakdown = getSalePaymentBreakdown(saleDoc.totalAmount, saleDoc.paidAmount);

  await Receipt.deleteMany({
    userId,
    originSaleId: saleDoc._id,
    receiptSource: { $in: AUTO_RECEIPT_SOURCES },
  });

  return breakdown;
};

const getInvoiceYear = (saleDateValue) => {
  const saleDate = saleDateValue ? new Date(saleDateValue) : new Date();
  if (Number.isNaN(saleDate.getTime())) {
    return new Date().getFullYear();
  }
  return saleDate.getFullYear();
};

const createInvoiceNumber = async (userId, saleDateValue) => {
  const invoiceYear = getInvoiceYear(saleDateValue);
  const counterKey = `sales:${invoiceYear}`;
  const counter = await Counter.findOneAndUpdate(
    { userId, key: counterKey },
    { $inc: { seq: 1 } },
    {
      new: true,
      upsert: true,
      setDefaultsOnInsert: true,
    }
  );

  return `INV-${invoiceYear}-${String(counter.seq).padStart(4, "0")}`;
};

const normalizeInvoiceNumber = (value) => String(value || "").trim().toUpperCase().slice(0, 40);

// Returns an error message when another sale of this user already uses the number
const findInvoiceNumberConflict = async (userId, invoiceNumber, excludeId = null) => {
  const query = { userId, invoiceNumber };
  if (excludeId) query._id = { $ne: excludeId };
  const existing = await Sales.findOne(query).select("_id");
  return existing ? `Invoice / Slip No ${invoiceNumber} is already used by another sale` : "";
};

const isDuplicateInvoiceError = (error) => error?.code === 11000 && /invoiceNumber/.test(String(error?.message || ""));

const sameVehicle = (a, b) => normalizeVehicleNo(a).replace(/[^A-Z0-9]/g, "") === normalizeVehicleNo(b).replace(/[^A-Z0-9]/g, "");

const createSales = async (req, res) => {
  let claimedWeighment = null;
  try {
    const breakdown = getSalePaymentBreakdown(req.body.totalAmount, req.body.paidAmount);
    const { weighmentId, weightSource, ...body } = req.body || {};
    const normalizedBody = await resolveSalesVehicle(normalizeSalesPayload(body), req.userId);
    if (!normalizedBody.partyId || !mongoose.Types.ObjectId.isValid(normalizedBody.partyId)) {
      throw new Error("Party is required");
    }

    const party = await Party.findOne({ _id: normalizedBody.partyId, userId: req.userId }).select("_id");
    if (!party) {
      throw new Error("Party not found");
    }

    // A typed invoice / slip number wins; otherwise fall back to auto numbering
    const manualInvoiceNumber = normalizeInvoiceNumber(normalizedBody.invoiceNumber);
    if (manualInvoiceNumber) {
      const conflict = await findInvoiceNumberConflict(req.userId, manualInvoiceNumber);
      if (conflict) return res.status(409).json({ message: conflict });
    }

    const transport = await resolveSaleTransport(normalizedBody, req.userId);

    // From a weighbridge ticket: the weights are the ticket's, never the typed ones
    let ticketWeights = {};
    if (weighmentId) {
      claimedWeighment = await claimWeighment(req.userId, weighmentId, "sale");
      if (!sameVehicle(claimedWeighment.vehicleNo, normalizedBody.vehicleNo)) {
        throw new Error(`RST ${claimedWeighment.rstNo} is for vehicle ${claimedWeighment.vehicleNo}`);
      }
      if ((normalizedBody.pricingMode || "per_ton") === "per_ton" && Math.abs(toNumber(normalizedBody.netWeight) - claimedWeighment.netKg) > 0.01) {
        throw new Error(`Net weight must be ${claimedWeighment.netKg} kg as on RST ${claimedWeighment.rstNo}`);
      }
      ticketWeights = weighmentWeights(claimedWeighment);
    }

    const payload = {
      ...normalizedBody,
      ...transport,
      ...ticketWeights,
      userId: req.userId,
      saleDate: normalizedBody.saleDate || new Date(),
      invoiceNumber: manualInvoiceNumber || await createInvoiceNumber(req.userId, normalizedBody.saleDate),
      paidAmount: breakdown.paidAmount,
      type: breakdown.type,
      account: await resolveAccountId(req.userId, normalizedBody.account),
    };

    const sales = await Sales.create(payload);
    if (claimedWeighment) {
      await linkWeighment(claimedWeighment._id, "sale", sales._id);
      claimedWeighment = null;
    }
    await syncSaleAutoReceipts(sales, req.userId);
    await syncSaleTransportEntries(sales);
    return res.status(201).json(serializeSale(sales));
  } catch (error) {
    // The sale was not saved, so its ticket is free again
    if (claimedWeighment) await releaseWeighment(req.userId, claimedWeighment._id).catch(() => {});
    if (isDuplicateInvoiceError(error)) {
      return res.status(409).json({ message: "This Invoice / Slip No is already used by another sale" });
    }
    return res.status(400).json({
      message: error.message || "Failed to create sales",
      error: error.message,
    });
  }
};

const getAllSales = async (req, res) => {
  try {
    const query = scopedFilter(req);
    if (req.visibilityBoundary) {
       query.saleDate = { $gte: req.visibilityBoundary };
    }
    applyCreatorFilter(req, query);

    const from = req.query.from ? new Date(req.query.from) : null;
    const to = req.query.to ? new Date(req.query.to) : null;
    if ((from && !Number.isNaN(from.getTime())) || (to && !Number.isNaN(to.getTime()))) {
      const range = { ...(query.saleDate || {}) };
      if (from && !Number.isNaN(from.getTime())) {
        range.$gte = range.$gte && range.$gte > from ? range.$gte : from;
      }
      if (to && !Number.isNaN(to.getTime())) range.$lte = to;
      query.saleDate = range;
    }

    // ?gst=gst for GST sales only, ?gst=non_gst for the rest
    if (req.query.gst === "gst") query.isGst = true;
    else if (req.query.gst === "non_gst") query.isGst = { $ne: true };
    // ?royalty=royalty for royalty sales only, ?royalty=non_royalty for the rest
    if (req.query.royalty === "royalty") query.isRoyalty = true;
    else if (req.query.royalty === "non_royalty") query.isRoyalty = { $ne: true };

    // ?material=20mm for one material only (any case)
    const material = String(req.query.material || "").trim();
    const materialMatch = material ? { $regex: `^${material.replace(/[^a-z0-9]/gi, "\\$&")}$`, $options: "i" } : null;

    // Without ?page the full list (of the ?from/?to period, if given) is returned: other screens and the Excel export use this
    if (req.query.page === undefined) {
      if (materialMatch) query.stoneSize = materialMatch;
      const sales = await Sales.find(query).sort({ createdAt: -1 });
      return res.json(sales.map(serializeSale));
    }

    const search = String(req.query.search || "").trim();
    if (search) {
      const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      // The party name lives on the party, not on the sale: find the matching parties first
      const matchingParties = await Party.find({ userId: req.userId, name: pattern }).select("_id").lean();
      query.$or = [
        { invoiceNumber: pattern },
        ...(matchingParties.length ? [{ partyId: { $in: matchingParties.map((party) => party._id) } }] : []),
        { vehicleNo: pattern },
        { stoneSize: pattern },
        { type: pattern },
        { notes: pattern },
      ];
    }

    // The stats cover every material of the period (for the material-wise list); the entries follow ?material
    const statsQuery = { ...query };
    if (materialMatch) query.stoneSize = materialMatch;

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const [sales, total, statRows] = await Promise.all([
      Sales.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Sales.countDocuments(query),
      Sales.find(statsQuery)
        .select("totalAmount gstAmount isGst isRoyalty royaltyAmount transportMode transportCharge type netWeight stoneSize pricingMode cubicMeterQty")
        .lean(),
    ]);

    const summary = { totalAmount: 0, gstAmount: 0, gstCount: 0, royaltyAmount: 0, royaltyCount: 0, transportCharge: 0, transportCount: 0, cashAmount: 0, creditAmount: 0, totalWeight: 0 };
    const materialMap = new Map();
    statRows.forEach((row) => {
      const amount = Number(row.totalAmount || 0);
      const weight = Number(row.netWeight || 0);
      const key = String(row.stoneSize || "unknown").trim().toLowerCase() || "unknown";

      const entry = materialMap.get(key) || { materialType: key, count: 0, totalAmount: 0, totalWeight: 0, totalCubicMeter: 0 };
      entry.count += 1;
      entry.totalAmount += amount;
      entry.totalWeight += weight;
      if (row.pricingMode === "per_cubic_meter") entry.totalCubicMeter += Number(row.cubicMeterQty || 0);
      materialMap.set(key, entry);

      if (material && key !== material.toLowerCase()) return;
      summary.totalAmount += amount;
      summary.totalWeight += weight;
      if (row.isGst) {
        summary.gstAmount += Number(row.gstAmount || 0);
        summary.gstCount += 1;
      }
      // Transport charged to the party: only on a sale carried in my / a hired vehicle
      if (row.transportMode && row.transportMode !== "party" && Number(row.transportCharge || 0) > 0) {
        summary.transportCharge += Number(row.transportCharge || 0);
        summary.transportCount += 1;
      }
      if (row.isRoyalty) {
        summary.royaltyAmount += Number(row.royaltyAmount || 0);
        summary.royaltyCount += 1;
      }
      if (row.type === "cash") summary.cashAmount += amount;
      else summary.creditAmount += amount;
    });
    const materialStats = [...materialMap.values()].sort((x, y) => y.totalAmount - x.totalAmount);

    return res.json({
      sales: sales.map(serializeSale),
      summary: { ...summary, count: total },
      materialStats,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(Math.ceil(total / limit), 1),
      },
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to fetch sales",
      error: error.message,
    });
  }
};

const getSalesById = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid sales id" });
  }

  try {
    const query = scopedIdFilter(req, id);
    if (req.visibilityBoundary) {
      query.saleDate = { $gte: req.visibilityBoundary };
    }
    applyCreatorFilter(req, query);

    const sales = await Sales.findOne(query);

    if (!sales) {
      return res.status(404).json({ message: "Sales not found" });
    }

    return res.json(serializeSale(sales));
  } catch (error) {
    return res.status(500).json({
      message: "Failed to fetch sales",
      error: error.message,
    });
  }
};

// Everything the invoice of one sale prints: the sale, who it was sold to, and the crusher selling it
const getSaleInvoice = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid sales id" });
  }

  try {
    const query = scopedIdFilter(req, id);
    if (req.visibilityBoundary) {
      query.saleDate = { $gte: req.visibilityBoundary };
    }
    applyCreatorFilter(req, query);

    const sale = await Sales.findOne(query);
    if (!sale) {
      return res.status(404).json({ message: "Sales not found" });
    }

    const [party, seller] = await Promise.all([
      Party.findOne({ _id: sale.partyId, userId: req.userId }).select("name mobile email address gstin state pincode").lean(),
      User.findById(req.userId).select("name mobile email state district businessAddress gstin").lean(),
    ]);

    return res.json({
      sale: serializeSale(sale),
      party: party
        ? {
            name: party.name || "",
            mobile: party.mobile || "",
            email: party.email || "",
            address: party.address || "",
            gstin: party.gstin || "",
            state: party.state || "",
            pincode: party.pincode || "",
          }
        : null,
      seller: {
        name: seller?.name || "",
        mobile: seller?.mobile || "",
        email: seller?.email || "",
        address: seller?.businessAddress || "",
        district: seller?.district || "",
        state: seller?.state || "",
        gstin: seller?.gstin || "",
      },
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to load the invoice",
      error: error.message,
    });
  }
};

const editSales = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid sales id" });
  }

  try {
    const sales = await Sales.findOne(scopedIdFilter(req, id));

    if (!sales) {
      return res.status(404).json({ message: "Sales not found" });
    }

    const linkedReturn = await SaleReturn.findOne({ userId: req.userId, sale: sales._id }).select("voucherNumber");
    if (linkedReturn) {
      return res.status(400).json({ message: `This sale has return ${linkedReturn.voucherNumber}. Delete the return first.` });
    }

    // Weights read from the weighbridge stay as they were; other fields can still be corrected
    const { weighmentId: _ignoredWeighment, weightSource: _ignoredSource, ...editBody } = req.body || {};
    const updatePayload = await resolveSalesVehicle(
      normalizeSalesPayload(sales.weighmentId ? stripLockedFields(editBody) : editBody),
      req.userId,
      sales.transportMode
    );
    if (sales.weighmentId) {
      delete updatePayload.tareWeight;
      if (updatePayload.vehicleNo && !sameVehicle(updatePayload.vehicleNo, sales.vehicleNo)) {
        throw new Error("The vehicle of a weighbridge sale cannot be changed");
      }
    }
    // Allow correcting the invoice / slip number; a blank value keeps the existing one
    const nextInvoiceNumber = normalizeInvoiceNumber(updatePayload.invoiceNumber);
    delete updatePayload.invoiceNumber;
    if (nextInvoiceNumber && nextInvoiceNumber !== sales.invoiceNumber) {
      const conflict = await findInvoiceNumberConflict(req.userId, nextInvoiceNumber, sales._id);
      if (conflict) return res.status(409).json({ message: conflict });
      updatePayload.invoiceNumber = nextInvoiceNumber;
    }

    if (Object.prototype.hasOwnProperty.call(updatePayload, "partyId")) {
      if (!updatePayload.partyId || !mongoose.Types.ObjectId.isValid(updatePayload.partyId)) {
        throw new Error("Party is required");
      }

      const party = await Party.findOne({ _id: updatePayload.partyId, userId: req.userId }).select("_id");
      if (!party) {
        throw new Error("Party not found");
      }
    }

    const nextTotalAmount = Object.prototype.hasOwnProperty.call(updatePayload, "totalAmount")
      ? updatePayload.totalAmount
      : sales.totalAmount;
    const nextPaidAmount = Object.prototype.hasOwnProperty.call(updatePayload, "paidAmount")
      ? updatePayload.paidAmount
      : sales.paidAmount;
    const breakdown = getSalePaymentBreakdown(nextTotalAmount, nextPaidAmount);

    if (Object.prototype.hasOwnProperty.call(updatePayload, "account")) {
      updatePayload.account = await resolveAccountId(req.userId, updatePayload.account);
    }

    // An update that sends no transport fields keeps the saved ones
    if (Object.prototype.hasOwnProperty.call(updatePayload, "transportMode")) {
      Object.assign(updatePayload, await resolveSaleTransport(updatePayload, req.userId));
    }

    Object.assign(sales, updatePayload, {
      paidAmount: breakdown.paidAmount,
      type: breakdown.type,
    });

    await sales.save();
    await syncSaleAutoReceipts(sales, req.userId);
    await syncSaleTransportEntries(sales);

    return res.json(serializeSale(sales));
  } catch (error) {
    if (isDuplicateInvoiceError(error)) {
      return res.status(409).json({ message: "This Invoice / Slip No is already used by another sale" });
    }
    return res.status(400).json({
      message: error.message || "Failed to update sales",
      error: error.message,
    });
  }
};

const deleteSales = async (req, res) => {
  const { id } = req.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ message: "Invalid sales id" });
  }

  try {
    const linkedReturn = await SaleReturn.findOne({ userId: req.userId, sale: id }).select("voucherNumber");
    if (linkedReturn) {
      return res.status(400).json({ message: `This sale has return ${linkedReturn.voucherNumber}. Delete the return first.` });
    }

    const sales = await Sales.findOneAndDelete(scopedIdFilter(req, id));

    if (!sales) {
      return res.status(404).json({ message: "Sales not found" });
    }

    await Receipt.deleteMany({
      userId: req.userId,
      originSaleId: sales._id,
      receiptSource: { $in: AUTO_RECEIPT_SOURCES },
    });
    await deleteSaleTransportEntries(req.userId, sales._id);
    // Its weighbridge ticket can be used for a new sale
    await releaseWeighment(req.userId, sales.weighmentId);

    return res.json({ message: "Sales deleted successfully" });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to delete sales",
      error: error.message,
    });
  }
};

// ---------- Bulk rate: the owner prices many sales of a party at once (staff enter the quantity only) ----------

const round2 = (value) => Math.round(toNumber(value) * 100) / 100;

const PRICING_MODES = ["per_ton", "per_cubic_meter"];

// What a sale is billed on in a pricing mode: tons (net weight) per ton, cubic feet per cft
const saleQty = (sale, mode = sale.pricingMode) => (mode === "per_cubic_meter" ? toNumber(sale.cubicMeterQty) : toNumber(sale.netWeight) / 1000);

// The sale's amounts at a new rate (in pricing mode `mode`), worked out the way the sale form does:
// material (qty x rate) + royalty, GST on those two for a GST sale, plus the transport charged to the party (no GST on it)
const amountsAtRate = (sale, rate, mode = sale.pricingMode) => {
  const material = saleQty(sale, mode) * rate;
  const royalty = sale.isRoyalty ? toNumber(sale.royaltyAmount) : 0;
  const gstAmount = sale.isGst ? round2((material + royalty) * toNumber(sale.gstRate) / 100) : 0;
  const transport = sale.transportMode && sale.transportMode !== "party" ? toNumber(sale.transportCharge) : 0;
  return { rate, pricingMode: mode, gstAmount, totalAmount: round2(material + royalty + gstAmount + transport) };
};

/**
 * GET /sales/rate-entries?partyId=&material=&noRate=1&from=&to= (owner): a party's sales for bulk pricing, newest first.
 * noRate=1: only sales still without a rate. locked: why a sale cannot be priced here (it has a return).
 */
const getRateEntries = async (req, res) => {
  const { partyId } = req.query;
  if (!partyId || !mongoose.Types.ObjectId.isValid(partyId)) return res.status(400).json({ message: "Pick a party" });
  try {
    const query = { userId: req.userId, partyId };
    const material = String(req.query.material || "").trim();
    if (material) query.stoneSize = { $regex: `^${material.replace(/[^a-z0-9]/gi, "\\$&")}$`, $options: "i" };
    if (req.query.noRate === "1" || req.query.noRate === "true") query.rate = { $in: [0, null] };
    const from = req.query.from ? new Date(req.query.from) : null;
    const to = req.query.to ? new Date(req.query.to) : null;
    if (from && !Number.isNaN(from.getTime())) query.saleDate = { ...(query.saleDate || {}), $gte: from };
    if (to && !Number.isNaN(to.getTime())) {
      to.setHours(23, 59, 59, 999);
      query.saleDate = { ...(query.saleDate || {}), $lte: to };
    }

    const sales = await Sales.find(query)
      .select("saleDate createdAt invoiceNumber vehicleNo stoneSize pricingMode netWeight cubicMeterQty rate totalAmount paidAmount type isGst gstRate isRoyalty royaltyAmount transportMode transportCharge createdBy")
      .sort({ saleDate: -1, createdAt: -1 })
      .limit(1000)
      .lean();
    const returned = await SaleReturn.find({ userId: req.userId, sale: { $in: sales.map((sale) => sale._id) } }).select("sale voucherNumber").lean();
    const returnOf = new Map(returned.map((entry) => [String(entry.sale), entry.voucherNumber]));
    return res.json(sales.map((sale) => ({
      ...sale,
      qty: saleQty(sale),
      tons: toNumber(sale.netWeight) / 1000,
      cft: toNumber(sale.cubicMeterQty),
      locked: returnOf.has(String(sale._id)) ? `Has return ${returnOf.get(String(sale._id))}` : "",
    })));
  } catch (error) {
    return res.status(500).json({ message: "Failed to load sales", error: error.message });
  }
};

const GST_MODES = ["keep", "none", "extra", "inclusive"];

/**
 * POST /sales/bulk-rate { ids, rate, pricingMode, gstMode, gstRate } (owner): sets one rate on the picked sales and works out each total again.
 * pricingMode per_ton / per_cubic_meter: what the rate is per; each sale is billed that way from now on (a sale with
 * no weight for per ton, or no cft for per cft, is skipped). Without it, the picked sales must all be priced the same way.
 * gstMode: keep (each sale stays GST / non-GST as it is), none (no GST on any), extra (GST sale, GST added on top of the rate),
 * inclusive (GST sale, the rate entered already has GST in it: the sale's rate becomes rate / (1 + GST%)).
 * Money already received on a sale stays; it becomes cash / part paid / credit by the new total.
 */
const bulkUpdateRate = async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))].filter((id) => mongoose.Types.ObjectId.isValid(id));
  const rate = Number(req.body?.rate);
  const gstMode = GST_MODES.includes(req.body?.gstMode) ? req.body.gstMode : "keep";
  const gstRate = Number(req.body?.gstRate);
  if (!ids.length) return res.status(400).json({ message: "Pick the sales to change" });
  if (ids.length > 1000) return res.status(400).json({ message: "Pick up to 1000 sales at a time" });
  if (!Number.isFinite(rate) || rate < 0) return res.status(400).json({ message: "Enter a valid rate" });
  if ((gstMode === "extra" || gstMode === "inclusive") && !(Number.isFinite(gstRate) && gstRate > 0 && gstRate <= 100)) {
    return res.status(400).json({ message: "Enter the GST %" });
  }
  // The rate put on each sale: without GST, when the rate entered includes it
  const saleRate = gstMode === "inclusive" ? round2(rate / (1 + gstRate / 100)) : rate;

  try {
    const sales = await Sales.find({ _id: { $in: ids }, userId: req.userId });
    if (!sales.length) return res.status(404).json({ message: "Sales not found" });
    const chosenMode = PRICING_MODES.includes(req.body?.pricingMode) ? req.body.pricingMode : null;
    const modes = new Set(sales.map((sale) => sale.pricingMode || "per_ton"));
    if (!chosenMode && modes.size > 1) return res.status(400).json({ message: "Pick sales of one kind only: per ton or per cft. The rate means a different thing for each." });

    const returned = await SaleReturn.find({ userId: req.userId, sale: { $in: sales.map((sale) => sale._id) } }).select("sale").lean();
    const hasReturn = new Set(returned.map((entry) => String(entry.sale)));

    let updated = 0;
    const skipped = [];
    for (const sale of sales) {
      if (hasReturn.has(String(sale._id))) {
        skipped.push({ id: sale._id, invoiceNumber: sale.invoiceNumber, reason: "Has a sale return" });
        continue;
      }
      const mode = chosenMode || sale.pricingMode || "per_ton";
      if (saleQty(sale, mode) <= 0) {
        skipped.push({ id: sale._id, invoiceNumber: sale.invoiceNumber, reason: mode === "per_cubic_meter" ? "No cft on the sale" : "No weight on the sale" });
        continue;
      }
      if (gstMode === "none") {
        sale.isGst = false;
        sale.gstRate = 0;
      } else if (gstMode === "extra" || gstMode === "inclusive") {
        sale.isGst = true;
        sale.gstRate = gstRate;
      }
      const next = amountsAtRate(sale, saleRate, mode);
      const breakdown = getSalePaymentBreakdown(next.totalAmount, sale.paidAmount);
      Object.assign(sale, next, { paidAmount: breakdown.paidAmount, type: breakdown.type });
      await sale.save();
      await syncSaleAutoReceipts(sale, req.userId);
      updated += 1;
    }
    return res.json({ updated, skipped });
  } catch (error) {
    return res.status(400).json({ message: error.message || "Failed to update the rates" });
  }
};

module.exports = {
  // The Activity Center returns a sale in the same shape as this list
  serializeSale,
  getRateEntries,
  bulkUpdateRate,
  createSales,
  getAllSales,
  getSalesById,
  getSaleInvoice,
  editSales,
  deleteSales,
};
