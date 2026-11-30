import fs from "fs";
import path from "path";

export interface StoredBankAccount {
  id: string;
  organizationId: string;
  accountName: string;
  bankName: string;
  accountNumber: string;
  accountType: string;
  ifscOrSwift: string;
  branchName: string;
  currency: string;
  openingBalance: number;
  currentBalance: number;
  isDefault: boolean;
  transactions?: StoredBankTransaction[];
  createdAt: string;
  updatedAt: string;
}

export interface StoredBankTransaction {
  id: string;
  bankAccountId: string;
  date: string;
  description: string;
  reference?: string | null;
  amount: number;
  type: "DEPOSIT" | "WITHDRAWAL";
  status: "UNRECONCILED" | "RECONCILED" | "CLEARED";
  balanceAfter: number;
}

export interface StoredCustomer {
  id: string;
  organizationId: string;
  name: string;
  code: string;
  email: string;
  phone: string;
  gstin?: string;
  pan?: string;
  billingAddress?: any;
  currency: string;
  creditLimit: number;
  paymentTerms: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredVendor {
  id: string;
  organizationId: string;
  displayName: string;
  legalName: string;
  vendorCode: string;
  email: string;
  phone: string;
  gstin?: string;
  pan?: string;
  currency: string;
  paymentTerms: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredInvoice {
  id: string;
  organizationId: string;
  invoiceNumber: string;
  invoiceType: "SALES" | "VENDOR_PURCHASE";
  clientId?: string | null;
  client?: { id: string; name: string; email: string; code: string } | null;
  vendorId?: string | null;
  vendor?: { id: string; displayName: string; legalName: string; vendorCode: string } | null;
  invoiceDate: string;
  dueDate: string;
  currency: string;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  discountRate: number;
  discountAmount: number;
  total: number;
  paidAmount: number;
  balance: number;
  status: "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "SENT" | "PARTIALLY_PAID" | "PAID" | "OVERDUE" | "CANCELLED";
  notes?: string | null;
  terms?: string | null;
  items: StoredInvoiceItem[];
  payments: StoredPayment[];
  createdAt: string;
  updatedAt: string;
}

export interface StoredInvoiceItem {
  id: string;
  invoiceId: string;
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  taxAmount: number;
  total: number;
}

export interface StoredPayment {
  id: string;
  organizationId: string;
  invoiceId?: string | null;
  clientId?: string | null;
  vendorId?: string | null;
  client?: { id: string; name: string } | null;
  vendor?: { id: string; displayName: string } | null;
  invoice?: { id: string; invoiceNumber: string; total: number; balance: number } | null;
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  reference: string;
  bankAccountId?: string | null;
  notes?: string | null;
  status: "COMPLETED" | "FAILED" | "REVERSED";
  createdAt: string;
}

export interface StoredJournalEntry {
  id: string;
  organizationId: string;
  entryNumber: string;
  date: string;
  reference?: string | null;
  notes?: string | null;
  status: "POSTED" | "DRAFT";
  totalAmount: number;
  lines: StoredJournalLine[];
  createdAt: string;
}

export interface StoredJournalLine {
  id: string;
  journalEntryId: string;
  accountId: string;
  account?: { id: string; code: string; name: string; type: string };
  type: "DEBIT" | "CREDIT";
  amount: number;
  description?: string | null;
}

export interface StoredAccount {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  type: "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";
  subcategory: string;
  description?: string;
  balance: number;
  currency: string;
  isSystem: boolean;
  journalLines?: any[];
}

export interface StoredExpense {
  id: string;
  organizationId: string;
  expenseNumber: string;
  date: string;
  category: string;
  amount: number;
  currency: string;
  description: string;
  status: "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "REIMBURSED" | "REJECTED";
  paymentMethod: string;
  departmentId?: string;
  departmentName?: string;
  employee?: { firstName: string; lastName: string };
  createdAt: string;
}

const DATA_FILE = path.join(process.cwd(), "src", "data", "accounts-store.json");

// Default Chart of Accounts Template
const DEFAULT_COA_TEMPLATE = [
  { code: "1010", name: "Cash on Hand", type: "ASSET", subcategory: "CURRENT_ASSET", isSystem: true, balance: 45000 },
  { code: "1020", name: "Petty Cash", type: "ASSET", subcategory: "CURRENT_ASSET", isSystem: true, balance: 12500 },
  { code: "1030", name: "HDFC Bank Operating", type: "ASSET", subcategory: "BANK", isSystem: true, balance: 1450000 },
  { code: "1040", name: "ICICI Bank Reserve", type: "ASSET", subcategory: "BANK", isSystem: true, balance: 820000 },
  { code: "1100", name: "Accounts Receivable", type: "ASSET", subcategory: "CURRENT_ASSET", isSystem: true, balance: 340000 },
  { code: "1200", name: "Inventory Asset", type: "ASSET", subcategory: "CURRENT_ASSET", isSystem: true, balance: 185000 },
  { code: "1300", name: "Input CGST Receivable", type: "ASSET", subcategory: "TAX_PAYABLE", isSystem: true, balance: 42000 },
  { code: "1310", name: "Input SGST Receivable", type: "ASSET", subcategory: "TAX_PAYABLE", isSystem: true, balance: 42000 },
  { code: "1320", name: "Input IGST Receivable", type: "ASSET", subcategory: "TAX_PAYABLE", isSystem: true, balance: 28000 },
  { code: "1500", name: "Office Equipment & Computers", type: "ASSET", subcategory: "FIXED_ASSET", isSystem: true, balance: 520000 },
  { code: "2010", name: "Accounts Payable", type: "LIABILITY", subcategory: "CURRENT_LIABILITY", isSystem: true, balance: 215000 },
  { code: "2100", name: "Output CGST Payable", type: "LIABILITY", subcategory: "TAX_PAYABLE", isSystem: true, balance: 64000 },
  { code: "2110", name: "Output SGST Payable", type: "LIABILITY", subcategory: "TAX_PAYABLE", isSystem: true, balance: 64000 },
  { code: "2120", name: "Output IGST Payable", type: "LIABILITY", subcategory: "TAX_PAYABLE", isSystem: true, balance: 35000 },
  { code: "2150", name: "TDS Payable", type: "LIABILITY", subcategory: "CURRENT_LIABILITY", isSystem: true, balance: 18500 },
  { code: "2200", name: "Salaries & Wages Payable", type: "LIABILITY", subcategory: "CURRENT_LIABILITY", isSystem: true, balance: 0 },
  { code: "3010", name: "Shareholder Capital", type: "EQUITY", subcategory: "EQUITY", isSystem: true, balance: 2000000 },
  { code: "3020", name: "Retained Earnings", type: "EQUITY", subcategory: "EQUITY", isSystem: true, balance: 1125000 },
  { code: "4010", name: "Sales & Enterprise Services", type: "INCOME", subcategory: "OPERATING_REVENUE", isSystem: true, balance: 1850000 },
  { code: "4020", name: "Consulting & Implementation", type: "INCOME", subcategory: "OPERATING_REVENUE", isSystem: true, balance: 420000 },
  { code: "5010", name: "Cost of Goods Sold (COGS)", type: "EXPENSE", subcategory: "DIRECT_EXPENSE", isSystem: true, balance: 380000 },
  { code: "6010", name: "Salaries & Employee Payroll", type: "EXPENSE", subcategory: "OPERATING_EXPENSE", isSystem: true, balance: 650000 },
  { code: "6020", name: "Office Rent & Facilities", type: "EXPENSE", subcategory: "OPERATING_EXPENSE", isSystem: true, balance: 120000 },
  { code: "6030", name: "Cloud Infrastructure & Software", type: "EXPENSE", subcategory: "OPERATING_EXPENSE", isSystem: true, balance: 85000 },
  { code: "6040", name: "Marketing & Growth Campaigns", type: "EXPENSE", subcategory: "OPERATING_EXPENSE", isSystem: true, balance: 95000 },
];

function initializeDefaultData() {
  const orgs = ["org_nfvs_studio", "org_naree_foundation"];
  const accounts: StoredAccount[] = [];
  const bankAccounts: StoredBankAccount[] = [];
  const customers: StoredCustomer[] = [];
  const vendors: StoredVendor[] = [];
  const invoices: StoredInvoice[] = [];
  const journals: StoredJournalEntry[] = [];
  const expenses: StoredExpense[] = [];
  const payments: StoredPayment[] = [];

  for (const orgId of orgs) {
    const isNaree = orgId.includes("naree");
    const prefix = isNaree ? "NF" : "NFVS";

    // Chart of Accounts
    for (const tpl of DEFAULT_COA_TEMPLATE) {
      accounts.push({
        id: `acc_${orgId}_${tpl.code}`,
        organizationId: orgId,
        code: tpl.code,
        name: tpl.name,
        type: tpl.type as any,
        subcategory: tpl.subcategory,
        balance: tpl.balance,
        currency: "INR",
        isSystem: true,
        journalLines: [],
      });
    }

    // Bank Accounts
    const hdfcId = `bank_${orgId}_hdfc`;
    const iciciId = `bank_${orgId}_icici`;
    const cashId = `bank_${orgId}_cash`;

    bankAccounts.push(
      {
        id: hdfcId,
        organizationId: orgId,
        accountName: "HDFC Primary Current A/C",
        bankName: "HDFC Bank",
        accountNumber: isNaree ? "50200084920192" : "50200091823901",
        accountType: "CURRENT",
        ifscOrSwift: "HDFC0000182",
        branchName: "Koregaon Park, Pune",
        currency: "INR",
        openingBalance: 1200000,
        currentBalance: 1450000,
        isDefault: true,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
        transactions: [
          {
            id: `txn_${orgId}_1`,
            bankAccountId: hdfcId,
            date: "2026-11-20",
            description: "Client Receipt - TechCorp India",
            reference: "NEFT-78921",
            amount: 150000,
            type: "DEPOSIT",
            status: "RECONCILED",
            balanceAfter: 1450000,
          },
          {
            id: `txn_${orgId}_2`,
            bankAccountId: hdfcId,
            date: "2026-11-15",
            description: "Vendor Payment - AWS Cloud Hosting",
            reference: "RTGS-44120",
            amount: 45000,
            type: "WITHDRAWAL",
            status: "RECONCILED",
            balanceAfter: 1300000,
          },
        ],
      },
      {
        id: iciciId,
        organizationId: orgId,
        accountName: "ICICI Reserve Operating A/C",
        bankName: "ICICI Bank",
        accountNumber: isNaree ? "004505018291" : "004505098231",
        accountType: "CURRENT",
        ifscOrSwift: "ICIC0000045",
        branchName: "Shivaji Nagar, Pune",
        currency: "INR",
        openingBalance: 750000,
        currentBalance: 820000,
        isDefault: false,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
        transactions: [],
      },
      {
        id: cashId,
        organizationId: orgId,
        accountName: "Cash on Hand Petty Register",
        bankName: "Treasury Register",
        accountNumber: "CASH-REGISTER-01",
        accountType: "CASH",
        ifscOrSwift: "N/A",
        branchName: "Head Office",
        currency: "INR",
        openingBalance: 50000,
        currentBalance: 45000,
        isDefault: false,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
        transactions: [],
      }
    );

    // Customers
    const cust1Id = `cust_${orgId}_1`;
    const cust2Id = `cust_${orgId}_2`;
    const cust3Id = `cust_${orgId}_3`;

    customers.push(
      {
        id: cust1Id,
        organizationId: orgId,
        name: "TechCorp Global Solutions Ltd",
        code: `${prefix}-CUST-001`,
        email: "accounts@techcorp.com",
        phone: "+91 20 4892 1000",
        gstin: "27AABCT8921E1Z5",
        currency: "INR",
        creditLimit: 1000000,
        paymentTerms: "NET_30",
        status: "ACTIVE",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
      },
      {
        id: cust2Id,
        organizationId: orgId,
        name: "Horizon Enterprises & Logistics",
        code: `${prefix}-CUST-002`,
        email: "billing@horizonlogistics.in",
        phone: "+91 22 2681 4455",
        gstin: "27AAACH4491Q1Z8",
        currency: "INR",
        creditLimit: 500000,
        paymentTerms: "NET_15",
        status: "ACTIVE",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
      },
      {
        id: cust3Id,
        organizationId: orgId,
        name: "Zenith Retail Operations India",
        code: `${prefix}-CUST-003`,
        email: "finance@zenithretail.co.in",
        phone: "+91 80 4120 7799",
        gstin: "29AABCZ9912K1Z3",
        currency: "INR",
        creditLimit: 750000,
        paymentTerms: "NET_30",
        status: "ACTIVE",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
      }
    );

    // Vendors
    const vend1Id = `vend_${orgId}_1`;
    const vend2Id = `vend_${orgId}_2`;
    const vend3Id = `vend_${orgId}_3`;

    vendors.push(
      {
        id: vend1Id,
        organizationId: orgId,
        displayName: "Amazon Web Services India",
        legalName: "Amazon Internet Services Private Limited",
        vendorCode: `${prefix}-VEND-001`,
        email: "invoicing@amazon.com",
        phone: "+91 80 4000 8000",
        gstin: "27AABCA3456P1Z7",
        currency: "INR",
        paymentTerms: "NET_30",
        status: "ACTIVE",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
      },
      {
        id: vend2Id,
        organizationId: orgId,
        displayName: "WeWork Coworking & Spaces",
        legalName: "WeWork India Management Private Limited",
        vendorCode: `${prefix}-VEND-002`,
        email: "billing@wework.co.in",
        phone: "+91 22 6820 4000",
        gstin: "27AAACW8891J1ZT",
        currency: "INR",
        paymentTerms: "DUE_ON_RECEIPT",
        status: "ACTIVE",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
      },
      {
        id: vend3Id,
        organizationId: orgId,
        displayName: "Dell Technologies & Hardware",
        legalName: "Dell India Private Limited",
        vendorCode: `${prefix}-VEND-003`,
        email: "corporate.sales@dell.com",
        phone: "+91 80 2500 1000",
        gstin: "29AABCD1234F1ZX",
        currency: "INR",
        paymentTerms: "NET_45",
        status: "ACTIVE",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
      }
    );

    // Invoices (Sales)
    const inv1Id = `inv_${orgId}_1`;
    const inv2Id = `inv_${orgId}_2`;

    invoices.push(
      {
        id: inv1Id,
        organizationId: orgId,
        invoiceNumber: `${prefix}-INV-2026-001`,
        invoiceType: "SALES",
        clientId: cust1Id,
        client: { id: cust1Id, name: "TechCorp Global Solutions Ltd", email: "accounts@techcorp.com", code: `${prefix}-CUST-001` },
        invoiceDate: "2026-11-01",
        dueDate: "2026-12-01",
        currency: "INR",
        subtotal: 100000,
        taxRate: 18,
        taxAmount: 18000,
        discountRate: 0,
        discountAmount: 0,
        total: 118000,
        paidAmount: 118000,
        balance: 0,
        status: "PAID",
        notes: "Enterprise cloud software development sprint #14",
        terms: "Net 30 days. All disputes subject to Pune jurisdiction.",
        items: [
          {
            id: `item_${orgId}_1`,
            invoiceId: inv1Id,
            description: "Custom ERP & CRM Integration Module",
            quantity: 1,
            unitPrice: 100000,
            taxRate: 18,
            taxAmount: 18000,
            total: 118000,
          },
        ],
        payments: [
          {
            id: `pay_${orgId}_1`,
            organizationId: orgId,
            invoiceId: inv1Id,
            clientId: cust1Id,
            amount: 118000,
            paymentDate: "2026-11-20",
            paymentMethod: "BANK_TRANSFER",
            reference: "NEFT-78921",
            bankAccountId: hdfcId,
            status: "COMPLETED",
            createdAt: "2026-11-20T10:00:00.000Z",
          },
        ],
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
      },
      {
        id: inv2Id,
        organizationId: orgId,
        invoiceNumber: `${prefix}-INV-2026-002`,
        invoiceType: "SALES",
        clientId: cust2Id,
        client: { id: cust2Id, name: "Horizon Enterprises & Logistics", email: "billing@horizonlogistics.in", code: `${prefix}-CUST-002` },
        invoiceDate: "2026-11-10",
        dueDate: "2026-11-25",
        currency: "INR",
        subtotal: 150000,
        taxRate: 18,
        taxAmount: 27000,
        discountRate: 0,
        discountAmount: 0,
        total: 177000,
        paidAmount: 0,
        balance: 177000,
        status: "OVERDUE",
        notes: "Enterprise Resource Automation License",
        terms: "Net 15 days.",
        items: [
          {
            id: `item_${orgId}_2`,
            invoiceId: inv2Id,
            description: "Enterprise Resource Automation License",
            quantity: 1,
            unitPrice: 150000,
            taxRate: 18,
            taxAmount: 27000,
            total: 177000,
          },
        ],
        payments: [],
        createdAt: "2026-11-10T00:00:00.000Z",
        updatedAt: new Date().toISOString(),
      }
    );

    // Bills (Purchases / AP)
    const bill1Id = `bill_${orgId}_1`;
    invoices.push({
      id: bill1Id,
      organizationId: orgId,
      invoiceNumber: `${prefix}-BILL-2026-001`,
      invoiceType: "VENDOR_PURCHASE",
      vendorId: vend1Id,
      vendor: { id: vend1Id, displayName: "Amazon Web Services India", legalName: "Amazon Internet Services Private Limited", vendorCode: `${prefix}-VEND-001` },
      invoiceDate: "2026-11-05",
      dueDate: "2026-12-05",
      currency: "INR",
      subtotal: 40000,
      taxRate: 18,
      taxAmount: 7200,
      discountRate: 0,
      discountAmount: 0,
      total: 47200,
      paidAmount: 47200,
      balance: 0,
      status: "PAID",
      notes: "Monthly production cloud cluster hosting",
      items: [
        {
          id: `item_${orgId}_b1`,
          invoiceId: bill1Id,
          description: "AWS EC2, RDS, and S3 Production Infrastructure",
          quantity: 1,
          unitPrice: 40000,
          taxRate: 18,
          taxAmount: 7200,
          total: 47200,
        },
      ],
      payments: [],
      createdAt: "2026-11-05T00:00:00.000Z",
      updatedAt: new Date().toISOString(),
    });

    // Journal Entries (Double-Entry Balanced Vouchers)
    const jrn1Id = `jrn_${orgId}_1`;
    journals.push({
      id: jrn1Id,
      organizationId: orgId,
      entryNumber: `${prefix}-JRN-2026-001`,
      date: "2026-11-01",
      reference: "MTH-OPEN-ACC",
      notes: "Opening Monthly Depreciation & General Ledger Allocation",
      status: "POSTED",
      totalAmount: 25000,
      lines: [
        {
          id: `line_${orgId}_1`,
          journalEntryId: jrn1Id,
          accountId: `acc_${orgId}_6020`,
          account: { id: `acc_${orgId}_6020`, code: "6020", name: "Office Rent & Facilities", type: "EXPENSE" },
          type: "DEBIT",
          amount: 25000,
          description: "Rent Allocation Pune Facility",
        },
        {
          id: `line_${orgId}_2`,
          journalEntryId: jrn1Id,
          accountId: `acc_${orgId}_1030`,
          account: { id: `acc_${orgId}_1030`, code: "1030", name: "HDFC Bank Operating", type: "ASSET" },
          type: "CREDIT",
          amount: 25000,
          description: "Bank Wire Transfer Disbursement",
        },
      ],
      createdAt: "2026-11-01T00:00:00.000Z",
    });

    // Expenses
    expenses.push(
      {
        id: `exp_${orgId}_1`,
        organizationId: orgId,
        expenseNumber: `${prefix}-EXP-2026-001`,
        date: "2026-11-18",
        category: "TRAVEL",
        amount: 8500,
        currency: "INR",
        description: "Client on-site deployment travel & taxi reimbursement",
        status: "APPROVED",
        paymentMethod: "CORPORATE_CARD",
        departmentName: "Operations & Delivery",
        employee: { firstName: "Accountant", lastName: "Officer" },
        createdAt: "2026-11-18T10:00:00.000Z",
      },
      {
        id: `exp_${orgId}_2`,
        organizationId: orgId,
        expenseNumber: `${prefix}-EXP-2026-002`,
        date: "2026-11-22",
        category: "SOFTWARE_SUBSCRIPTION",
        amount: 14200,
        currency: "INR",
        description: "GitHub Enterprise & Figma Team Design Licenses",
        status: "REIMBURSED",
        paymentMethod: "BANK_TRANSFER",
        departmentName: "Engineering",
        employee: { firstName: "DevOps", lastName: "Lead" },
        createdAt: "2026-11-22T10:00:00.000Z",
      }
    );
  }

  return {
    accounts,
    bankAccounts,
    customers,
    vendors,
    invoices,
    journals,
    expenses,
    payments,
  };
}

class AccountsStoreClass {
  private data: ReturnType<typeof initializeDefaultData>;

  constructor() {
    this.data = this.loadData();
  }

  private loadData() {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, "utf8");
        return JSON.parse(raw);
      }
    } catch (e) {
      console.warn("[AccountsStore] Error reading store file, initializing defaults:", e);
    }
    const initial = initializeDefaultData();
    this.saveData(initial);
    return initial;
  }

  private saveData(data: any) {
    try {
      const dir = path.dirname(DATA_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), "utf8");
    } catch (e) {
      console.warn("[AccountsStore] Could not persist to disk:", e);
    }
  }

  // BANKING
  getBankAccounts(orgId: string): StoredBankAccount[] {
    return this.data.bankAccounts.filter((b) => b.organizationId === orgId);
  }

  addBankAccount(bank: StoredBankAccount) {
    this.data.bankAccounts.push(bank);
    this.saveData(this.data);
    return bank;
  }

  // CUSTOMERS
  getCustomers(orgId: string): StoredCustomer[] {
    return this.data.customers.filter((c) => c.organizationId === orgId);
  }

  addCustomer(customer: StoredCustomer) {
    this.data.customers.push(customer);
    this.saveData(this.data);
    return customer;
  }

  // VENDORS
  getVendors(orgId: string): StoredVendor[] {
    return this.data.vendors.filter((v) => v.organizationId === orgId);
  }

  addVendor(vendor: StoredVendor) {
    this.data.vendors.push(vendor);
    this.saveData(this.data);
    return vendor;
  }

  // INVOICES & BILLS
  getInvoices(orgId: string, status?: string, clientId?: string): StoredInvoice[] {
    return this.data.invoices.filter((i) => {
      if (i.organizationId !== orgId) return false;
      if (i.invoiceType === "VENDOR_PURCHASE") return false;
      if (status && status !== "ALL" && i.status !== status) return false;
      if (clientId && i.clientId !== clientId) return false;
      return true;
    });
  }

  getBills(orgId: string, status?: string, vendorId?: string): StoredInvoice[] {
    return this.data.invoices.filter((i) => {
      if (i.organizationId !== orgId) return false;
      if (i.invoiceType !== "VENDOR_PURCHASE") return false;
      if (status && status !== "ALL" && i.status !== status) return false;
      if (vendorId && i.vendorId !== vendorId) return false;
      return true;
    });
  }

  addInvoice(invoice: StoredInvoice) {
    this.data.invoices.unshift(invoice);
    this.saveData(this.data);
    return invoice;
  }

  // CHART OF ACCOUNTS
  getAccounts(orgId: string): StoredAccount[] {
    return this.data.accounts.filter((a) => a.organizationId === orgId);
  }

  addAccount(account: StoredAccount) {
    this.data.accounts.push(account);
    this.saveData(this.data);
    return account;
  }

  // JOURNALS
  getJournals(orgId: string, accountId?: string): StoredJournalEntry[] {
    return this.data.journals.filter((j) => {
      if (j.organizationId !== orgId) return false;
      if (accountId) {
        return j.lines.some((l) => l.accountId === accountId);
      }
      return true;
    });
  }

  addJournal(journal: StoredJournalEntry) {
    this.data.journals.unshift(journal);
    this.saveData(this.data);
    return journal;
  }

  // PAYMENTS
  getPayments(orgId: string, type?: "RECEIVED" | "MADE"): StoredPayment[] {
    return this.data.payments.filter((p) => {
      if (p.organizationId !== orgId) return false;
      if (type === "RECEIVED" && !p.clientId) return false;
      if (type === "MADE" && !p.vendorId) return false;
      return true;
    });
  }

  addPayment(payment: StoredPayment) {
    this.data.payments.unshift(payment);
    // If invoice linked, update invoice paidAmount & balance
    if (payment.invoiceId) {
      const inv = this.data.invoices.find((i) => i.id === payment.invoiceId);
      if (inv) {
        inv.paidAmount += payment.amount;
        inv.balance = Math.max(0, inv.total - inv.paidAmount);
        if (inv.balance === 0) inv.status = "PAID";
        else inv.status = "PARTIALLY_PAID";
      }
    }
    this.saveData(this.data);
    return payment;
  }

  // EXPENSES
  getExpenses(orgId: string, category?: string, status?: string): StoredExpense[] {
    return this.data.expenses.filter((e) => {
      if (e.organizationId !== orgId) return false;
      if (category && e.category !== category) return false;
      if (status && e.status !== status) return false;
      return true;
    });
  }

  addExpense(expense: StoredExpense) {
    this.data.expenses.unshift(expense);
    this.saveData(this.data);
    return expense;
  }

  // TAX & GST SUMMARY
  getTaxSummary(orgId: string) {
    const isNaree = orgId.includes("naree");
    return {
      gstin: isNaree ? "27AAATN8912P1Z4" : "27AABCN8291F1Z8",
      taxPeriod: "November 2026",
      outputCgst: 64000,
      outputSgst: 64000,
      outputIgst: 35000,
      totalOutputTax: 163000,
      inputCgst: 42000,
      inputSgst: 42000,
      inputIgst: 28000,
      totalInputTaxCredit: 112000,
      netGstPayable: 51000,
      rates: [
        { id: "tax_1", name: "GST 18% (Standard Enterprise Rate)", rate: 18, type: "GST", isActive: true },
        { id: "tax_2", name: "GST 12% (Goods & Supplies)", rate: 12, type: "GST", isActive: true },
        { id: "tax_3", name: "GST 5% (Essential Logistics)", rate: 5, type: "GST", isActive: true },
        { id: "tax_4", name: "GST 0% (Exempt Healthcare & Social Impact)", rate: 0, type: "EXEMPT", isActive: true },
      ],
    };
  }

  // GLOBAL SEARCH
  search(orgId: string, query: string) {
    const q = query.toLowerCase();
    const results: any[] = [];

    // Search invoices
    this.getInvoices(orgId).forEach((i) => {
      if (i.invoiceNumber.toLowerCase().includes(q) || (i.client && i.client.name.toLowerCase().includes(q))) {
        results.push({ type: "INVOICE", title: i.invoiceNumber, subtitle: i.client?.name || "Customer", amount: i.total, href: `/app/accounts/sales/invoices` });
      }
    });

    // Search bills
    this.getBills(orgId).forEach((b) => {
      if (b.invoiceNumber.toLowerCase().includes(q) || (b.vendor && b.vendor.displayName.toLowerCase().includes(q))) {
        results.push({ type: "BILL", title: b.invoiceNumber, subtitle: b.vendor?.displayName || "Vendor", amount: b.total, href: `/app/accounts/purchases/bills` });
      }
    });

    // Search customers
    this.getCustomers(orgId).forEach((c) => {
      if (c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)) {
        results.push({ type: "CUSTOMER", title: c.name, subtitle: c.code, href: `/app/accounts/sales/customers` });
      }
    });

    // Search vendors
    this.getVendors(orgId).forEach((v) => {
      if (v.displayName.toLowerCase().includes(q) || v.vendorCode.toLowerCase().includes(q)) {
        results.push({ type: "VENDOR", title: v.displayName, subtitle: v.vendorCode, href: `/app/accounts/purchases/vendors` });
      }
    });

    return results;
  }
}

export const AccountsStore = new AccountsStoreClass();
