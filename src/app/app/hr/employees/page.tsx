"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Search } from "@/components/ui/search";
import { Pagination } from "@/components/ui/pagination";
import { Drawer } from "@/components/ui/drawer";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Dialog } from "@/components/ui/dialog";
import {
  Users,
  UserPlus,
  Network,
  Filter,
  Building,
  Briefcase,
  ExternalLink,
  Lock,
  Crown,
  CheckCircle2,
  Landmark,
  Trash2,
  Mail,
  Share2,
  Copy,
  Check,
  Send,
  Inbox,
  ShieldCheck,
  Sparkles,
  Clock,
  AlertCircle,
  FileText,
  Eye,
  EyeOff,
  ArrowRight,
  LogIn,
  HardDrive,
  CreditCard,
} from "lucide-react";
import { formatDate } from "@/lib/utils";
import { HrNav } from "@/modules/hr/components/hr-nav";
import {
  EmployeeIdCardTemplatePreview,
  renderEmployeeIdCardPngBase64,
} from "@/modules/id-cards/id-card-template-preview";
import { DEFAULT_CORPORATE_OFFICE_ADDRESS } from "@/lib/id-card-template";

// Roles classified as Leadership/Executive
const LEADERSHIP_ROLE_CODES = new Set([
  "SUPER_ADMIN", "ADMIN", "CHAIRPERSON", "CEO", "COO", "CFO", "CTO", "CMO", "HR",
]);

const LEADERSHIP_ROLE_COLORS: Record<string, string> = {
  CEO: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  COO: "bg-orange-500/10 text-orange-400 border-orange-500/20",
  CFO: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  CTO: "bg-blue-500/10 text-blue-400 border-blue-500/20",
  CMO: "bg-pink-500/10 text-pink-400 border-pink-500/20",
  HR: "bg-violet-500/10 text-violet-400 border-violet-500/20",
  CHAIRPERSON: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  ADMIN: "bg-slate-500/10 text-slate-300 border-slate-500/20",
  SUPER_ADMIN: "bg-red-500/10 text-red-400 border-red-500/20",
};

const DESIGNATION_OPTIONS = [
  { label: "Select Designation...", value: "" },
  { label: "Accountant (Finance & Accounts)", value: "Accountant" },
  { label: "Senior Accountant", value: "Senior Accountant" },
  { label: "Accounts Executive", value: "Accounts Executive" },
  { label: "Finance Manager", value: "Finance Manager" },
  { label: "Financial Analyst", value: "Financial Analyst" },
  { label: "Chief Financial Officer (CFO)", value: "Chief Financial Officer (CFO)" },
  { label: "Software Engineer", value: "Software Engineer" },
  { label: "Senior Software Engineer", value: "Senior Software Engineer" },
  { label: "Lead Architect / Tech Lead", value: "Lead Architect" },
  { label: "Chief Technology Officer (CTO)", value: "Chief Technology Officer (CTO)" },
  { label: "Product Manager", value: "Product Manager" },
  { label: "HR Specialist / Executive", value: "HR Specialist" },
  { label: "HR Manager", value: "HR Manager" },
  { label: "Chief Human Resources Officer (CHRO)", value: "Chief Human Resources Officer (CHRO)" },
  { label: "Operations Specialist", value: "Operations Specialist" },
  { label: "Operations Manager", value: "Operations Manager" },
  { label: "Chief Operating Officer (COO)", value: "Chief Operating Officer (COO)" },
  { label: "Marketing Specialist", value: "Marketing Specialist" },
  { label: "Sales Executive", value: "Sales Executive" },
  { label: "Chief Marketing Officer (CMO)", value: "Chief Marketing Officer (CMO)" },
  { label: "Chief Executive Officer (CEO)", value: "Chief Executive Officer (CEO)" },
  { label: "Other / Custom Designation...", value: "CUSTOM" },
];

function getRoleColor(code: string) {
  return LEADERSHIP_ROLE_COLORS[code] ?? "bg-slate-500/10 text-slate-400 border-slate-500/20";
}

interface EmployeeItem {
  id: string;
  organizationId?: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string | null;
  designation: string;
  employmentType: string;
  employmentStatus: string;
  workMode: string;
  location: string;
  hireDate: string;
  department?: { id: string; name: string; code: string } | null;
  manager?: { id: string; firstName: string; lastName: string; designation: string } | null;
  user?: { id: string; role: { code: string; name: string } } | null;
  organization?: { id: string; name: string; code: string } | null;
  onboardingStatus?: string;
  profileCompletion?: number;
}

import { useAuth } from "@/components/providers/auth-provider";

