const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const Employee = require("../models/Employee");
const { ensureDieselStock } = require("../utils/diesel");
const { ensureDefaultExpenseTypes } = require("../utils/expenseTypes");

const saltRounds = 10;
const AUTH_COOKIE_NAME = process.env.AUTH_COOKIE_NAME || "auth_token";

const hashPassword = async (password) => {
  return await bcrypt.hash(password, saltRounds);
};

const verifyPassword = async (password, storedPassword) => {
  return await bcrypt.compare(password, storedPassword);
};

const sanitizeUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  mobile: user.mobile,
  state: user.state,
  district: user.district,
  lastLoginAt: user.lastLoginAt,
  language: user.language || "en",
  // How a new sale starts: "per_ton" or "per_cubic_meter" (shown as cubic feet)
  defaultPricingMode: user.defaultPricingMode || "per_ton",
  recordBothQuantities: Boolean(user.recordBothQuantities),
  ownBoulderDefault: Boolean(user.ownBoulderDefault),
  gstRate: user.gstRate ?? 5,
  royaltyRate: user.royaltyRate ?? 0,
  businessAddress: user.businessAddress || "",
  gstin: user.gstin || "",
  // The owner's subscription, shown on the Settings page
  plan: {
    type: user.planType || "yearly",
    startAt: user.planStartAt || null,
    endAt: user.planEndAt || null,
  },
  featureAccess: {
    saleReturn: Boolean(user.featureAccess?.saleReturn),
    stockAdjustment: Boolean(user.featureAccess?.stockAdjustment),
    weighbridge: Boolean(user.featureAccess?.weighbridge),
  },
  materialRates: {
    tenMmRate: Number(user.materialRates?.tenMmRate || 0),
    tenMmRatePerCubicMeter: Number(user.materialRates?.tenMmRatePerCubicMeter || 0),
    twentyMmRate: Number(user.materialRates?.twentyMmRate || 0),
    twentyMmRatePerCubicMeter: Number(user.materialRates?.twentyMmRatePerCubicMeter || 0),
    fortyMmRate: Number(user.materialRates?.fortyMmRate || 0),
    fortyMmRatePerCubicMeter: Number(user.materialRates?.fortyMmRatePerCubicMeter || 0),
    sixtyMmRate: Number(user.materialRates?.sixtyMmRate || 0),
    sixtyMmRatePerCubicMeter: Number(user.materialRates?.sixtyMmRatePerCubicMeter || 0),
    sixMmRate: Number(user.materialRates?.sixMmRate || 0),
    sixMmRatePerCubicMeter: Number(user.materialRates?.sixMmRatePerCubicMeter || 0),
    fourMmRate: Number(user.materialRates?.fourMmRate || 0),
    fourMmRatePerCubicMeter: Number(user.materialRates?.fourMmRatePerCubicMeter || 0),
    wmmRate: Number(user.materialRates?.wmmRate || 0),
    wmmRatePerCubicMeter: Number(user.materialRates?.wmmRatePerCubicMeter || 0),
    gsbRate: Number(user.materialRates?.gsbRate || 0),
    gsbRatePerCubicMeter: Number(user.materialRates?.gsbRatePerCubicMeter || 0),
    dustRate: Number(user.materialRates?.dustRate || 0),
    dustRatePerCubicMeter: Number(user.materialRates?.dustRatePerCubicMeter || 0),
  },
  customMaterials: (user.customMaterials || []).map((item) => ({
    name: item.name,
    rate: Number(item.rate || 0),
    ratePerCubicMeter: Number(item.ratePerCubicMeter || 0),
  })),
});

const generateToken = (id) => (
  jwt.sign({ id }, process.env.JWT_SECRET || "your_jwt_secret", {
    expiresIn: "7d",
  })
);

const { redeemAccessToken, createAdminSessionToken } = require("../utils/adminAccess");
const { isAccountActive } = require("../utils/accountStatus");
const { readSections } = require("../utils/staffSections");

const getCookieOptions = () => {
  const isProduction = process.env.NODE_ENV === "production";

  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "none" : "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/",
  };
};

const setAuthCookie = (res, token) => {
  res.cookie(AUTH_COOKIE_NAME, token, getCookieOptions());
};

const clearAuthCookie = (res) => {
  res.clearCookie(AUTH_COOKIE_NAME, {
    ...getCookieOptions(),
    maxAge: undefined,
  });
};

const LANGUAGES = ["en", "hi", "both"];
const PRICING_MODES = ["per_ton", "per_cubic_meter"];

