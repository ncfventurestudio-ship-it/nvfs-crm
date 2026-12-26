export type AccountPrimaryType = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";

export interface AccountSubGroup {
  value: string;
  label: string;
}

export interface AccountGroupDefinition {
  id: string;
  label: string;
  type: AccountPrimaryType;
  defaultSubgroup: string;
  subgroups: AccountSubGroup[];
}

export const ACCOUNT_GROUPS: AccountGroupDefinition[] = [
  {
    id: "CURRENT_ASSETS",
    label: "Current Assets",
    type: "ASSET",
    defaultSubgroup: "CURRENT_ASSET",
    subgroups: [
      { value: "BANK", label: "Bank Accounts" },
      { value: "CASH_IN_HAND", label: "Cash-in-Hand" },
      { value: "SUNDRY_DEBTORS", label: "Sundry Debtors (Accounts Receivable)" },
      { value: "STOCK_IN_HAND", label: "Stock-in-Hand (Inventory)" },
      { value: "LOANS_ADVANCES_ASSET", label: "Loans & Advances (Asset)" },
      { value: "DEPOSITS_ASSET", label: "Deposits (Asset)" },
      { value: "PREPAID_EXPENSES", label: "Prepaid Expenses" },
      { value: "INPUT_TAX_ASSET", label: "Input Tax / GST Receivable" },
      { value: "CURRENT_ASSET", label: "Other Current Assets" },
    ],
  },
  {
    id: "FIXED_ASSETS",
    label: "Fixed Assets",
    type: "ASSET",
    defaultSubgroup: "FIXED_ASSET",
    subgroups: [
      { value: "FIXED_ASSET", label: "General Fixed Assets" },
      { value: "FIXED_ASSET_LAND_BUILDING", label: "Land & Buildings" },
      { value: "FIXED_ASSET_PLANT_MACHINERY", label: "Plant & Machinery" },
      { value: "FIXED_ASSET_FURNITURE", label: "Furniture & Fixtures" },
      { value: "FIXED_ASSET_VEHICLES", label: "Vehicles" },
      { value: "FIXED_ASSET_COMPUTERS", label: "Computers & IT Equipment" },
      { value: "FIXED_ASSET_INTANGIBLE", label: "Intangible Assets" },
    ],
  },
  {
    id: "INVESTMENTS",
    label: "Investments",
    type: "ASSET",
    defaultSubgroup: "LONG_TERM_INVESTMENT",
    subgroups: [
      { value: "LONG_TERM_INVESTMENT", label: "Long-Term Investments" },
      { value: "SHORT_TERM_INVESTMENT", label: "Short-Term Investments" },
      { value: "FIXED_DEPOSIT", label: "Fixed Deposits" },
      { value: "MUTUAL_FUNDS", label: "Mutual Funds & Securities" },
    ],
  },
  {
    id: "CURRENT_LIABILITIES",
    label: "Current Liabilities",
    type: "LIABILITY",
    defaultSubgroup: "CURRENT_LIABILITY",
    subgroups: [
      { value: "SUNDRY_CREDITORS", label: "Sundry Creditors (Accounts Payable)" },
      { value: "TAX_PAYABLE", label: "Duties & Taxes (GST / TDS Payable)" },
      { value: "PROVISIONS", label: "Provisions" },
      { value: "SALARIES_PAYABLE", label: "Salaries & Wages Payable" },
      { value: "SHORT_TERM_BORROWINGS", label: "Short-Term Borrowings" },
      { value: "CURRENT_LIABILITY", label: "Other Current Liabilities" },
    ],
  },
  {
    id: "LOANS_LIABILITY",
    label: "Loans (Liability)",
    type: "LIABILITY",
    defaultSubgroup: "SECURED_LOAN",
    subgroups: [
      { value: "BANK_OD", label: "Bank OD / Cash Credit" },
      { value: "SECURED_LOAN", label: "Secured Loans" },
      { value: "UNSECURED_LOAN", label: "Unsecured Loans" },
    ],
  },
  {
    id: "CAPITAL_EQUITY",
    label: "Capital & Equity",
    type: "EQUITY",
    defaultSubgroup: "EQUITY",
    subgroups: [
      { value: "SHARE_CAPITAL", label: "Share Capital" },
      { value: "CAPITAL_ACCOUNT", label: "Capital Account" },
      { value: "RESERVES_SURPLUS", label: "Reserves & Surplus" },
      { value: "RETAINED_EARNINGS", label: "Retained Earnings" },
      { value: "DRAWINGS", label: "Drawings" },
      { value: "OPENING_BALANCE_EQUITY", label: "Opening Balance Equity" },
      { value: "EQUITY", label: "General Equity" },
    ],
  },
  {
    id: "DIRECT_INCOME",
    label: "Direct Income",
    type: "INCOME",
    defaultSubgroup: "SALES_ACCOUNTS",
    subgroups: [
      { value: "SALES_ACCOUNTS", label: "Sales Accounts" },
      { value: "SERVICE_REVENUE", label: "Service Revenue" },
      { value: "SUBSCRIPTION_REVENUE", label: "Subscription Revenue" },
      { value: "OPERATING_REVENUE", label: "Other Direct Income" },
    ],
  },
  {
    id: "INDIRECT_INCOME",
    label: "Indirect Income",
    type: "INCOME",
    defaultSubgroup: "OTHER_INCOME",
    subgroups: [
      { value: "INTEREST_INCOME", label: "Interest Income" },
      { value: "COMMISSION_RECEIVED", label: "Commission Received" },
      { value: "DISCOUNT_RECEIVED", label: "Discount Received" },
      { value: "OTHER_INCOME", label: "Misc. Other Income" },
    ],
  },
  {
    id: "DIRECT_EXPENSES",
    label: "Direct Expenses",
    type: "EXPENSE",
    defaultSubgroup: "DIRECT_EXPENSE",
    subgroups: [
      { value: "PURCHASE_ACCOUNTS", label: "Purchase Accounts" },
      { value: "COGS", label: "Cost of Goods Sold (COGS)" },
      { value: "FREIGHT_INWARD", label: "Freight & Carriage Inward" },
      { value: "SUBCONTRACTOR_EXPENSE", label: "Subcontractor & Direct Labour" },
      { value: "DIRECT_EXPENSE", label: "Other Direct Expenses" },
    ],
  },
  {
    id: "INDIRECT_EXPENSES",
    label: "Indirect Expenses",
    type: "EXPENSE",
    defaultSubgroup: "OPERATING_EXPENSE",
    subgroups: [
      { value: "SALARIES_PAYROLL", label: "Salaries & Payroll" },
      { value: "RENT_FACILITIES", label: "Rent & Facilities" },
      { value: "UTILITIES_INTERNET", label: "Utilities & Internet" },
      { value: "SOFTWARE_CLOUD", label: "Software & Cloud Infrastructure" },
      { value: "MARKETING_ADVERTISING", label: "Marketing & Advertising" },
      { value: "TRAVEL_CONVEYANCE", label: "Travel & Conveyance" },
      { value: "LEGAL_PROFESSIONAL", label: "Legal & Professional Fees" },
      { value: "BANK_CHARGES", label: "Bank Charges & Gateway Fees" },
      { value: "DEPRECIATION", label: "Depreciation & Amortization" },
      { value: "OPERATING_EXPENSE", label: "Office & Misc. Expenses" },
    ],
  },
];