export default function EmployeeDirectoryPage() {
  const [employees, setEmployees] = useState<EmployeeItem[]>([]);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { user: currentUser } = useAuth();

  // Filter & Search states
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedDept, setSelectedDept] = useState("ALL");
  const [selectedStatus, setSelectedStatus] = useState("ALL");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalRecords, setTotalRecords] = useState(0);

  // New Employee Drawer state
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const formAlertRef = useRef<HTMLDivElement | null>(null);
  const [isCustomDesignation, setIsCustomDesignation] = useState(false);

  // Delete Employee state
  const [deleteTarget, setDeleteTarget] = useState<EmployeeItem | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const userRoleCode = (currentUser?.roleCode || "").toUpperCase();
  const userRoleLevel = currentUser?.roleLevel ?? 10;
  const isSuperAdmin = userRoleCode === "SUPER_ADMIN";
  const isExecutive = LEADERSHIP_ROLE_CODES.has(userRoleCode) || userRoleLevel >= 40;

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleteLoading(true);
      setDeleteError(null);
      const res = await fetch(`/api/employees/${deleteTarget.id}`, {
        method: "DELETE",
        headers: currentUser?.activeCompany?.id ? { "x-company-id": currentUser.activeCompany.id } : {},
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to delete employee");
      }
      setDeleteTarget(null);
      fetchEmployees();
    } catch (err: any) {
      setDeleteError(err.message || "Failed to delete employee");
    } finally {
      setDeleteLoading(false);
    }
  };

  const defaultValidUptoDate = (() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 2);
    return d.toISOString().split("T")[0];
  })();

  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    dateOfBirth: "",
    aadhaarNumber: "",
    hireDate: new Date().toISOString().split("T")[0],
    designation: "",
    departmentId: "",
    managerId: "",
    employmentType: "FULL_TIME",
    workMode: "ON_SITE",
    location: "Headquarters (Mumbai)",
    emergencyContact: "",
    createSystemAccount: true,
    loginPassword: "",
    roleCode: "EMPLOYEE",
    immediateActive: false,
    salutation: "Mr.",
    bloodGroup: "",
    validUpto: defaultValidUptoDate,
    corporateOfficeAddress: DEFAULT_CORPORATE_OFFICE_ADDRESS,
    idCardRefNo: "",
    idCardDepartment: "",
    autoGenerateIdCard: true,
  });

  // Pre-onboarding Candidate Submissions & Approvals state
  const [activeTab, setActiveTab] = useState<"directory" | "approvals" | "submissions">("directory");
  const [submissions, setSubmissions] = useState<any[]>([]);
  const [submissionsLoading, setSubmissionsLoading] = useState(false);
  const [selectedSubmission, setSelectedSubmission] = useState<any | null>(null);

  // Newly created employee credentials modal state ("Move to CRM")
  const [createdCredentials, setCreatedCredentials] = useState<{
    id: string;
    employeeNumber: string;
    firstName: string;
    lastName: string;
    email: string;
    designation: string;
    assignedPassword: string | null;
    emailDispatched?: boolean;
    emailSimulated?: boolean;
    generatedIdCard?: {
      id: string;
      shareToken: string;
      title: string;
      fileName: string;
      fileKind: string;
    } | null;
  } | null>(null);
  const [showCreatedPassword, setShowCreatedPassword] = useState(true);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [movingToCrm, setMovingToCrm] = useState(false);

  // HR Pending Approval Review Modal state
  const [reviewTarget, setReviewTarget] = useState<any | null>(null);
  const [reviewDossier, setReviewDossier] = useState<any | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [approvalActionLoading, setApprovalActionLoading] = useState<string | null>(null);
  const [approvalNoteInput, setApprovalNoteInput] = useState(
    "All employee details reviewed and accepted by HR."
  );

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab");
      if (tabParam === "approvals" || tabParam === "submissions" || tabParam === "directory") {
        queueMicrotask(() => setActiveTab(tabParam));
      }
    }
  }, []);

  // Candidate Link Share Modal state
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteSuccess, setInviteSuccess] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const fetchSubmissions = useCallback(async () => {
    try {
      setSubmissionsLoading(true);
      const companyParam = currentUser?.activeCompany?.id
        ? `?organizationId=${currentUser.activeCompany.id}`
        : "";
      const res = await fetch(`/api/hr/pre-onboarding${companyParam}`, {
        headers: currentUser?.activeCompany?.id
          ? { "x-company-id": currentUser.activeCompany.id }
          : {},
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.data)) {
          setSubmissions(json.data);
        }
      }
    } catch (err) {
      console.error("Failed to load pre-onboarding submissions:", err);
    } finally {
      setSubmissionsLoading(false);
    }
  }, [currentUser?.activeCompany?.id]);

  useEffect(() => {
    fetchSubmissions();
  }, [fetchSubmissions]);

  const handleOnboardSubmission = (sub: any) => {
    setSelectedSubmission(sub);
    setFormData({
      firstName: sub.firstName || "",
      lastName: sub.lastName || "",
      email: sub.email || "",
      phone: sub.phone || "",
      dateOfBirth: sub.dateOfBirth ? new Date(sub.dateOfBirth).toISOString().split("T")[0] : "",
      aadhaarNumber: sub.aadhaarNumber || "",
      hireDate: new Date().toISOString().split("T")[0],
      designation: "",
      departmentId: "",
      managerId: "",
      employmentType: "FULL_TIME",
      workMode: "ON_SITE",
      location: sub.currentAddress || sub.city || "Headquarters (Mumbai)",
      emergencyContact: sub.emergencyContactName
        ? `${sub.emergencyContactName}${sub.emergencyContactPhone ? ` (${sub.emergencyContactPhone})` : ""}`
        : "",
      createSystemAccount: true,
      loginPassword: "",
      roleCode: "EMPLOYEE",
      immediateActive: false,
      salutation: sub.salutation || "Mr.",
      bloodGroup: sub.bloodGroup || "",
      validUpto: defaultValidUptoDate,
      corporateOfficeAddress: DEFAULT_CORPORATE_OFFICE_ADDRESS,
      idCardRefNo: "",
      idCardDepartment: "",
      autoGenerateIdCard: true,
    });
    setIsDrawerOpen(true);
  };

  const handleDismissSubmission = async (subId: string) => {
    if (!confirm("Are you sure you want to dismiss this candidate submission?")) return;
    try {
      await fetch(`/api/hr/pre-onboarding/${subId}`, {
        method: "DELETE",
      });
      fetchSubmissions();
    } catch (err) {
      console.error("Failed to dismiss submission:", err);
    }
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail) return;
    setInviteLoading(true);
    setInviteSuccess(null);
    setInviteError(null);

    try {
      const activeCode = (currentUser?.activeCompany?.code || "").toUpperCase() === "NAREE" ? "NF" : "NFVS";
      const baseOrigin = typeof window !== "undefined" ? window.location.origin : (process.env.NEXT_PUBLIC_APP_URL || "https://ncfvs.in").replace(/\/+$/, "");
      const formUrl = `${baseOrigin}/onboard?org=${activeCode}`;
      const res = await fetch("/api/hr/pre-onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateEmail: inviteEmail,
          candidateName: inviteName,
          companyName: currentUser?.activeCompany?.name,
          formUrl,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to send email invite");
      }
      setInviteSuccess(`Pre-onboarding form link successfully forwarded to ${inviteEmail}`);
      setInviteEmail("");
      setInviteName("");
    } catch (err: any) {
      setInviteError(err.message || "Failed to send invite");
    } finally {
      setInviteLoading(false);
    }
  };

  const fetchEmployees = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams({
        page: "1",
        limit: "500", // Load all employees for company so client splits leadership & staff
        search: debouncedSearch,
        departmentId: selectedDept,
        status: selectedStatus,
      });

      if (currentUser?.activeCompany?.id) {
        params.set("organizationId", currentUser.activeCompany.id);
      }

      const res = await fetch(`/api/employees?${params.toString()}`, {
        headers: currentUser?.activeCompany?.id
          ? { "x-company-id": currentUser.activeCompany.id }
          : {},
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to load directory");
      }

      setEmployees(json.data || []);
      setTotalPages(json.meta?.totalPages || 1);
      setTotalRecords(json.meta?.totalCount || 0);
    } catch (err: any) {
      setError(err.message || "Failed to load directory");
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, selectedDept, selectedStatus, currentUser?.activeCompany?.id]);

  // Isolate strictly by active company
  const currentOrgId = currentUser?.activeCompany?.id;
  const activeOrgCode = (currentUser?.activeCompany?.code || "").toUpperCase();
  const activeOrgName = (currentUser?.activeCompany?.name || "").toLowerCase();
  const isNareeCompany =
    currentOrgId === "org_naree_foundation" ||
    activeOrgCode === "NAREE" ||
    (activeOrgName.includes("foundation") && !activeOrgName.includes("venture"));

  const scopedEmployees = employees.filter((e) => {
    if (!currentOrgId && !activeOrgCode) return true;
    const empOrg = (e.organizationId || "").toLowerCase();
    const empNum = (e.employeeNumber || "").toUpperCase();
    if (isNareeCompany) {
      return (
        empOrg === "org_naree_foundation" ||
        empOrg === "naree" ||
        empNum.startsWith("NF-")
      );
    }
    // NFVS Studio / Corporate
    return (
      empOrg === "org_nfvs_studio" ||
      empOrg === "nfvs-studio" ||
      empOrg === "org_nfvs_corp" ||
      empNum.startsWith("NFVS-") ||
      (!empOrg.includes("naree") && !empNum.startsWith("NF-"))
    );
  });

  // Split into leadership, staff, and pending approvals
  const leadershipList = scopedEmployees.filter(
    (e) => LEADERSHIP_ROLE_CODES.has(e.user?.role?.code || "")
  );
  const staffList = scopedEmployees.filter(
    (e) => !LEADERSHIP_ROLE_CODES.has(e.user?.role?.code || "")
  );
  const pendingApprovalsList = (() => {
    const rank = (s?: string) =>
      s === "PENDING_APPROVAL" ? 0 : s === "PENDING_VERIFICATION" ? 1 : s === "REJECTED" ? 2 : 3;
    return scopedEmployees
      .filter((e) => (e.onboardingStatus && e.onboardingStatus !== "COMPLETED") || e.employmentStatus !== "ACTIVE")
      .sort((a, b) => rank(a.onboardingStatus) - rank(b.onboardingStatus));
  })();
  const staffTotalPages = Math.max(1, Math.ceil(staffList.length / 10));
  const safePage = Math.min(Math.max(1, page), staffTotalPages);
  const displayedStaff = staffList.slice((safePage - 1) * 10, safePage * 10);

  // Real-time structured Employee ID calculation:
  // [COMPANY]-[JOINING_YEAR]-[BIRTH_DAY]-[AADHAAR_LAST_4]
  const isVentureStudioPreview =
    activeOrgCode === "NFVS" ||
    activeOrgName.includes("venture studio") ||
    activeOrgName.includes("studio");
  const companyPrefixPreview = isVentureStudioPreview ? "NFVS" : "NF";

  const joiningYearPreview = formData.hireDate
    ? new Date(formData.hireDate).getFullYear() || new Date().getFullYear()
    : new Date().getFullYear();

  let birthDayPreview = "DD";
  if (formData.dateOfBirth) {
    const m =
      formData.dateOfBirth.match(/^\d{4}-\d{2}-(\d{1,2})/) ||
      formData.dateOfBirth.match(/^(\d{1,2})[-\/]/);
    if (m) {
      birthDayPreview = m[1];
    } else {
      const d = new Date(formData.dateOfBirth);
      if (!isNaN(d.getTime())) {
        birthDayPreview = String(d.getDate()).padStart(2, "0");
      }
    }
  }

  let aadhaarLast4Preview = "AUTO";
  if (formData.aadhaarNumber) {
    const digits = formData.aadhaarNumber.replace(/\D/g, "");
    if (digits.length >= 4) {
      aadhaarLast4Preview = digits.slice(-4);
    } else if (digits.length > 0) {
      aadhaarLast4Preview = digits.padStart(4, "0");
    }
  }

  const generatedIdPreview = `${companyPrefixPreview}-${joiningYearPreview}-${birthDayPreview}-${aadhaarLast4Preview}`;

  const selectedDeptName =
    departments.find((d) => d.id === formData.departmentId)?.name || "";
  const idCardPreviewData = useMemo(
    () => ({
      refNo: formData.idCardRefNo,
      salutation: formData.salutation,
      name: `${formData.firstName} ${formData.lastName}`.trim(),
      designation: formData.designation,
      dob: formData.dateOfBirth,
      bloodGroup: formData.bloodGroup,
      empId: generatedIdPreview,
      validUpto: formData.validUpto,
      corporateOfficeAddress:
        formData.corporateOfficeAddress || DEFAULT_CORPORATE_OFFICE_ADDRESS,
      contactNo: formData.phone,
      department:
        formData.idCardDepartment ||
        selectedDeptName ||
        (companyPrefixPreview === "NFVS"
          ? "NF Venture Studio"
          : currentUser?.activeCompany?.name || "Naree Foundation"),
      companyName: currentUser?.activeCompany?.name,
      companyCode: currentUser?.activeCompany?.code,
    }),
    [
      formData.idCardRefNo,
      formData.salutation,
      formData.firstName,
      formData.lastName,
      formData.designation,
      formData.dateOfBirth,
      formData.bloodGroup,
      generatedIdPreview,
      formData.validUpto,
      formData.corporateOfficeAddress,
      formData.phone,
      formData.idCardDepartment,
      selectedDeptName,
      companyPrefixPreview,
      currentUser?.activeCompany?.name,
      currentUser?.activeCompany?.code,
    ]
  );

  const liveDuplicateMatch = useMemo(() => {
    const emailInput = formData.email.trim().toLowerCase();
    const firstInput = formData.firstName.trim().toLowerCase();
    const lastInput = formData.lastName.trim().toLowerCase();
    const phoneDigits = formData.phone.replace(/\D/g, "");

    for (const emp of scopedEmployees) {
      if (emailInput && (emp.email || "").trim().toLowerCase() === emailInput) {
        return { emp, reason: `Corporate email '${formData.email.trim()}' is already in use` };
      }
      if (phoneDigits.length >= 7) {
        const empDigits = (emp.phone || "").replace(/\D/g, "");
        if (empDigits.length >= 7 && empDigits.slice(-10) === phoneDigits.slice(-10)) {
          return { emp, reason: `Phone number matches an existing employee` };
        }
      }
      if (
        firstInput &&
        lastInput &&
        (emp.firstName || "").trim().toLowerCase() === firstInput &&
        (emp.lastName || "").trim().toLowerCase() === lastInput
      ) {
        return { emp, reason: `Employee name '${formData.firstName.trim()} ${formData.lastName.trim()}' already exists` };
      }
    }
    return null;
  }, [scopedEmployees, formData.email, formData.firstName, formData.lastName, formData.phone]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    fetchEmployees();
  }, [fetchEmployees]);

  // Load department options scoped strictly to active company
  useEffect(() => {
    async function loadDepartments() {
      try {
        const companyParam = currentUser?.activeCompany?.id
          ? `?organizationId=${currentUser.activeCompany.id}`
          : "";
        const res = await fetch(`/api/hr/departments${companyParam}`, {
          headers: currentUser?.activeCompany?.id
            ? { "x-company-id": currentUser.activeCompany.id }
            : {},
        });
        if (res.ok) {
          const json = await res.json();
          if (json.success && Array.isArray(json.data)) {
            setDepartments(json.data.map((d: { id: string; name: string }) => ({ id: d.id, name: d.name })));
          }
        }
      } catch (err) {
        console.error("Failed to load departments:", err);
      }
    }
    loadDepartments();
  }, [currentUser?.activeCompany?.id]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    if (liveDuplicateMatch) {
      const msg = `Duplicate employee blocked: ${liveDuplicateMatch.reason} (${liveDuplicateMatch.emp.firstName} ${liveDuplicateMatch.emp.lastName} · ${liveDuplicateMatch.emp.employeeNumber}).`;
      setCreateError(msg);
      formAlertRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      if (typeof window !== "undefined") window.alert(msg);
      return;
    }

    setCreateLoading(true);

    try {
      let idCardPngBase64: string | null = null;
      if (formData.autoGenerateIdCard) {
        idCardPngBase64 = await renderEmployeeIdCardPngBase64(idCardPreviewData);
      }

      const res = await fetch("/api/employees", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(currentUser?.activeCompany?.id ? { "x-company-id": currentUser.activeCompany.id } : {}),
        },
        body: JSON.stringify({
          ...formData,
          idCardPngBase64,
          clientPreviewEmpId: generatedIdPreview,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to create employee");
      }

      const createdEmp = json.data;
      setIsDrawerOpen(false);
      setIsCustomDesignation(false);
      setFormData({
        firstName: "",
        lastName: "",
        email: "",
        phone: "",
        dateOfBirth: "",
        aadhaarNumber: "",
        hireDate: new Date().toISOString().split("T")[0],
        designation: "",
        departmentId: "",
        managerId: "",
        employmentType: "FULL_TIME",
        workMode: "ON_SITE",
        location: "Headquarters (Mumbai)",
        emergencyContact: "",
        createSystemAccount: true,
        loginPassword: "",
        roleCode: "EMPLOYEE",
        immediateActive: false,
        salutation: "Mr.",
        bloodGroup: "",
        validUpto: defaultValidUptoDate,
        corporateOfficeAddress: DEFAULT_CORPORATE_OFFICE_ADDRESS,
        idCardRefNo: "",
        idCardDepartment: "",
        autoGenerateIdCard: true,
      });

      if (selectedSubmission?.id) {
        await fetch(`/api/hr/pre-onboarding/${selectedSubmission.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: "ONBOARDED",
            createdEmployeeId: createdEmp.id,
          }),
        }).catch(() => {});
        setSelectedSubmission(null);
        fetchSubmissions();
      }

      if (createdEmp?.id) {
        setCreatedCredentials({
          id: createdEmp.id,
          employeeNumber: createdEmp.employeeNumber,
          firstName: createdEmp.firstName,
          lastName: createdEmp.lastName,
          email: createdEmp.email,
          designation: createdEmp.designation,
          assignedPassword: createdEmp.assignedPassword || null,
          emailDispatched: createdEmp.emailDispatched,
          emailSimulated: createdEmp.emailSimulated,
          generatedIdCard: createdEmp.generatedIdCard || null,
        });
        setShowCreatedPassword(true);
      }
      fetchEmployees();
    } catch (err: any) {
      const errMsg = err.message || "Error creating employee";
      setCreateError(errMsg);
      formAlertRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      if (typeof window !== "undefined") window.alert(errMsg);
    } finally {
      setCreateLoading(false);
    }
  };

  const handleCopyValue = (key: string, val: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(val);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 2000);
    }
  };

  const handleMoveToCrm = async () => {
    if (!createdCredentials) return;
    try {
      setMovingToCrm(true);
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      window.location.href = `/login?email=${encodeURIComponent(createdCredentials.email)}`;
    } catch {
      window.location.href = `/login?email=${encodeURIComponent(createdCredentials.email)}`;
    }
  };

  const handleOpenReviewModal = async (emp: any) => {
    setReviewTarget(emp);
    setReviewDossier(null);
    setApprovalNoteInput("All employee details reviewed and accepted by HR.");
    try {
      setReviewLoading(true);
      const res = await fetch(`/api/employees/${emp.id}/profile`, {
        headers: currentUser?.activeCompany?.id
          ? { "x-company-id": currentUser.activeCompany.id }
          : {},
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setReviewDossier(json.data);
      }
    } catch (err) {
      console.error("Failed to fetch employee profile details:", err);
    } finally {
      setReviewLoading(false);
    }
  };

  const handleApproveFromHrPanel = async (empId: string, action: "APPROVE" | "REJECT" = "APPROVE") => {
    try {
      setApprovalActionLoading(empId);
      const res = await fetch(`/api/employees/${empId}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(currentUser?.activeCompany?.id ? { "x-company-id": currentUser.activeCompany.id } : {}),
        },
        body: JSON.stringify({
          action,
          approvalNotes:
            action === "APPROVE"
              ? approvalNoteInput || "Employee profile accepted and approved by HR."
              : "Please review and update your profile details and resubmit.",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to process approval");
      }
      setReviewTarget(null);
      setReviewDossier(null);
      await fetchEmployees();
    } catch (err: any) {
      if (typeof window !== "undefined") window.alert(err.message || "Failed to update approval status");
    } finally {
      setApprovalActionLoading(null);
    }
  };

  if (currentUser && (currentUser.roleCode === "EMPLOYEE" || (currentUser.roleLevel || 10) < 30)) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Employee Directory"
          description="Centralized personnel master records."
        />
        <HrNav />
        <Card className="p-8 text-center space-y-4 max-w-xl mx-auto border-rose-500/30">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-500/10 text-rose-500">
            <Lock className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Access Restricted to Management
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              You are signed in as <span className="font-semibold text-blue-600 dark:text-blue-400">{currentUser.roleName || "Staff Employee"}</span>. Standard staff accounts do not have permission to view full corporate directory lists or onboard personnel.
            </p>
          </div>
          <div className="pt-2">
            <Link
              href="/app/hr"
              className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition-colors shadow-sm"
            >
              <span>Go to HR Workspace Portal</span>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Employee Directory"
        description="Centralized personnel master records, organizational assignments, and reporting lines."
        badge={
          <Badge variant="info" size="sm" className="gap-1">
            <Users className="h-3 w-3" />
            <span>Personnel Master</span>
          </Badge>
        }
        actions={
          <div className="flex items-center gap-2">
            <Link
              href="/app/hr/organization"
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 transition-colors"
            >
              <Network className="h-3.5 w-3.5 text-blue-400" />
              <span>Org Hierarchy Tree</span>
            </Link>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsShareModalOpen(true)}
              className="gap-1.5 border-blue-500/40 text-blue-300 hover:bg-blue-950/40"
            >
              <Share2 className="h-3.5 w-3.5 text-blue-400" />
              <span>Candidate Form Link</span>
            </Button>
            {!isSuperAdmin && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setSelectedSubmission(null);
                  setIsDrawerOpen(true);
                }}
                className="gap-1.5"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>Add Employee</span>
              </Button>
            )}
          </div>
        }
      />

      <HrNav />

      {/* ── Leadership & Executive Panel ── */}
      {leadershipList.length > 0 && (
        <div className="rounded-xl border border-amber-500/20 bg-amber-950/10 overflow-hidden">
          <div className="flex items-center gap-2.5 px-4 py-3 border-b border-amber-500/20 bg-amber-950/20">
            <Crown className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-bold text-amber-300">Leadership &amp; Executive Directory</h2>
            <span className="ml-auto rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-400">
              {leadershipList.length} members
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 p-4">
            {leadershipList.map((emp) => {
              const roleCode = emp.user?.role?.code || "";
              const roleName = emp.user?.role?.name || emp.designation;
              const colorClass = getRoleColor(roleCode);
              return (
                <div
                  key={emp.id}
                  className="group relative flex items-center justify-between gap-3 rounded-xl border border-slate-700/60 bg-slate-900/60 p-3 hover:border-amber-500/40 hover:bg-amber-950/20 transition-all"
                >
                  <Link
                    href={`/app/hr/employees/${emp.id}`}
                    className="flex items-center gap-3 min-w-0 flex-1"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500/20 to-amber-700/10 border border-amber-500/20 text-sm font-bold text-amber-300">
                      {emp.firstName[0]}{emp.lastName[0]}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-100 group-hover:text-amber-300 transition-colors truncate">
                        {emp.firstName} {emp.lastName}
                      </p>
                      <span className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider mt-0.5 ${colorClass}`}>
                        {roleCode || "EXEC"}
                      </span>
                      <p className="text-[10px] text-slate-500 truncate mt-0.5">{emp.department?.name || "Executive Office"}</p>
                    </div>
                  </Link>
                  <div className="flex items-center gap-1.5">
                    {isExecutive && emp.id !== currentUser?.employee?.id && emp.user?.id !== currentUser?.id && roleCode !== "SUPER_ADMIN" && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget(emp);
                        }}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/30 transition-colors"
                        title="Delete Executive Record"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <Link
                      href={`/app/hr/employees/${emp.id}`}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-amber-400 transition-colors"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* View Switcher: Staff Directory vs Pending HR Approvals vs Candidate Intake Queue */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setActiveTab("directory")}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === "directory"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-400 hover:text-white hover:bg-slate-800/60"
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>Staff Directory ({staffList.length})</span>
          </button>

          <button
            onClick={() => setActiveTab("approvals")}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === "approvals"
                ? "bg-emerald-600 text-white shadow-sm"
                : "text-slate-400 hover:text-white hover:bg-slate-800/60"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Pending HR Approvals</span>
            {pendingApprovalsList.length > 0 ? (
              <span className="rounded-full bg-amber-400 text-slate-950 px-2 py-0.5 text-[10px] font-bold animate-pulse">
                {pendingApprovalsList.length}
              </span>
            ) : (
              <span className="rounded-full bg-slate-800 text-slate-400 px-1.5 py-0.2 text-[10px] font-mono">
                0
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab("submissions")}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === "submissions"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-400 hover:text-white hover:bg-slate-800/60"
            }`}
          >
            <Inbox className="h-3.5 w-3.5" />
            <span>Candidate Intake Queue</span>
            {submissions.filter((s) => s.status === "PENDING_REVIEW").length > 0 ? (
              <span className="rounded-full bg-amber-400 text-slate-950 px-2 py-0.5 text-[10px] font-bold animate-pulse">
                {submissions.filter((s) => s.status === "PENDING_REVIEW").length} Pending
              </span>
            ) : (
              <span className="rounded-full bg-slate-800 text-slate-400 px-1.5 py-0.2 text-[10px] font-mono">
                {submissions.length}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsShareModalOpen(true)}
            className="gap-1.5 text-xs text-blue-300 border-blue-500/30 hover:bg-blue-950/40"
          >
            <Share2 className="h-3.5 w-3.5 text-blue-400" />
            <span>Forward Link to Candidate</span>
          </Button>
        </div>
      </div>

      {activeTab === "approvals" ? (
        /* Pending HR Onboarding Approvals Panel (Shows all details submitted by employees + Accept & Approve) */
        <Card>
          <CardContent className="p-0">
            {loading ? (
              <LoadingState message="Loading pending employee onboarding approvals..." />
            ) : pendingApprovalsList.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                title="All employees approved!"
                description="There are no pending employee profiles waiting for HR acceptance and approval."
              />
            ) : (
              <div className="divide-y divide-slate-800">
                {pendingApprovalsList.map((emp: any) => {
                  const prof = emp.profile || {};
                  const statusLabel =
                    emp.onboardingStatus === "PENDING_APPROVAL"
                      ? "Submitted · Ready for Approval"
                      : emp.onboardingStatus === "PENDING_VERIFICATION"
                      ? "Submitted · Docs Pending"
                      : emp.onboardingStatus === "REJECTED"
                      ? "Changes Requested"
                      : "Awaiting Employee Profile";
                  const isReady = emp.onboardingStatus === "PENDING_APPROVAL";

                  return (
                    <div
                      key={emp.id}
                      className="p-5 hover:bg-slate-900/40 transition-colors space-y-4"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        <div className="flex items-start gap-3">
                          <Avatar name={`${emp.firstName} ${emp.lastName}`} size="md" />
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-white">
                                {emp.firstName} {emp.lastName}
                              </span>
                              <span className="font-mono text-[11px] text-blue-400 bg-blue-950/70 px-2 py-0.5 rounded border border-blue-800/50">
                                {emp.employeeNumber}
                              </span>
                              <Badge
                                variant={isReady ? "success" : "warning"}
                                size="sm"
                                className="text-[10px]"
                              >
                                {statusLabel}
                              </Badge>
                              <span className="text-[11px] font-mono text-slate-400">
                                {emp.profileCompletion || 20}% Complete
                              </span>
                            </div>
                            <div className="text-xs text-slate-400">
                              {emp.designation} &bull; {emp.department?.name || "Unassigned"} &bull;{" "}
                              <span className="font-mono text-slate-300">{emp.email}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleOpenReviewModal(emp)}
                            className="border-slate-700 bg-slate-900 text-xs text-slate-200 hover:bg-slate-800 gap-1.5"
                          >
                            <Eye className="h-3.5 w-3.5 text-blue-400" />
                            <span>View All Details</span>
                          </Button>
                          <Link
                            href={`/app/hr/employees/${emp.id}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
                          >
                            <span>Full Dossier</span>
                            <ExternalLink className="h-3 w-3" />
                          </Link>
                          <Button
                            size="sm"
                            onClick={() => handleApproveFromHrPanel(emp.id, "APPROVE")}
                            isLoading={approvalActionLoading === emp.id}
                            className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold gap-1.5 shadow-md shadow-emerald-900/30"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Accept &amp; Approve</span>
                          </Button>
                        </div>
                      </div>

                      {/* Quick Preview Grid of All Submitted Employee Details */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11px]">
                        <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-2.5 space-y-0.5">
                          <div className="text-[10px] font-bold uppercase text-blue-400">Personal</div>
                          <div className="text-slate-300">
                            DOB: {prof.dateOfBirth ? formatDate(prof.dateOfBirth) : "Not filled"}
                          </div>
                          <div className="text-slate-400">
                            Gender: {prof.gender || "—"} &bull; Blood: {prof.bloodGroup || "—"}
                          </div>
                        </div>

                        <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-2.5 space-y-0.5">
                          <div className="text-[10px] font-bold uppercase text-emerald-400">Contact &amp; Address</div>
                          <div className="text-slate-300 font-mono truncate">
                            {emp.phone || prof.alternatePhone || "No phone"}
                          </div>
                          <div className="text-slate-400 truncate">
                            {[prof.currentAddress, prof.city, prof.state].filter(Boolean).join(", ") || "Address not filled"}
                          </div>
                        </div>

                        <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-2.5 space-y-0.5">
                          <div className="text-[10px] font-bold uppercase text-amber-400">Bank &amp; Govt IDs</div>
                          <div className="text-slate-300 truncate">
                            {prof.bankName ? `${prof.bankName} (${prof.accountNumber || "—"})` : "Bank not filled"}
                          </div>
                          <div className="text-slate-400 font-mono truncate">
                            PAN: {prof.panNumber || "—"} &bull; Aadhaar: {prof.aadhaarNumber || "Optional"}
                          </div>
                        </div>

                        <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-2.5 space-y-0.5">
                          <div className="text-[10px] font-bold uppercase text-purple-400">Emergency &amp; Education</div>
                          <div className="text-slate-300 truncate">
                            {prof.primaryContactName || emp.emergencyContact || "No emergency contact"}{" "}
                            {prof.primaryContactPhone ? `(${prof.primaryContactPhone})` : ""}
                          </div>
                          <div className="text-slate-400 truncate">
                            {prof.highestDegree || "Degree not filled"} {prof.institution ? `• ${prof.institution}` : ""}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      ) : activeTab === "submissions" ? (
        /* Candidate Intake Queue View */
        <Card>
          <CardContent className="p-0">
            {submissionsLoading ? (
              <LoadingState message="Loading candidate pre-onboarding submissions..." />
            ) : submissions.length === 0 ? (
              <EmptyState
                icon={Inbox}
                title="No candidate submissions yet"
                description="When candidates fill out your pre-onboarding link, their submitted details will automatically arrive here for review and onboarding."
                action={{
                  label: "Forward Form Link",
                  onClick: () => setIsShareModalOpen(true),
                }}
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Candidate Details</TableHead>
                    <TableHead>Date of Birth &amp; Identity</TableHead>
                    <TableHead>Projected ID</TableHead>
                    <TableHead>Contact &amp; Location</TableHead>
                    <TableHead>Submitted Date</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {submissions.map((sub) => {
                    const isPending = sub.status === "PENDING_REVIEW";
                    const isNF = (sub.organization?.code || "").toUpperCase() === "NAREE";
                    const prefix = isNF ? "NF" : "NFVS";
                    const year = new Date().getFullYear();
                    let bDay = "01";
                    if (sub.dateOfBirth) {
                      bDay = String(new Date(sub.dateOfBirth).getDate()).padStart(2, "0");
                    }
                    let a4 = "0000";
                    if (sub.aadhaarNumber) {
                      const d = sub.aadhaarNumber.replace(/\D/g, "");
                      if (d.length >= 4) a4 = d.slice(-4);
                    }
                    const projectedId = `${prefix}-${year}-${bDay}-${a4}`;

                    return (
                      <TableRow key={sub.id} className="hover:bg-slate-800/40">
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <div className="h-9 w-9 rounded-full bg-blue-600/20 border border-blue-500/30 flex items-center justify-center font-bold text-xs text-blue-300">
                              {sub.firstName?.[0]}{sub.lastName?.[0]}
                            </div>
                            <div>
                              <div className="font-semibold text-white text-xs">
                                {sub.firstName} {sub.lastName}
                              </div>
                              <div className="text-[11px] text-slate-400 font-mono">
                                {sub.email}
                              </div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="space-y-0.5 text-xs">
                            <div className="text-slate-200">
                              DOB: <span className="font-mono text-blue-400">{sub.dateOfBirth ? formatDate(sub.dateOfBirth) : "Not set"}</span>
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              Aadhaar: {sub.aadhaarNumber || "N/A"}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className="font-mono text-xs font-bold text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-800/50">
                            {projectedId}
                          </span>
                        </TableCell>
                        <TableCell>
                          <div className="text-xs text-slate-300">
                            <div>{sub.phone || "No phone"}</div>
                            <div className="text-[11px] text-slate-400 truncate max-w-[180px]">
                              {sub.city ? `${sub.city}, ${sub.state || ""}` : sub.currentAddress || "India"}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-xs text-slate-400">
                          {formatDate(sub.createdAt)}
                        </TableCell>
                        <TableCell>
                          {isPending ? (
                            <Badge variant="warning" size="sm">
                              Pending Review
                            </Badge>
                          ) : (
                            <Badge variant="success" size="sm">
                              Onboarded
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {isPending ? (
                              <>
                                <Button
                                  variant="primary"
                                  size="sm"
                                  onClick={() => handleOnboardSubmission(sub)}
                                  className="gap-1 text-xs px-2.5 py-1"
                                >
                                  <UserPlus className="h-3 w-3" />
                                  <span>Review &amp; Onboard</span>
                                </Button>
                                <button
                                  onClick={() => handleDismissSubmission(sub.id)}
                                  className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                                  title="Dismiss submission"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            ) : sub.createdEmployeeId ? (
                              <Link
                                href={`/app/hr/employees/${sub.createdEmployeeId}`}
                                className="inline-flex items-center gap-1 text-xs text-blue-400 hover:underline"
                              >
                                <span>View Dossier</span>
                                <ExternalLink className="h-3 w-3" />
                              </Link>
                            ) : (
                              <span className="text-xs text-slate-500">Processed</span>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Filter and Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/40 p-3">
        <div className="flex items-center gap-2">
          <Users className="h-3.5 w-3.5 text-slate-400" />
          <span className="text-xs font-semibold text-slate-300">Staff Employees</span>
          <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-mono text-slate-400">{staffList.length}</span>
        </div>
        <div className="flex flex-col md:flex-row md:items-center gap-3 flex-1 md:justify-end">
          <div className="w-full md:w-80">
            <Search
              value={search}
              onChange={(val) => {
                setSearch(val);
                setPage(1);
              }}
              placeholder="Search by name, email, employee ID..."
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 text-xs text-slate-400">
              <Filter className="h-3 w-3" />
              <span>Filters:</span>
            </div>

            <div className="w-40">
              <Select
                options={[
                  { label: "All Departments", value: "ALL" },
                  ...departments.map((d) => ({ label: d.name, value: d.id })),
                ]}
                value={selectedDept}
                onChange={(e) => {
                  setSelectedDept(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="w-32">
              <Select
                options={[
                  { label: "All Statuses", value: "ALL" },
                  { label: "Active", value: "ACTIVE" },
                  { label: "Probation", value: "PROBATION" },
                  { label: "On Leave", value: "ON_LEAVE" },
                  { label: "Terminated", value: "TERMINATED" },
                ]}
                value={selectedStatus}
                onChange={(e) => {
                  setSelectedStatus(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Staff Employee Records Table */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <LoadingState message="Loading corporate directory..." />
          ) : error ? (
            <ErrorState message={error} retry={fetchEmployees} />
          ) : staffList.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No staff employees found"
              description="No staff personnel records matched your search or filter."
              action={{
                label: "Reset Filters",
                onClick: () => {
                  setSearch("");
                  setSelectedDept("ALL");
                  setSelectedStatus("ALL");
                  setPage(1);
                },
              }}
            />
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-32">Employee ID</TableHead>
                    <TableHead>Employee Name & Email</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead>Designation & System Role</TableHead>
                    <TableHead>Reporting Line</TableHead>
                    <TableHead>Work Mode</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-16 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {displayedStaff.map((emp) => (
                    <TableRow key={emp.id} className="cursor-pointer group">
                      <TableCell className="font-mono text-xs font-semibold text-blue-400">
                        {emp.employeeNumber}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <Avatar
                            name={`${emp.firstName} ${emp.lastName}`}
                            size="sm"
                          />
                          <div className="flex flex-col">
                            <span className="font-medium text-slate-100 group-hover:text-blue-400 transition-colors">
                              {emp.firstName} {emp.lastName}
                            </span>
                            <span className="text-[11px] text-slate-500 font-mono">
                              {emp.email}
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5 text-slate-300">
                          <Building className="h-3 w-3 text-slate-500" />
                          <span>{emp.department?.name || "Unassigned"}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col">
                          <span className="text-slate-200">{emp.designation}</span>
                          <span className="text-[10px] font-mono text-purple-400">
                            {emp.user?.role?.name || "No System Account"}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        {emp.manager ? (
                          <div className="flex flex-col text-[11px]">
                            <span className="text-slate-300 font-medium">
                              {emp.manager.firstName} {emp.manager.lastName}
                            </span>
                            <span className="text-slate-500">
                              {emp.manager.designation}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500 font-mono">
                            Top Leadership
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-300">
                          {emp.workMode}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-1 items-start">
                          <Badge
                            variant={
                              emp.employmentStatus === "ACTIVE"
                                ? "success"
                                : emp.onboardingStatus === "PENDING_APPROVAL"
                                ? "warning"
                                : "default"
                            }
                            size="sm"
                          >
                            {emp.employmentStatus === "ACTIVE"
                              ? "ACTIVE"
                              : emp.onboardingStatus === "PENDING_APPROVAL"
                              ? "PENDING APPROVAL"
                              : emp.onboardingStatus === "PENDING_VERIFICATION"
                              ? "DOCS PENDING"
                              : `PROFILE ${emp.profileCompletion || 20}%`}
                          </Badge>
                          {emp.employmentStatus !== "ACTIVE" && (
                            <span className="text-[10px] text-amber-400 font-mono">
                              Onboarding: {emp.profileCompletion || 20}%
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {(emp.onboardingStatus !== "COMPLETED" || emp.employmentStatus !== "ACTIVE") && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenReviewModal(emp);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30 border border-emerald-500/30 transition-colors whitespace-nowrap cursor-pointer"
                              title="Review Submitted Details & Accept/Approve"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              <span>Accept &amp; Approve</span>
                            </button>
                          )}
                          <Link
                            href={`/app/hr/employees/${emp.id}`}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium bg-blue-600/10 text-blue-400 hover:bg-blue-600/20 border border-blue-500/20 hover:border-blue-500/40 transition-colors whitespace-nowrap"
                            title="Complete Profile & View Dossier"
                          >
                            <span>{emp.employmentStatus === "ACTIVE" ? "Dossier" : "Review Dossier"}</span>
                            <ExternalLink className="h-3 w-3" />
                          </Link>
                          {isExecutive && emp.id !== currentUser?.employee?.id && emp.user?.id !== currentUser?.id && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteTarget(emp);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 border border-rose-500/20 hover:border-rose-500/40 transition-colors whitespace-nowrap"
                              title="Delete Employee Record"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span className="hidden sm:inline">Delete</span>
                            </button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <Pagination
                currentPage={safePage}
                totalPages={staffTotalPages}
                totalRecords={staffList.length}
                pageSize={10}
                onPageChange={(p) => setPage(p)}
              />
            </>
          )}
        </CardContent>
      </Card>
        </>
      )}

      {/* Add Employee Drawer with Side-by-Side Live ID Card Template Preview */}
      <Drawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        title="Onboard New Employee"
        description="Establish corporate identity, CRM credentials, and live auto-filled ID Card stored to ID Card Drive."
        size="2xl"
        footer={
          <div className="space-y-2.5">
            {(createError || liveDuplicateMatch) && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
                <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                <span>
                  {createError ||
                    `Duplicate Alert: ${liveDuplicateMatch!.reason} (${liveDuplicateMatch!.emp.firstName} ${liveDuplicateMatch!.emp.lastName} · ${liveDuplicateMatch!.emp.employeeNumber}).`}
                </span>
              </div>
            )}
            <div className="flex items-center justify-end gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsDrawerOpen(false)}
                disabled={createLoading}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={handleCreateSubmit}
                isLoading={createLoading}
              >
                Create Employee Profile
              </Button>
            </div>
          </div>
        }
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form onSubmit={handleCreateSubmit} className="space-y-4 lg:col-span-7">
          <div ref={formAlertRef} />
          {(createError || liveDuplicateMatch) && (
            <div className="rounded-xl border border-rose-500/50 bg-rose-950/70 p-3.5 text-xs text-rose-100 flex items-start gap-2.5 shadow-sm">
              <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold text-rose-300">
                  {liveDuplicateMatch ? "Duplicate Employee Alert" : "Employee Creation Blocked"}
                </div>
                <p className="leading-relaxed">
                  {createError ||
                    `${liveDuplicateMatch!.reason} — existing record: ${liveDuplicateMatch!.emp.firstName} ${liveDuplicateMatch!.emp.lastName} (${liveDuplicateMatch!.emp.employeeNumber}, ${liveDuplicateMatch!.emp.email}).`}
                </p>
              </div>
            </div>
          )}
          {/* Onboarding Lifecycle Roadmap Card */}
          <div className="rounded-xl border border-blue-500/30 bg-blue-950/30 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-blue-300">
              <span>Employee Onboarding Pipeline</span>
              <span className="text-[10px] font-mono bg-blue-900/60 px-2 py-0.5 rounded text-blue-200 border border-blue-700/50">
                10-Section Dossier
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-300 overflow-x-auto pb-1">
              <span className="px-2 py-0.5 rounded bg-blue-600 text-white font-medium shrink-0">1. Basic Account</span>
              <span className="text-slate-500">→</span>
              <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 shrink-0">2. Complete Profile</span>
              <span className="text-slate-500">→</span>
              <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 shrink-0">3. Doc Verification</span>
              <span className="text-slate-500">→</span>
              <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 shrink-0">4. HR Approval</span>
              <span className="text-slate-500">→</span>
              <span className="px-2 py-0.5 rounded bg-emerald-950 text-emerald-400 border border-emerald-800/40 shrink-0">Active</span>
            </div>
            <p className="text-[11px] text-slate-400">
              Creating this account will initialize the official employee master record and redirect to the 10-section dossier for complete verification.
            </p>
          </div>

          {selectedSubmission && (
            <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-200 text-xs space-y-1.5 animate-fadeIn">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-semibold text-white">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span>Candidate Pre-Onboarding Data Loaded</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSubmission(null)}
                  className="text-[10px] text-slate-400 hover:text-white underline cursor-pointer"
                >
                  Clear link
                </button>
              </div>
              <p className="text-[11px] text-emerald-300/80 leading-relaxed">
                Candidate <strong>{selectedSubmission.firstName} {selectedSubmission.lastName}</strong> ({selectedSubmission.email}) has filled their personal details, date of birth, and Aadhaar card. Please assign official <strong>Department</strong>, <strong>Designation</strong>, and <strong>Line Manager</strong> below to issue credentials.
              </p>
            </div>
          )}

          {/* Live Structured Employee ID Preview Card */}
          <div className="rounded-xl border border-blue-500/30 bg-gradient-to-r from-blue-950/60 via-slate-900 to-indigo-950/50 p-3.5 space-y-2.5 shadow-md">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-blue-300 uppercase tracking-wider flex items-center gap-1.5">
                <span className="inline-block w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                Official Employee ID Preview
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-900/60 border border-blue-700/50 text-blue-200">
                {companyPrefixPreview === "NFVS" ? "NFVS Studio" : "Naree Foundation"}
              </span>
            </div>
            <div className="flex items-center justify-between bg-black/50 rounded-lg px-3.5 py-2.5 border border-blue-500/25">
              <span className="text-xs text-slate-400">Auto-Generated ID:</span>
              <span className="text-base font-bold font-mono text-emerald-400 tracking-wider">
                {generatedIdPreview}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
              <span>
                <strong className="text-blue-300 font-mono">[{companyPrefixPreview}]</strong> Company
              </span>
              <span>•</span>
              <span>
                <strong className="text-blue-300 font-mono">[{joiningYearPreview}]</strong> Joining Year
              </span>
              <span>•</span>
              <span>
                <strong className="text-blue-300 font-mono">[{birthDayPreview}]</strong> Birthday Day
              </span>
              <span>•</span>
              <span>
                <strong className="text-blue-300 font-mono">[{aadhaarLast4Preview}]</strong> Auto Sequence / Aadhaar Last 4
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Select
              label="Title / Salutation"
              options={[
                { label: "Mr.", value: "Mr." },
                { label: "Ms.", value: "Ms." },
                { label: "Mrs.", value: "Mrs." },
                { label: "Dr.", value: "Dr." },
                { label: "None", value: "" },
              ]}
              value={formData.salutation}
              onChange={(e) => setFormData({ ...formData, salutation: e.target.value })}
            />
            <Input
              label="First Name"
              value={formData.firstName}
              onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
              placeholder="e.g. Atharv"
              required
            />
            <Input
              label="Last Name"
              value={formData.lastName}
              onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
              placeholder="e.g. Narawade"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Date of Birth *"
              type="date"
              value={formData.dateOfBirth}
              onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })}
              required
            />
            <Select
              label="Blood Group"
              options={[
                { label: "Select...", value: "" },
                { label: "O+", value: "O+" },
                { label: "O-", value: "O-" },
                { label: "A+", value: "A+" },
                { label: "A-", value: "A-" },
                { label: "B+", value: "B+" },
                { label: "B-", value: "B-" },
                { label: "AB+", value: "AB+" },
                { label: "AB-", value: "AB-" },
              ]}
              value={formData.bloodGroup}
              onChange={(e) => setFormData({ ...formData, bloodGroup: e.target.value })}
            />
            <Input
              label="Aadhaar Card Number (Optional)"
              value={formData.aadhaarNumber}
              onChange={(e) => {
                const cleaned = e.target.value.replace(/[^\d\s]/g, "");
                setFormData({ ...formData, aadhaarNumber: cleaned });
              }}
              placeholder="e.g. 1234 5678 8999"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Joining / Hire Date *"
              type="date"
              value={formData.hireDate}
              onChange={(e) => setFormData({ ...formData, hireDate: e.target.value })}
              required
            />
            <Input
              label="Phone Number"
              value={formData.phone}
              onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
              placeholder="+917249271897"
            />
          </div>

          <Input
            label="Corporate Email Address (Used for Login)"
            type="email"
            value={formData.email}
            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
            placeholder="atharvnarawade@gmail.com"
            required
          />

          {/* Official Designation Dropdown */}
          <div className="space-y-1.5">
            <Select
              label="Official Designation"
              options={DESIGNATION_OPTIONS}
              value={
                DESIGNATION_OPTIONS.some((opt) => opt.value === formData.designation)
                  ? formData.designation
                  : formData.designation
                  ? "CUSTOM"
                  : ""
              }
              onChange={(e) => {
                const val = e.target.value;
                if (val === "CUSTOM") {
                  setIsCustomDesignation(true);
                  setFormData((prev) => ({ ...prev, designation: "" }));
                } else {
                  setIsCustomDesignation(false);
                  const isAcc = val.toLowerCase().includes("account");
                  const finDept = isAcc
                    ? departments.find(
                        (d) =>
                          d.name.toLowerCase().includes("finance") ||
                          d.name.toLowerCase().includes("account")
                      )
                    : null;
                  setFormData((prev) => ({
                    ...prev,
                    designation: val,
                    departmentId: finDept && !prev.departmentId ? finDept.id : prev.departmentId,
                  }));
                }
              }}
              required
            />

            {/* Custom Designation Input if "Other / Custom" is selected */}
            {isCustomDesignation && (
              <Input
                label="Custom Designation Title"
                value={formData.designation}
                onChange={(e) => setFormData({ ...formData, designation: e.target.value })}
                placeholder="Enter custom designation (e.g. Lead Billing Specialist)"
                required
                className="mt-1"
              />
            )}

            {/* Accountant Auto-Redirect Notice */}
            {(formData.designation.toLowerCase().includes("accountant") ||
              formData.designation.toLowerCase().includes("accounts")) && (
              <div className="flex items-center gap-2 p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-emerald-300 text-xs mt-1.5 animate-fadeIn">
                <Landmark className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  <strong>Accountant Designation:</strong> When this employee logs in with their credentials, they will automatically be redirected to the <strong>Accounts & Finance Dashboard</strong>.
                </span>
              </div>
            )}
          </div>

          {/* Organizational & Reporting Line Assignment */}
          <div className="rounded-xl border border-blue-500/20 bg-blue-950/20 p-3.5 space-y-3">
            <div className="flex items-center gap-2">
              <Network className="h-4 w-4 text-blue-400" />
              <h4 className="text-xs font-semibold text-white uppercase tracking-wider">
                Organizational Hierarchy &amp; Direct Manager
              </h4>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Department *"
                options={[
                  { label: "Select Department", value: "" },
                  ...departments.map((d) => ({ label: d.name, value: d.id })),
                ]}
                value={formData.departmentId}
                onChange={(e) => setFormData({ ...formData, departmentId: e.target.value })}
                required
              />

              <div>
                <Select
                  label="Direct Line Manager"
                  options={[
                    { label: "None (Direct to Executive Leadership / C-Suite)", value: "" },
                    ...scopedEmployees.map((e) => {
                      const isMgr =
                        LEADERSHIP_ROLE_CODES.has(e.user?.role?.code || "") ||
                        (e.designation || "").toLowerCase().includes("manager") ||
                        (e.designation || "").toLowerCase().includes("lead") ||
                        (e.designation || "").toLowerCase().includes("head") ||
                        (e.designation || "").toLowerCase().includes("chief");
                      return {
                        label: `${e.firstName} ${e.lastName} (${e.designation})${isMgr ? " ⭐" : ""}`,
                        value: e.id,
                      };
                    }),
                  ]}
                  value={formData.managerId}
                  onChange={(e) => setFormData({ ...formData, managerId: e.target.value })}
                />
                <p className="text-[10px] text-slate-400 mt-1">
                  Only this assigned Direct Line Manager will have oversight of this employee&apos;s tasks. Peer employees and other managers cannot see this employee&apos;s tasks.
                </p>
              </div>
            </div>
          </div>

          {/* CRM System Account & Credentials Assignment Section */}
          <div className="rounded-lg border border-blue-500/30 bg-blue-950/20 dark:bg-blue-950/30 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={formData.createSystemAccount}
                  onChange={(e) =>
                    setFormData({ ...formData, createSystemAccount: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Grant CRM Portal System Account (Enable Portal Sign-In)
                </span>
              </label>
            </div>

            {formData.createSystemAccount && (
              <div className="space-y-3 pt-1 border-t border-slate-200 dark:border-slate-800">
                <div className="space-y-1">
                  <Input
                    label="CRM Login Password"
                    type="password"
                    value={formData.loginPassword}
                    onChange={(e) =>
                      setFormData({ ...formData, loginPassword: e.target.value })
                    }
                    placeholder="Set custom password (or auto-generate secure temporary password)"
                  />
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    The employee will log into CRM using Corporate Email and this assigned password.
                  </p>
                </div>

                {/* Automated Welcome Email Notice */}
                <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-blue-500/10 border border-blue-500/25 text-blue-200 text-xs">
                  <Mail className="h-4 w-4 shrink-0 text-blue-400 mt-0.5" />
                  <div className="space-y-0.5">
                    <span className="font-semibold text-white block">Automated Email Dispatch:</span>
                    <p className="text-[11px] text-slate-300">
                      Upon saving, an official onboarding email with this Login ID ({formData.email ? <strong className="text-white font-mono">{formData.email}</strong> : "corporate email"}), assigned password, and direct portal link will be forwarded to the employee so they can sign in and complete their details.
                    </p>
                  </div>
                </div>

                <Select
                  label="Assigned System RBAC Role"
                  options={[
                    { label: "Staff Employee (EMPLOYEE)", value: "EMPLOYEE" },
                    { label: "Line Manager (MANAGER)", value: "MANAGER" },
                    { label: "Department Head (DEPARTMENT_HEAD)", value: "DEPARTMENT_HEAD" },
                    { label: "Chief Human Resources Officer (HR)", value: "HR" },
                    { label: "Platform Administrator (ADMIN)", value: "ADMIN" },
                    { label: "Chief Operating Officer (COO)", value: "COO" },
                    { label: "Chief Marketing Officer (CMO)", value: "CMO" },
                    { label: "Chief Technology Officer (CTO)", value: "CTO" },
                    { label: "Chief Financial Officer (CFO)", value: "CFO" },
                    { label: "Chief Executive Officer (CEO)", value: "CEO" },
                    { label: "Super Admin (SUPER_ADMIN)", value: "SUPER_ADMIN" },
                  ]}
                  value={formData.roleCode}
                  onChange={(e) => setFormData({ ...formData, roleCode: e.target.value })}
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Employment Type"
              options={[
                { label: "Full-Time", value: "FULL_TIME" },
                { label: "Contract", value: "CONTRACT" },
                { label: "Part-Time", value: "PART_TIME" },
                { label: "Intern", value: "INTERN" },
              ]}
              value={formData.employmentType}
              onChange={(e) => setFormData({ ...formData, employmentType: e.target.value })}
            />
            <Select
              label="Work Mode"
              options={[
                { label: "On-Site", value: "ON_SITE" },
                { label: "Remote", value: "REMOTE" },
                { label: "Hybrid", value: "HYBRID" },
              ]}
              value={formData.workMode}
              onChange={(e) => setFormData({ ...formData, workMode: e.target.value })}
            />
          </div>

          <Input
            label="Work Location"
            value={formData.location}
            onChange={(e) => setFormData({ ...formData, location: e.target.value })}
          />

          <Input
            label="Emergency Contact"
            value={formData.emergencyContact}
            onChange={(e) => setFormData({ ...formData, emergencyContact: e.target.value })}
            placeholder="Contact Name (+91-9876543210)"
          />

          {/* ID Card Template Details & Auto-Store Section */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-emerald-400" />
                <h4 className="text-xs font-semibold text-white uppercase tracking-wider">
                  ID Card Template &amp; Drive Storage
                </h4>
              </div>
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={formData.autoGenerateIdCard}
                  onChange={(e) =>
                    setFormData({ ...formData, autoGenerateIdCard: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-600 focus:ring-emerald-500"
                />
                <span className="text-[11px] font-semibold text-emerald-300">
                  Save to ID Card Drive
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label="Valid Upto"
                type="date"
                value={formData.validUpto}
                onChange={(e) => setFormData({ ...formData, validUpto: e.target.value })}
              />
              <Input
                label="Ref. No. (Optional)"
                value={formData.idCardRefNo}
                onChange={(e) => setFormData({ ...formData, idCardRefNo: e.target.value })}
                placeholder="e.g. NFVS/HR/2026/01"
              />
              <Input
                label="Card Dept / Entity Label"
                value={formData.idCardDepartment}
                onChange={(e) => setFormData({ ...formData, idCardDepartment: e.target.value })}
                placeholder={selectedDeptName || "NF Venture Studio"}
              />
            </div>

            <Input
              label="Corporate Office Address (on ID Card)"
              value={formData.corporateOfficeAddress}
              onChange={(e) =>
                setFormData({ ...formData, corporateOfficeAddress: e.target.value })
              }
              placeholder={DEFAULT_CORPORATE_OFFICE_ADDRESS}
            />
          </div>
        </form>

        {/* Right Side: Live Side-by-Side Filled ID Card Template Preview */}
        <div className="lg:col-span-5 lg:sticky lg:top-0 mt-4 lg:mt-0">
          <EmployeeIdCardTemplatePreview
            data={idCardPreviewData}
            autoSaveEnabled={formData.autoGenerateIdCard}
          />
        </div>
      </div>
      </Drawer>

      <ConfirmationDialog
        isOpen={!!deleteTarget}
        onClose={() => {
          if (!deleteLoading) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={handleConfirmDelete}
        title="Confirm Employee Deletion"
        message={
          deleteError
            ? `Error: ${deleteError}`
            : `Are you sure you want to permanently delete ${deleteTarget?.firstName} ${deleteTarget?.lastName} (${deleteTarget?.employeeNumber})? All associated credentials, operational records, and HR profile records will be permanently removed.`
        }
        confirmLabel={deleteLoading ? "Deleting..." : "Delete Employee"}
        variant="danger"
        isLoading={deleteLoading}
      />

      {/* Candidate Pre-Onboarding Link & Invites Dialog */}
      <Dialog
        isOpen={isShareModalOpen}
        onClose={() => {
          setIsShareModalOpen(false);
          setInviteSuccess(null);
          setInviteError(null);
        }}
        title="Candidate Pre-Onboarding Intake Link"
        description="Forward this intake form link to prospective employees to collect their personal details, DOB, and Aadhaar card prior to account creation."
        size="lg"
      >
        <div className="space-y-5 pt-2">
          {/* Active Company Target Info */}
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between">
            <div className="space-y-0.5">
              <span className="text-[10px] uppercase font-semibold text-slate-400">Target Organization</span>
              <div className="text-xs font-bold text-white">
                {currentUser?.activeCompany?.name || "Naree Foundation Venture Studio"}
              </div>
            </div>
            <Badge variant="info" size="sm" className="font-mono">
              {(currentUser?.activeCompany?.code || "").toUpperCase() === "NAREE" ? "Code: NF" : "Code: NFVS"}
            </Badge>
          </div>

          {/* Copy Link Section */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-200">
              Public Pre-Onboarding Intake URL
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={`${
                  typeof window !== "undefined" ? window.location.origin : (process.env.NEXT_PUBLIC_APP_URL || "https://ncfvs.in").replace(/\/+$/, "")
                }/onboard?org=${
                  (currentUser?.activeCompany?.code || "").toUpperCase() === "NAREE" ? "NF" : "NFVS"
                }`}
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-blue-300 select-all focus:outline-none"
              />
              <Button
                variant={copiedLink ? "secondary" : "primary"}
                size="sm"
                onClick={() => {
                  const appBase = typeof window !== "undefined" ? window.location.origin : (process.env.NEXT_PUBLIC_APP_URL || "https://ncfvs.in").replace(/\/+$/, "");
                  const url = `${appBase}/onboard?org=${
                    (currentUser?.activeCompany?.code || "").toUpperCase() === "NAREE" ? "NF" : "NFVS"
                  }`;
                  navigator.clipboard.writeText(url);
                  setCopiedLink(true);
                  setTimeout(() => setCopiedLink(false), 2500);
                }}
                className="gap-1.5 shrink-0"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? "Copied!" : "Copy Link"}</span>
              </Button>
            </div>
            <p className="text-[11px] text-slate-400">
              Share this link over WhatsApp, email, or messaging. The candidate can open it on mobile or desktop without needing a login account.
            </p>
          </div>

          {/* Direct Email Forwarding Section */}
          <div className="rounded-xl border border-blue-500/20 bg-blue-950/20 p-4 space-y-3.5">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-blue-400" />
              <h4 className="text-xs font-semibold text-white uppercase tracking-wider">
                Direct Email Dispatch (Optional)
              </h4>
            </div>

            <p className="text-xs text-slate-300">
              Or dispatch an official branded invitation directly from the CRM to the candidate&apos;s personal inbox:
            </p>

            {inviteSuccess && (
              <div className="p-3 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                <span>{inviteSuccess}</span>
              </div>
            )}

            {inviteError && (
              <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-500/40 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{inviteError}</span>
              </div>
            )}

            <form onSubmit={handleSendInvite} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Candidate Email Address *"
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="candidate@gmail.com"
                  required
                />
                <Input
                  label="Candidate Name (Optional)"
                  type="text"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="e.g. Atharv Narawade"
                />
              </div>

              <div className="flex justify-end pt-1">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  isLoading={inviteLoading}
                  disabled={!inviteEmail}
                  className="gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send Invitation Email</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      </Dialog>

      {/* Employee Created & Credentials Issued Dialog ("Move to CRM") */}
      <Dialog
        isOpen={!!createdCredentials}
        onClose={() => setCreatedCredentials(null)}
        title="Employee Account & Credentials Created"
        description="Official Employee ID and CRM login credentials have been generated and emailed."
        size="md"
      >
        {createdCredentials && (
          <div className="space-y-4 pt-2">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-4 flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <div className="font-bold text-white text-sm">
                  {createdCredentials.firstName} {createdCredentials.lastName}
                </div>
                <div className="text-emerald-300/90">
                  {createdCredentials.designation} &bull;{" "}
                  {createdCredentials.emailDispatched
                    ? createdCredentials.emailSimulated
                      ? "Credentials prepared (SMTP simulated in dev)"
                      : `Welcome email sent to ${createdCredentials.email}`
                    : "Credentials ready to share"}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <span className="text-slate-400">Employee ID</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-emerald-400">
                    {createdCredentials.employeeNumber}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyValue("empId", createdCredentials.employeeNumber)}
                    className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                    title="Copy Employee ID"
                  >
                    {copiedField === "empId" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <span className="text-slate-400">Login ID / Corporate Email</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-blue-300">
                    {createdCredentials.email}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyValue("email", createdCredentials.email)}
                    className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                    title="Copy Login Email"
                  >
                    {copiedField === "email" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>

              {createdCredentials.assignedPassword && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-400">CRM Password</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-amber-300 bg-amber-950/40 px-2 py-0.5 rounded border border-amber-800/40">
                      {showCreatedPassword ? createdCredentials.assignedPassword : "••••••••••••"}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowCreatedPassword((v) => !v)}
                      className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                      title={showCreatedPassword ? "Hide password" : "Show password"}
                    >
                      {showCreatedPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyValue("pwd", createdCredentials.assignedPassword!)}
                      className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
                      title="Copy Password"
                    >
                      {copiedField === "pwd" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {createdCredentials.generatedIdCard && (
              <div className="rounded-lg bg-emerald-950/35 border border-emerald-500/30 p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-200">
                  <HardDrive className="h-4 w-4 text-emerald-400 shrink-0" />
                  <div>
                    <div className="font-semibold text-white">ID Card Generated &amp; Stored in Drive</div>
                    <div className="text-[11px] text-emerald-300/80 font-mono">
                      {createdCredentials.generatedIdCard.fileName}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={`/api/id-cards/${createdCredentials.generatedIdCard.id}/file`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 px-2.5 py-1 text-[11px] font-semibold text-emerald-300"
                  >
                    <Eye className="h-3 w-3" /> Preview Card
                  </a>
                  <Link
                    href="/app/id-cards"
                    className="inline-flex items-center gap-1 rounded bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/30 px-2.5 py-1 text-[11px] font-semibold text-blue-300"
                  >
                    <HardDrive className="h-3 w-3" /> Open Drive
                  </Link>
                </div>
              </div>
            )}

            <div className="rounded-lg bg-blue-950/30 border border-blue-500/25 p-3 text-[11px] text-blue-200 leading-relaxed">
              When the employee signs into the CRM using these credentials, they will first be taken to the <strong>Profile Filling Section</strong> to complete and save their profile before HR reviews and approves their dashboard access.
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setCreatedCredentials(null)}
                className="text-xs text-slate-400 hover:text-white"
              >
                Stay in Directory
              </Button>
              <Link
                href={`/app/hr/employees/${createdCredentials.id}?newlyCreated=true`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 transition-colors"
              >
                <span>View HR Dossier</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
              <Button
                variant="primary"
                size="sm"
                onClick={handleMoveToCrm}
                isLoading={movingToCrm}
                className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-semibold gap-1.5 shadow-lg shadow-blue-600/25"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Move to CRM</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* HR Review All Employee Details & Accept/Approve Dialog */}
      <Dialog
        isOpen={!!reviewTarget}
        onClose={() => {
          setReviewTarget(null);
          setReviewDossier(null);
        }}
        title="Employee Profile Review & HR Approval"
        description="Inspect all details submitted by the employee before accepting and activating their CRM account."
        size="lg"
      >
        {reviewTarget && (
          <div className="space-y-4 pt-2 max-h-[75vh] overflow-y-auto pr-1">
            {reviewLoading ? (
              <LoadingState message="Loading complete employee profile details..." />
            ) : (
              (() => {
                const emp = reviewDossier?.employee || reviewTarget;
                const prof = emp.profile || {};
                const docs = emp.documents || [];
                const compScore = reviewDossier?.completion?.totalScore ?? emp.profileCompletion ?? 20;

                return (
                  <>
                    <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={`${emp.firstName} ${emp.lastName}`} size="md" />
                        <div>
                          <div className="text-sm font-bold text-white">
                            {emp.firstName} {emp.lastName}{" "}
                            <span className="font-mono text-xs text-blue-400">({emp.employeeNumber})</span>
                          </div>
                          <div className="text-xs text-slate-400">
                            {emp.designation} &bull; {emp.department?.name || "General"} &bull; {emp.email}
                          </div>
                        </div>
                      </div>
                      <Badge variant={emp.onboardingStatus === "PENDING_APPROVAL" ? "success" : "warning"} size="sm">
                        {emp.onboardingStatus} ({compScore}%)
                      </Badge>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-1.5">
                        <div className="text-[11px] font-bold uppercase text-blue-400">Personal Information</div>
                        <div><span className="text-slate-400">Date of Birth:</span> <span className="text-slate-200">{prof.dateOfBirth ? formatDate(prof.dateOfBirth) : "—"}</span></div>
                        <div><span className="text-slate-400">Gender:</span> <span className="text-slate-200">{prof.gender || "—"}</span></div>
                        <div><span className="text-slate-400">Marital Status:</span> <span className="text-slate-200">{prof.maritalStatus || "—"}</span></div>
                        <div><span className="text-slate-400">Blood Group:</span> <span className="text-slate-200">{prof.bloodGroup || "—"}</span></div>
                        <div><span className="text-slate-400">Nationality:</span> <span className="text-slate-200">{prof.nationality || "—"}</span></div>
                        <div><span className="text-slate-400">Father/Spouse:</span> <span className="text-slate-200">{prof.fatherOrSpouseName || "—"}</span></div>
                      </div>

                      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-1.5">
                        <div className="text-[11px] font-bold uppercase text-emerald-400">Contact &amp; Address</div>
                        <div><span className="text-slate-400">Phone:</span> <span className="text-slate-200 font-mono">{emp.phone || "—"}</span></div>
                        <div><span className="text-slate-400">Alternate Phone:</span> <span className="text-slate-200 font-mono">{prof.alternatePhone || "—"}</span></div>
                        <div><span className="text-slate-400">Personal Email:</span> <span className="text-slate-200">{prof.personalEmail || "—"}</span></div>
                        <div><span className="text-slate-400">Current Address:</span> <span className="text-slate-200">{prof.currentAddress || "—"}</span></div>
                        <div><span className="text-slate-400">City / State / PIN:</span> <span className="text-slate-200">{[prof.city, prof.state, prof.postalCode].filter(Boolean).join(", ") || "—"}</span></div>
                      </div>

                      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-1.5">
                        <div className="text-[11px] font-bold uppercase text-amber-400">Government IDs &amp; Bank / Payroll</div>
                        <div><span className="text-slate-400">PAN Number:</span> <span className="text-slate-200 font-mono">{prof.panNumber || "—"}</span></div>
                        <div><span className="text-slate-400">Aadhaar:</span> <span className="text-slate-200 font-mono">{prof.aadhaarNumber || "Optional / Not provided"}</span></div>
                        <div><span className="text-slate-400">Passport:</span> <span className="text-slate-200 font-mono">{prof.passportNumber || "—"}</span></div>
                        <div><span className="text-slate-400">Bank Name:</span> <span className="text-slate-200">{prof.bankName || "—"}</span></div>
                        <div><span className="text-slate-400">Account Holder:</span> <span className="text-slate-200">{prof.accountHolderName || "—"}</span></div>
                        <div><span className="text-slate-400">Account / IFSC:</span> <span className="text-slate-200 font-mono">{prof.accountNumber || "—"} {prof.ifscOrRoutingCode ? `/ ${prof.ifscOrRoutingCode}` : ""}</span></div>
                      </div>

                      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-1.5">
                        <div className="text-[11px] font-bold uppercase text-purple-400">Emergency, Education &amp; Experience</div>
                        <div><span className="text-slate-400">Emergency Contact:</span> <span className="text-slate-200">{prof.primaryContactName || emp.emergencyContact || "—"} ({prof.primaryContactRelation || "—"})</span></div>
                        <div><span className="text-slate-400">Emergency Phone:</span> <span className="text-slate-200 font-mono">{prof.primaryContactPhone || "—"}</span></div>
                        <div><span className="text-slate-400">Highest Degree:</span> <span className="text-slate-200">{prof.highestDegree || "—"} ({prof.graduationYear || "—"})</span></div>
                        <div><span className="text-slate-400">Institution:</span> <span className="text-slate-200">{prof.institution || "—"}</span></div>
                        <div><span className="text-slate-400">Experience / Skills:</span> <span className="text-slate-200">{prof.totalExperienceYears ?? 0} yrs &bull; {prof.skills || "—"}</span></div>
                        <div><span className="text-slate-400">Uploaded Docs:</span> <span className="text-slate-200">{docs.length} document(s)</span></div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-slate-300 block">
                        HR Approval / Review Note
                      </label>
                      <textarea
                        rows={2}
                        value={approvalNoteInput}
                        onChange={(e) => setApprovalNoteInput(e.target.value)}
                        className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
                      <Link
                        href={`/app/hr/employees/${emp.id}`}
                        className="text-xs text-blue-400 hover:underline inline-flex items-center gap-1"
                      >
                        <span>Open Full 10-Section Dossier</span>
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleApproveFromHrPanel(emp.id, "REJECT")}
                          disabled={approvalActionLoading === emp.id}
                          className="border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 text-xs"
                        >
                          Request Changes
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => handleApproveFromHrPanel(emp.id, "APPROVE")}
                          isLoading={approvalActionLoading === emp.id}
                          className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold gap-1.5"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Accept &amp; Approve Employee</span>
                        </Button>
                      </div>
                    </div>
                  </>
                );
              })()
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}