const normalizeRateValue = (value) => {
  const numericValue = Number(value || 0);
  if (!Number.isFinite(numericValue) || numericValue < 0) return 0;
  return numericValue;
};

const DEFAULT_MATERIALS = ["60mm", "40mm", "20mm", "10mm", "6mm", "4mm", "dust", "wmm", "gsb"];
const MAX_CUSTOM_MATERIALS = 50;

// The owner's own materials: named, no repeats (any case), none that is already a usual size
const normalizeCustomMaterials = (list) => {
  const seen = new Set(DEFAULT_MATERIALS);
  const result = [];
  (Array.isArray(list) ? list : []).forEach((item) => {
    const name = String(item?.name || "").replace(/\s+/g, " ").trim().slice(0, 40);
    const key = name.toLowerCase();
    if (!name || seen.has(key) || result.length >= MAX_CUSTOM_MATERIALS) return;
    seen.add(key);
    result.push({
      name,
      rate: normalizeRateValue(item?.rate),
      ratePerCubicMeter: normalizeRateValue(item?.ratePerCubicMeter),
    });
  });
  return result;
};

const signupUser = async (req, res) => {
  try {
    const { companyName, phone, password } = req.body;
    const name = typeof companyName === "string" ? companyName.trim() : "";
    const mobile = typeof phone === "string" ? phone.trim() : "";
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";

    // Mobile number and email are both mandatory for a new account
    if (!name || !mobile || !email || !password) {
      return res.status(400).json({ message: "Company name, mobile number, email and password are required", field: "required" });
    }

    const phoneRegex = /^\d{10}$/;
    if (!phoneRegex.test(mobile)) {
      return res.status(400).json({ message: "Mobile number must be exactly 10 digits", field: "phone" });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ message: "Enter a valid email address", field: "email" });
    }

    if (password && password.length < 6) {
      return res.status(400).json({ message: "Password must be at least 6 characters", field: "password" });
    }

    const existingUser = await User.findOne({ mobile });
    if (existingUser) {
      return res.status(409).json({ message: "User with this mobile number already exists", field: "phone" });
    }

    const existingEmail = await User.findOne({ email });
    if (existingEmail) {
      return res.status(409).json({ message: "User with this email already exists", field: "email" });
    }

    const hashedPassword = await hashPassword(password);

    const user = await User.create({
      name,
      mobile,
      email,
      password: hashedPassword,
      lastLoginAt: new Date(),
    });

    // Every account starts with a Diesel item; the diesel report creates it later if this fails
    await ensureDieselStock(user._id).catch(() => {});
    // And with the usual expense types; the server-start backfill retries if this fails
    await ensureDefaultExpenseTypes(user._id).catch(() => {});

    const token = generateToken(user._id);
    setAuthCookie(res, token);

    return res.status(201).json({
      success: true,
      message: "Signup successful",
      user: sanitizeUser(user),
    });
  } catch (error) {
    if (error.code === 11000) {
      const field = Object.keys(error.keyPattern)[0];
      if (field === 'mobile') {
        return res.status(409).json({ message: "User with this mobile number already exists", field: "phone" });
      }
      if (field === 'email') {
        return res.status(409).json({ message: "User with this email already exists", field: "email" });
      }
      return res.status(409).json({ message: "User already exists" });
    }

    return res.status(500).json({ message: "Failed to signup user" });
  }
};

const loginUser = async (req, res) => {
  try {
    const { emailOrPhone, password } = req.body;
    const login = typeof emailOrPhone === "string" ? emailOrPhone.trim() : "";

    if (!login || !password) {
      return res
        .status(400)
        .json({ message: "Mobile number or email and password are required" });
    }

    // Owners log in with their mobile number or their email
    const query = login.includes("@") ? { email: login.toLowerCase() } : { mobile: login };
    const user = await User.findOne(query).select("+password");
    if (!user || !(await verifyPassword(password, user.password))) {
      return res.status(401).json({ message: "Invalid mobile number, email or password" });
    }

    user.lastLoginAt = new Date();
    await user.save();

    const token = generateToken(user._id);
    setAuthCookie(res, token);

    // A deactivated account can still sign in; the app shows it the deactivated notice
    const signedIn = sanitizeUser(user);
    if (user.isActive === false) signedIn.deactivated = true;

    return res.json({
      success: true,
      message: "Login successful",
      user: signedIn,
    });
  } catch (error) {
    return res.status(500).json({ message: "Failed to login user" });
  }
};