const FIXED_ASSET_SUBGROUPS = new Set(
  ACCOUNT_GROUPS.find((g) => g.id === "FIXED_ASSETS")!.subgroups.map((s) => s.value)
);

const DIRECT_EXPENSE_SUBGROUPS = new Set(
  ACCOUNT_GROUPS.find((g) => g.id === "DIRECT_EXPENSES")!.subgroups.map((s) => s.value)
);

const INVESTMENT_SUBGROUPS = new Set(
  ACCOUNT_GROUPS.find((g) => g.id === "INVESTMENTS")!.subgroups.map((s) => s.value)
);

export function getGroupById(groupId: string): AccountGroupDefinition | undefined {
  return ACCOUNT_GROUPS.find((g) => g.id === groupId);
}

export function getGroupBySubgroup(
  subcategory?: string | null,
  type?: string | null
): AccountGroupDefinition | undefined {
  if (subcategory) {
    // Legacy Input GST receivables are stored as type=ASSET, subcategory=TAX_PAYABLE
    if (subcategory === "TAX_PAYABLE" && type === "ASSET") {
      return getGroupById("CURRENT_ASSETS");
    }
    const exactMatch = ACCOUNT_GROUPS.find(
      (g) =>
        (!type || g.type === type) &&
        g.subgroups.some((s) => s.value === subcategory)
    );
    if (exactMatch) return exactMatch;

    const anyMatch = ACCOUNT_GROUPS.find((g) =>
      g.subgroups.some((s) => s.value === subcategory)
    );
    if (anyMatch) return anyMatch;
  }

  if (type) {
    return ACCOUNT_GROUPS.find((g) => g.type === type);
  }
  return undefined;
}

export function getSubgroupLabel(subcategory?: string | null, type?: string | null): string {
  if (!subcategory) return "—";
  if (subcategory === "TAX_PAYABLE" && type === "ASSET") {
    return "Input Tax / GST Receivable";
  }
  for (const group of ACCOUNT_GROUPS) {
    const match = group.subgroups.find((s) => s.value === subcategory);
    if (match) return match.label;
  }
  return subcategory.replace(/_/g, " ");
}

export function getGroupLabel(type?: string | null, subcategory?: string | null): string {
  const group = getGroupBySubgroup(subcategory, type);
  return group ? group.label : type || "—";
}

export function isFixedAssetSubgroup(subcategory?: string | null): boolean {
  if (!subcategory) return false;
  return FIXED_ASSET_SUBGROUPS.has(subcategory) || subcategory.startsWith("FIXED_ASSET");
}

export function isDirectExpenseSubgroup(subcategory?: string | null): boolean {
  if (!subcategory) return false;
  return DIRECT_EXPENSE_SUBGROUPS.has(subcategory);
}

export function isInvestmentSubgroup(subcategory?: string | null): boolean {
  if (!subcategory) return false;
  return INVESTMENT_SUBGROUPS.has(subcategory);
}