const employeeLogin = async (req, res) => {
  try {
    const { mobile, password } = req.body;

    if (!mobile || !password) {
      return res.status(400).json({ message: "Mobile number and password are required" });
    }

    const emp = await Employee.findOne({ mobile: mobile.trim() }).select("+password");
    if (!emp || !(await verifyPassword(password, emp.password))) {
      return res.status(401).json({ message: "Invalid mobile number or password" });
    }

    if (!emp.isActive) {
      return res.status(403).json({ message: "Your access has been revoked by the owner" });
    }

    // Staff of a deactivated account sign in too, and see the same deactivated notice
    const accountActive = await isAccountActive(emp.ownerId);

    const token = jwt.sign(
      { id: emp.ownerId, employeeId: emp._id, role: 'employee' },
      process.env.JWT_SECRET || "your_jwt_secret",
      { expiresIn: "7d" }
    );
    
    setAuthCookie(res, token);

    return res.json({
      success: true,
      message: "Staff login successful",
      user: {
         id: emp.ownerId, 
         employeeId: emp._id,
         name: emp.name,
         mobile: emp.mobile,
         role: 'employee',
         permissions: emp.permissions,
         sections: readSections(emp.sections),
         historyLimitDays: emp.historyLimitDays,
         seeEntriesOf: emp.seeEntriesOf || "all",
         language: emp.language || "en",
         deactivated: !accountActive,
      },
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: "Failed to login staff" });
  }
};

module.exports = {
  signupUser,
  loginUser,
  employeeLogin,
  // An admin's one-time link: becomes an app session for that user, without counting as their sign-in
  adminAccessLogin: async (req, res) => {
    try {
      const { userId, adminId } = redeemAccessToken(req.body?.token);
      const user = await User.findById(userId);
      if (!user) {
        return res.status(404).json({ success: false, message: "User not found" });
      }

      setAuthCookie(res, createAdminSessionToken(user._id, adminId));
      const sanitized = sanitizeUser(user);
      sanitized.role = 'owner';
      sanitized.adminAccess = true;
      return res.json({ success: true, user: sanitized });
    } catch (error) {
      const expired = error.name === "TokenExpiredError";
      return res.status(401).json({
        success: false,
        message: expired ? "This access link has expired. Open it again from the admin panel." : error.message || "Invalid access link",
      });
    }
  },
  getCurrentUser: async (req, res) => {
    try {
      if (req.employee) {
        // Staff user session
        const owner = await User.findById(req.userId);
        if (!owner) return res.status(404).json({ success: false, message: "Owner account not found" });

        return res.json({
          success: true,
          data: {
             id: owner._id,
             employeeId: req.employee._id,
             name: req.employee.name,
             mobile: req.employee.mobile,
             role: 'employee',
             ownerName: owner.name,
             state: owner.state,
             district: owner.district,
             featureAccess: {
               saleReturn: Boolean(owner.featureAccess?.saleReturn),
               stockAdjustment: Boolean(owner.featureAccess?.stockAdjustment),
               weighbridge: Boolean(owner.featureAccess?.weighbridge),
             },
             materialRates: sanitizeUser(owner).materialRates,
             customMaterials: sanitizeUser(owner).customMaterials,
             defaultPricingMode: owner.defaultPricingMode || "per_ton",
             recordBothQuantities: Boolean(owner.recordBothQuantities),
             ownBoulderDefault: Boolean(owner.ownBoulderDefault),
             gstRate: owner.gstRate ?? 5,
             royaltyRate: owner.royaltyRate ?? 0,
             permissions: req.employee.permissions,
             sections: readSections(req.employee.sections),
             historyLimitDays: req.employee.historyLimitDays,
             seeEntriesOf: req.employee.seeEntriesOf || "all",
             language: req.employee.language || "en",
             deactivated: owner.isActive === false && !req.adminAccess,
          }
        });
      }

      // Standard owner session
      const user = await User.findById(req.userId);
      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      const sanitized = sanitizeUser(user);
      sanitized.role = 'owner';
      if (req.adminAccess) sanitized.adminAccess = true;
      else if (user.isActive === false) sanitized.deactivated = true;

      return res.json({
        success: true,
        data: sanitized,
      });
    } catch (error) {
      console.error(error);
      return res.status(500).json({ message: "Failed to get current user" });
    }
  },
  logoutUser: async (req, res) => {
    try {
      clearAuthCookie(res);
      return res.json({ message: "Logout successful" });
    } catch (error) {
      return res.status(500).json({ message: "Failed to logout" });
    }
  },
  // The app language of whoever is signed in: the staff login itself, or the owner
  updateCurrentUserLanguage: async (req, res) => {
    try {
      const language = req.body?.language;
      if (!LANGUAGES.includes(language)) {
        return res.status(400).json({ success: false, message: "Choose English, Hindi or both" });
      }

      // An admin looking inside the account does not change the owner's own choice
      if (req.adminAccess) return res.json({ success: true, language });

      if (req.employee) {
        await Employee.updateOne({ _id: req.employee._id }, { $set: { language } });
      } else {
        const updated = await User.updateOne({ _id: req.userId }, { $set: { language } });
        if (!updated.matchedCount) return res.status(404).json({ success: false, message: "User not found" });
      }

      return res.json({ success: true, language });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Failed to save the language" });
    }
  },
  // Change the password of whoever is signed in (the owner, or the staff login itself).
  // Wrong current password answers 400, not 401: the app sends any 401 back to the login page.
  changePassword: async (req, res) => {
    try {
      if (req.adminAccess) {
        return res.status(403).json({ success: false, message: "The password cannot be changed from admin access" });
      }

      const currentPassword = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
      const newPassword = typeof req.body?.newPassword === "string" ? req.body.newPassword : "";
      const confirmPassword = typeof req.body?.confirmPassword === "string" ? req.body.confirmPassword : "";

      if (!currentPassword || !newPassword || !confirmPassword) {
        return res.status(400).json({ success: false, message: "Fill in all the password fields", field: "required" });
      }
      if (newPassword.length < 6) {
        return res.status(400).json({ success: false, message: "New password must be at least 6 characters", field: "newPassword" });
      }
      if (newPassword.length > 128) {
        return res.status(400).json({ success: false, message: "New password is too long", field: "newPassword" });
      }
      if (newPassword !== confirmPassword) {
        return res.status(400).json({ success: false, message: "New passwords do not match", field: "confirmPassword" });
      }

      const Model = req.employee ? Employee : User;
      const account = await Model.findById(req.employee ? req.employee._id : req.userId).select("+password");
      if (!account) {
        return res.status(404).json({ success: false, message: "Account not found" });
      }

      if (!(await verifyPassword(currentPassword, account.password))) {
        return res.status(400).json({ success: false, message: "Current password is incorrect", field: "currentPassword" });
      }
      if (await verifyPassword(newPassword, account.password)) {
        return res.status(400).json({ success: false, message: "New password must be different from the current one", field: "newPassword" });
      }

      const hashed = await hashPassword(newPassword);
      await Model.updateOne({ _id: account._id }, { $set: { password: hashed } });

      return res.json({ success: true, message: "Password updated successfully" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Failed to update the password" });
    }
  },
  updateCurrentUserSettings: async (req, res) => {
    try {
      const user = await User.findById(req.userId);
      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      // Only what was sent changes: saving the rates leaves the default sale type alone, and the other way round
      if (req.body?.featureAccess) {
        user.featureAccess = {
          saleReturn: Boolean(req.body?.featureAccess?.saleReturn),
          stockAdjustment: Boolean(req.body?.featureAccess?.stockAdjustment),
          // Set by the admin only
          weighbridge: Boolean(user.featureAccess?.weighbridge),
        };
      }
      if (req.body?.materialRates) {
        user.materialRates = {
          tenMmRate: normalizeRateValue(req.body?.materialRates?.tenMmRate),
          tenMmRatePerCubicMeter: normalizeRateValue(req.body?.materialRates?.tenMmRatePerCubicMeter),
          twentyMmRate: normalizeRateValue(req.body?.materialRates?.twentyMmRate),
          twentyMmRatePerCubicMeter: normalizeRateValue(req.body?.materialRates?.twentyMmRatePerCubicMeter),
          fortyMmRate: normalizeRateValue(req.body?.materialRates?.fortyMmRate),
          fortyMmRatePerCubicMeter: normalizeRateValue(req.body?.materialRates?.fortyMmRatePerCubicMeter),
          sixtyMmRate: normalizeRateValue(req.body?.materialRates?.sixtyMmRate),
          sixtyMmRatePerCubicMeter: normalizeRateValue(req.body?.materialRates?.sixtyMmRatePerCubicMeter),
          sixMmRate: normalizeRateValue(req.body?.materialRates?.sixMmRate),
          sixMmRatePerCubicMeter: normalizeRateValue(req.body?.materialRates?.sixMmRatePerCubicMeter),
          fourMmRate: normalizeRateValue(req.body?.materialRates?.fourMmRate),
          fourMmRatePerCubicMeter: normalizeRateValue(req.body?.materialRates?.fourMmRatePerCubicMeter),
          wmmRate: normalizeRateValue(req.body?.materialRates?.wmmRate),
          wmmRatePerCubicMeter: normalizeRateValue(req.body?.materialRates?.wmmRatePerCubicMeter),
          gsbRate: normalizeRateValue(req.body?.materialRates?.gsbRate),
          gsbRatePerCubicMeter: normalizeRateValue(req.body?.materialRates?.gsbRatePerCubicMeter),
          dustRate: normalizeRateValue(req.body?.materialRates?.dustRate),
          dustRatePerCubicMeter: normalizeRateValue(req.body?.materialRates?.dustRatePerCubicMeter),
        };
      }
      if (req.body?.customMaterials !== undefined) {
        user.customMaterials = normalizeCustomMaterials(req.body.customMaterials);
      }
      if (req.body?.defaultPricingMode !== undefined) {
        if (req.employee) {
          return res.status(403).json({ success: false, message: "Only the owner can change the default sale type" });
        }
        if (!PRICING_MODES.includes(req.body.defaultPricingMode)) {
          return res.status(400).json({ success: false, message: "Choose per ton or per cubic feet" });
        }
        user.defaultPricingMode = req.body.defaultPricingMode;
      }
      if (req.body?.recordBothQuantities !== undefined) {
        if (req.employee) {
          return res.status(403).json({ success: false, message: "Only the owner can change how sales are recorded" });
        }
        user.recordBothQuantities = Boolean(req.body.recordBothQuantities);
      }
      if (req.body?.ownBoulderDefault !== undefined) {
        if (req.employee) {
          return res.status(403).json({ success: false, message: "Only the owner can change how boulder entries start" });
        }
        user.ownBoulderDefault = Boolean(req.body.ownBoulderDefault);
      }
      if (req.body?.gstRate !== undefined) {
        if (req.employee) {
          return res.status(403).json({ success: false, message: "Only the owner can change the GST rate" });
        }
        const gstRate = Number(req.body.gstRate);
        if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 100) {
          return res.status(400).json({ success: false, message: "GST rate must be between 0 and 100" });
        }
        user.gstRate = Math.round(gstRate * 100) / 100;
      }
      // Profile: the company (crusher) name and state, owner only
      if (req.body?.name !== undefined || req.body?.state !== undefined) {
        if (req.employee) {
          return res.status(403).json({ success: false, message: "Only the owner can change the profile" });
        }
        if (req.body?.name !== undefined) {
          const name = String(req.body.name || "").trim().slice(0, 100);
          if (!name) {
            return res.status(400).json({ success: false, message: "Company name is required" });
          }
          user.name = name;
        }
        if (req.body?.state !== undefined) {
          user.state = String(req.body.state || "").trim().slice(0, 60);
        }
      }
      // Crusher address and GSTIN printed on sale invoices
      if (req.body?.businessAddress !== undefined || req.body?.gstin !== undefined) {
        if (req.employee) {
          return res.status(403).json({ success: false, message: "Only the owner can change the invoice details" });
        }
        if (req.body?.businessAddress !== undefined) {
          user.businessAddress = String(req.body.businessAddress || "").trim().slice(0, 300);
        }
        if (req.body?.gstin !== undefined) {
          const gstin = String(req.body.gstin || "").trim().toUpperCase();
          if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) {
            return res.status(400).json({ success: false, message: "GSTIN must be 15 letters / digits" });
          }
          user.gstin = gstin;
        }
      }
      if (req.body?.royaltyRate !== undefined) {
        if (req.employee) {
          return res.status(403).json({ success: false, message: "Only the owner can change the royalty rate" });
        }
        const royaltyRate = Number(req.body.royaltyRate);
        if (!Number.isFinite(royaltyRate) || royaltyRate < 0 || royaltyRate > 100000) {
          return res.status(400).json({ success: false, message: "Enter a valid royalty rate per ton" });
        }
        user.royaltyRate = Math.round(royaltyRate * 100) / 100;
      }

      await user.save();

      return res.json({
        success: true,
        message: "Settings updated successfully",
        user: sanitizeUser(user),
      });
    } catch (error) {
      return res.status(500).json({ message: "Failed to update settings" });
    }
  },
};
