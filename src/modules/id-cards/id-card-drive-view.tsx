"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { useAuth } from "@/components/providers/auth-provider";
import {
  BarcodeStudioModal,
  IdCardFileRecord,
} from "@/modules/id-cards/barcode-studio-modal";
import { buildShortIdCardUrl } from "@/lib/barcode-generator";
import {
  HardDrive,
  FolderPlus,
  UploadCloud,
  Folder,
  FolderOpen,
  FileImage,
  FileText,
  Star,
  LayoutGrid,
  List,
  Search,
  Copy,
  Check,
  QrCode,
  Eye,
  Download,
  Trash2,
  Pencil,
  FolderInput,
  ChevronRight,
  Home,
  Sparkles,
  ExternalLink,
  Plus,
  ScanLine,
  ShieldCheck,
  ShieldOff,
  Image as ImageIcon,
  FileCheck2,
  X,
  RefreshCw,
} from "lucide-react";

interface FolderRecord {
  id: string;
  organizationId: string;
  name: string;
  parentId: string | null;
  color: string | null;
  _count?: { files: number; children: number };
}

interface AllFolderSummary {
  id: string;
  name: string;
  parentId: string | null;
  color: string | null;
  fileCount: number;
}

interface EmployeeOption {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  designation: string;
  departmentName: string | null;
}

interface DriveStats {
  totalFiles: number;
  totalImages: number;
  totalPdfs: number;
  totalFolders: number;
  totalBytes: number;
  totalScans: number;
  activeLinks: number;
}

type DriveViewMode = "drive" | "all" | "starred" | "images" | "pdfs";
type SortMode = "newest" | "oldest" | "name" | "scans" | "size";

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function ThumbnailPreview({
  file,
  className = "",
}: {
  file: IdCardFileRecord;
  className?: string;
}) {
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const versionKey = `${file.id}:${file.updatedAt}`;
  const imgError = failedKey === versionKey;

  if (file.fileKind === "PDF") {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-rose-500/10 via-amber-500/5 to-slate-900/20 text-rose-500 dark:text-rose-400 ${className}`}
      >
        <FileText className="h-11 w-11 mb-1.5" />
        <span className="text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30">
          PDF Document
        </span>
      </div>
    );
  }

  if (imgError) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-blue-500/10 via-indigo-500/5 to-slate-900/20 text-blue-500 dark:text-blue-400 ${className}`}
      >
        <FileImage className="h-10 w-10 mb-1.5" />
        <span className="text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 rounded bg-blue-500/15 border border-blue-500/30">
          {file.fileExtension.replace(".", "").toUpperCase() || "IMAGE"}
        </span>
      </div>
    );
  }

  return (
    <img
      src={`/api/id-cards/${file.id}/file?v=${encodeURIComponent(file.updatedAt)}`}
      alt={file.title}
      loading="lazy"
      onError={() => setFailedKey(versionKey)}
      className={`object-cover w-full h-full ${className}`}
    />
  );
}

const FOLDER_COLORS = [
  "#2563eb",
  "#d97706",
  "#059669",
  "#7c3aed",
  "#db2777",
  "#0891b2",
  "#dc2626",
];

const ACCEPTED_FILE_INPUT =
  "image/*,.pdf,.heic,.heif,.hif,.avif,.tiff,.tif,.bmp,.dib,.webp,.svg,.ico,.cur,.jxl,.jp2,.j2k,.psd,.tga,.raw,.dng,.cr2,.nef,.arw,.jfif,.apng";

export function IdCardDriveView() {
  const { user, activeCompany, role, roleLevel } = useAuth();
  const isManagerOrAbove =
    [
      "SUPER_ADMIN",
      "ADMIN",
      "CEO",
      "CHAIRPERSON",
      "HR",
      "COO",
      "CFO",
      "CTO",
      "CMO",
      "DEPARTMENT_HEAD",
      "MANAGER",
    ].includes(role) || roleLevel >= 30;

  const canModifyFile = (f: IdCardFileRecord) =>
    isManagerOrAbove || (Boolean(f.uploadedById) && f.uploadedById === user?.id);

  // Drive state
  const [driveView, setDriveView] = useState<DriveViewMode>("drive");
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [layoutMode, setLayoutMode] = useState<"grid" | "list">("grid");

  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [allFolders, setAllFolders] = useState<AllFolderSummary[]>([]);
  const [files, setFiles] = useState<IdCardFileRecord[]>([]);
  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string; name: string }>>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [stats, setStats] = useState<DriveStats>({
    totalFiles: 0,
    totalImages: 0,
    totalPdfs: 0,
    totalFolders: 0,
    totalBytes: 0,
    totalScans: 0,
    activeLinks: 0,
  });

  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // Modals
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<FolderRecord | null>(null);
  const [folderNameInput, setFolderNameInput] = useState("");
  const [folderColorInput, setFolderColorInput] = useState("#2563eb");

  const [barcodeFile, setBarcodeFile] = useState<IdCardFileRecord | null>(null);
  const [previewFile, setPreviewFile] = useState<IdCardFileRecord | null>(null);
  const [moveFile, setMoveFile] = useState<IdCardFileRecord | null>(null);
  const [moveTargetFolderId, setMoveTargetFolderId] = useState<string>("");
  const [deleteTarget, setDeleteTarget] = useState<
    { kind: "file"; item: IdCardFileRecord } | { kind: "folder"; item: FolderRecord } | null
  >(null);

  // Upload form state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const [replacingFile, setReplacingFile] = useState(false);
  const [selectedUploadFiles, setSelectedUploadFiles] = useState<File[]>([]);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadHolderName, setUploadHolderName] = useState("");
  const [uploadCardNumber, setUploadCardNumber] = useState("");
  const [uploadDepartment, setUploadDepartment] = useState("");
  const [uploadEmployeeId, setUploadEmployeeId] = useState("");
  const [uploadFolderId, setUploadFolderId] = useState<string>("");
  const [uploadNotes, setUploadNotes] = useState("");
  const [uploading, setUploading] = useState(false);

  // Preview metadata edit state
  const [editTitle, setEditTitle] = useState("");
  const [editHolderName, setEditHolderName] = useState("");
  const [editCardNumber, setEditCardNumber] = useState("");
  const [editDepartment, setEditDepartment] = useState("");
  const [editEmployeeId, setEditEmployeeId] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [savingMeta, setSavingMeta] = useState(false);

  const showToast = useCallback((type: "success" | "error", text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  }, []);

  const fetchDrive = useCallback(
    async (withEmployees = false, showSpinner = true) => {
      try {
        if (showSpinner) setLoading(true);
        const params = new URLSearchParams({
          view: driveView,
          sort: sortMode,
        });
        if (currentFolderId && driveView === "drive") {
          params.set("folderId", currentFolderId);
        }
        if (searchQuery.trim()) {
          params.set("search", searchQuery.trim());
        }
        if (withEmployees) {
          params.set("includeEmployees", "1");
        }

        const res = await fetch(`/api/id-cards?${params.toString()}`);
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json?.error?.message || "Failed to load ID Card Drive");
        }

        setFolders(json.data.folders || []);
        setAllFolders(json.data.allFolders || []);
        setFiles(json.data.files || []);
        setBreadcrumbs(json.data.breadcrumbs || []);
        if (json.data.stats) setStats(json.data.stats);
        if (json.data.employees) setEmployees(json.data.employees);
      } catch (err: unknown) {
        showToast("error", err instanceof Error ? err.message : "Could not load ID Card Drive");
      } finally {
        setLoading(false);
      }
    },
    [driveView, currentFolderId, searchQuery, sortMode, showToast]
  );

  const openPreview = useCallback((file: IdCardFileRecord) => {
    setEditTitle(file.title || "");
    setEditHolderName(file.holderName || "");
    setEditCardNumber(file.cardNumber || "");
    setEditDepartment(file.department || "");
    setEditEmployeeId(file.employeeId || "");
    setEditNotes(file.notes || "");
    setPreviewFile(file);
  }, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      view: driveView,
      sort: sortMode,
    });
    if (currentFolderId && driveView === "drive") {
      params.set("folderId", currentFolderId);
    }
    if (searchQuery.trim()) {
      params.set("search", searchQuery.trim());
    }
    if (employees.length === 0) {
      params.set("includeEmployees", "1");
    }

    fetch(`/api/id-cards?${params.toString()}`)
      .then((r) => r.json())
      .then((json) => {
        if (!active) return;
        if (!json?.success) {
          throw new Error(json?.error?.message || "Failed to load ID Card Drive");
        }
        setFolders(json.data.folders || []);
        setAllFolders(json.data.allFolders || []);
        setFiles(json.data.files || []);
        setBreadcrumbs(json.data.breadcrumbs || []);
        if (json.data.stats) setStats(json.data.stats);
        if (json.data.employees) setEmployees(json.data.employees);
      })
      .catch((err: unknown) => {
        if (active) {
          showToast("error", err instanceof Error ? err.message : "Could not load ID Card Drive");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [driveView, currentFolderId, searchQuery, sortMode, employees.length, showToast]);

  const getShareUrl = (shareToken: string) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return buildShortIdCardUrl(origin, shareToken);
  };

  const handleCopyLink = async (file: IdCardFileRecord) => {
    try {
      await navigator.clipboard.writeText(getShareUrl(file.shareToken));
      setCopiedId(file.id);
      showToast("success", `Copied barcode link for "${file.title}"`);
      setTimeout(() => setCopiedId((prev) => (prev === file.id ? null : prev)), 2000);
    } catch {
      showToast("error", "Clipboard permission denied. Open Barcode Studio to copy manually.");
    }
  };

  const openUploadModalWithFiles = (incoming: File[]) => {
    setSelectedUploadFiles(incoming);
    if (incoming.length === 1) {
      const base = incoming[0].name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
      setUploadTitle(base || incoming[0].name);
    } else {
      setUploadTitle("");
    }
    setUploadHolderName("");
    setUploadCardNumber("");
    setUploadDepartment("");
    setUploadEmployeeId("");
    setUploadFolderId(currentFolderId || "");
    setUploadNotes("");
    setUploadModalOpen(true);
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedUploadFiles.length === 0) {
      showToast("error", "Select at least one image or PDF file.");
      return;
    }

    try {
      setUploading(true);
      const fd = new FormData();
      for (const f of selectedUploadFiles) {
        fd.append("files", f);
      }
      if (uploadFolderId) fd.append("folderId", uploadFolderId);
      if (selectedUploadFiles.length === 1) {
        if (uploadTitle.trim()) fd.append("title", uploadTitle.trim());
        if (uploadHolderName.trim()) fd.append("holderName", uploadHolderName.trim());
        if (uploadCardNumber.trim()) fd.append("cardNumber", uploadCardNumber.trim());
        if (uploadDepartment.trim()) fd.append("department", uploadDepartment.trim());
        if (uploadEmployeeId) fd.append("employeeId", uploadEmployeeId);
        if (uploadNotes.trim()) fd.append("notes", uploadNotes.trim());
      }

      const res = await fetch("/api/id-cards", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error?.message || "Upload failed");
      }

      const count = json.data.uploaded?.length || 0;
      const errCount = json.data.errors?.length || 0;
      showToast(
        errCount > 0 ? "error" : "success",
        errCount > 0
          ? `Uploaded ${count} file(s); ${errCount} failed: ${json.data.errors[0]?.error}`
          : `Uploaded ${count} ID card${count === 1 ? "" : "s"} with barcode link${count === 1 ? "" : "s"} ready!`
      );

      setUploadModalOpen(false);
      setSelectedUploadFiles([]);
      await fetchDrive();
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Failed to upload file(s)");
    } finally {
      setUploading(false);
    }
  };

  const handleDropFiles = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length > 0) {
      openUploadModalWithFiles(dropped);
    }
  };

  const handleSaveFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderNameInput.trim()) return;
    try {
      if (editingFolder) {
        const res = await fetch(`/api/id-cards/folders/${editingFolder.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: folderNameInput.trim(), color: folderColorInput }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json?.error?.message || "Rename failed");
        showToast("success", "Folder updated");
      } else {
        const res = await fetch("/api/id-cards/folders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: folderNameInput.trim(),
            color: folderColorInput,
            parentId: driveView === "drive" ? currentFolderId : null,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json?.error?.message || "Create failed");
        showToast("success", `Folder "${folderNameInput.trim()}" created`);
      }
      setFolderModalOpen(false);
      setEditingFolder(null);
      setFolderNameInput("");
      await fetchDrive();
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Folder action failed");
    }
  };

  const handleToggleStar = async (file: IdCardFileRecord) => {
    try {
      const res = await fetch(`/api/id-cards/${file.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isStarred: !file.isStarred }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json?.error?.message || "Update failed");
      setFiles((prev) => prev.map((f) => (f.id === file.id ? json.data : f)));
      if (previewFile?.id === file.id) setPreviewFile(json.data);
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Could not update star");
    }
  };

  const handleTogglePublicLink = async (file: IdCardFileRecord) => {
    try {
      const res = await fetch(`/api/id-cards/${file.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPublicLinkEnabled: !file.isPublicLinkEnabled }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json?.error?.message || "Update failed");
      setFiles((prev) => prev.map((f) => (f.id === file.id ? json.data : f)));
      setBarcodeFile(json.data);
      if (previewFile?.id === file.id) setPreviewFile(json.data);
      showToast(
        "success",
        json.data.isPublicLinkEnabled ? "Public barcode redirect enabled" : "Public barcode redirect paused"
      );
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Could not toggle link");
    }
  };

  const handleRegenerateToken = async (file: IdCardFileRecord) => {
    try {
      const res = await fetch(`/api/id-cards/${file.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ regenerateToken: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json?.error?.message || "Regenerate failed");
      setFiles((prev) => prev.map((f) => (f.id === file.id ? json.data : f)));
      setBarcodeFile(json.data);
      if (previewFile?.id === file.id) setPreviewFile(json.data);
      showToast("success", "Generated a new barcode redirect link");
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Could not regenerate link");
    }
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!previewFile || !editTitle.trim()) return;
    try {
      setSavingMeta(true);
      const res = await fetch(`/api/id-cards/${previewFile.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: editTitle.trim(),
          holderName: editHolderName.trim() || null,
          cardNumber: editCardNumber.trim() || null,
          department: editDepartment.trim() || null,
          employeeId: editEmployeeId || null,
          notes: editNotes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json?.error?.message || "Save failed");
      setFiles((prev) => prev.map((f) => (f.id === previewFile.id ? json.data : f)));
      setPreviewFile(json.data);
      showToast("success", "ID card details updated");
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Could not save details");
    } finally {
      setSavingMeta(false);
    }
  };

  const handleReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const newFile = e.target.files?.[0];
    e.target.value = "";
    if (!newFile || !previewFile) return;

    try {
      setReplacingFile(true);
      const fd = new FormData();
      fd.append("file", newFile);
      const res = await fetch(`/api/id-cards/${previewFile.id}`, {
        method: "PUT",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error?.message || "Failed to replace file");
      }
      setFiles((prev) => prev.map((f) => (f.id === previewFile.id ? json.data : f)));
      setPreviewFile(json.data);
      showToast("success", "ID card image/PDF updated (barcode link unchanged)");
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Could not replace file");
    } finally {
      setReplacingFile(false);
    }
  };

  const handleMoveFileConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveFile) return;
    try {
      const res = await fetch(`/api/id-cards/${moveFile.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderId: moveTargetFolderId || null }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json?.error?.message || "Move failed");
      setMoveFile(null);
      showToast("success", "Moved ID card to folder");
      await fetchDrive();
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Could not move ID card");
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      if (deleteTarget.kind === "file") {
        const res = await fetch(`/api/id-cards/${deleteTarget.item.id}`, { method: "DELETE" });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json?.error?.message || "Delete failed");
        if (previewFile?.id === deleteTarget.item.id) setPreviewFile(null);
        showToast("success", `Deleted "${deleteTarget.item.title}"`);
      } else {
        const res = await fetch(`/api/id-cards/folders/${deleteTarget.item.id}`, { method: "DELETE" });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json?.error?.message || "Delete failed");
        if (currentFolderId === deleteTarget.item.id) {
          setCurrentFolderId(json.data?.movedToParentId || null);
        }
        showToast("success", `Folder "${deleteTarget.item.name}" removed (files preserved)`);
      }
      setDeleteTarget(null);
      await fetchDrive();
    } catch (err: unknown) {
      showToast("error", err instanceof Error ? err.message : "Delete failed");
    }
  };

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        title="Company ID Card Drive"
        description="Google Drive-style vault for company ID card photos (all image formats) and PDFs. Every uploaded card gets a permanent scannable barcode link that redirects straight to the original file."
        badge={
          <Badge variant="gold" size="sm" className="gap-1">
            <QrCode className="h-3 w-3" />
            <span>Barcode-Ready Vault</span>
          </Badge>
        }
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setEditingFolder(null);
                setFolderNameInput("");
                setFolderColorInput("#2563eb");
                setFolderModalOpen(true);
              }}
            >
              <FolderPlus className="h-4 w-4" />
              <span>New Folder</span>
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => openUploadModalWithFiles([])}
            >
              <UploadCloud className="h-4 w-4" />
              <span>Upload ID Card</span>
            </Button>
          </div>
        }
      />

      {/* Toast Notification */}
      {toast && (
        <div
          className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs font-medium shadow-sm ${
            toast.type === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
          }`}
        >
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)} className="ml-3 opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Google Drive Split Layout */}
      <div
        className="relative grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-5 items-start"
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingOver(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setIsDraggingOver(false);
        }}
        onDrop={handleDropFiles}
      >
        {/* Drag-and-drop full overlay */}
        {isDraggingOver && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-blue-950/75 backdrop-blur-xs border-4 border-dashed border-blue-400 m-4 rounded-2xl"
            onDragOver={(e) => e.preventDefault()}
            onDragLeave={() => setIsDraggingOver(false)}
            onDrop={handleDropFiles}
          >
            <div className="text-center space-y-2 p-8 rounded-xl bg-slate-900/90 border border-blue-500/40 shadow-2xl">
              <UploadCloud className="h-12 w-12 text-blue-400 mx-auto animate-bounce" />
              <p className="text-base font-bold text-white">Drop ID Card Image(s) or PDF(s)</p>
              <p className="text-xs text-slate-300">
                Supports JPG, PNG, WEBP, GIF, BMP, TIFF, AVIF, HEIC, SVG, ICO, RAW & PDF
              </p>
            </div>
          </div>
        )}

        {/* Left Drive Rail */}
        <aside className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1322]/90 p-3.5 space-y-4">
          {/* Google Drive "+ New" Button */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setNewMenuOpen((o) => !o)}
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-blue-500/30 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 text-white py-2.5 px-4 text-xs font-semibold shadow-md shadow-blue-600/20 transition-all cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>New</span>
            </button>
            {newMenuOpen && (
              <div className="absolute left-0 right-0 mt-1.5 z-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] shadow-xl py-1">
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    openUploadModalWithFiles([]);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <UploadCloud className="h-4 w-4 text-blue-500" /> Upload ID Card(s) / PDF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewMenuOpen(false);
                    setEditingFolder(null);
                    setFolderNameInput("");
                    setFolderColorInput("#2563eb");
                    setFolderModalOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <FolderPlus className="h-4 w-4 text-amber-500" /> New Folder
                </button>
              </div>
            )}
          </div>

          {/* Drive Navigation */}
          <nav className="space-y-1">
            {[
              { id: "drive" as const, label: "My ID Drive", icon: HardDrive, count: stats.totalFolders },
              { id: "all" as const, label: "All ID Cards", icon: Sparkles, count: stats.totalFiles },
              { id: "starred" as const, label: "Starred", icon: Star },
              { id: "images" as const, label: "All Images", icon: ImageIcon, count: stats.totalImages },
              { id: "pdfs" as const, label: "PDF Cards", icon: FileCheck2, count: stats.totalPdfs },
            ].map((item) => {
              const Icon = item.icon;
              const active = driveView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setDriveView(item.id);
                    if (item.id !== "drive") setCurrentFolderId(null);
                  }}
                  className={`w-full flex items-center justify-between rounded-lg px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-blue-600/15 text-blue-700 dark:text-blue-300 border border-blue-500/30 font-semibold"
                      : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                  </span>
                  {typeof item.count === "number" && (
                    <span className="text-[10px] font-mono opacity-75">{item.count}</span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Quick Folders */}
          {allFolders.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
              <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Folders
              </p>
              <div className="max-h-48 overflow-y-auto space-y-0.5 pr-1">
                {allFolders.map((folder) => {
                  const selected = driveView === "drive" && currentFolderId === folder.id;
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => {
                        setDriveView("drive");
                        setCurrentFolderId(folder.id);
                      }}
                      className={`w-full flex items-center justify-between rounded-md px-2.5 py-1.5 text-xs transition-colors cursor-pointer ${
                        selected
                          ? "bg-blue-600/10 text-blue-600 dark:text-blue-300 font-semibold"
                          : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60"
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <Folder
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: folder.color || "#2563eb" }}
                        />
                        <span className="truncate">{folder.name}</span>
                      </span>
                      <span className="text-[10px] font-mono opacity-60">{folder.fileCount}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Storage & Scan Metrics */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-500 dark:text-slate-400 font-medium">Company Storage</span>
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                  {formatBytes(stats.totalBytes)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                <div className="rounded bg-white dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-2">
                  <span className="text-[10px] text-slate-400 block">Active Links</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    {stats.activeLinks}/{stats.totalFiles}
                  </span>
                </div>
                <div className="rounded bg-white dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-2">
                  <span className="text-[10px] text-slate-400 block">Barcode Scans</span>
                  <span className="font-bold text-blue-600 dark:text-blue-400">
                    {stats.totalScans}
                  </span>
                </div>
              </div>
            </div>
            <p className="text-[10px] text-slate-400 px-1 leading-relaxed">
              Tip: Drag & drop any image format (JPG, PNG, WEBP, GIF, BMP, TIFF, AVIF, HEIC, SVG, ICO, RAW) or PDF directly onto this panel.
            </p>
          </div>
        </aside>

        {/* Main Drive Workspace */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1322]/90 p-4 sm:p-5 space-y-5 min-h-[540px]">
          {/* Toolbar: Breadcrumbs + Search + Sort + Grid/List */}
          <div className="flex flex-col gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Drive Breadcrumbs */}
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setDriveView("drive");
                    setCurrentFolderId(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <Home className="h-4 w-4 text-blue-500" />
                  <span>
                    {activeCompany?.name ? `${activeCompany.code || activeCompany.name} ID Drive` : "My ID Drive"}
                  </span>
                </button>
                {driveView !== "drive" ? (
                  <>
                    <ChevronRight className="h-4 w-4 text-slate-400" />
                    <span className="capitalize text-blue-600 dark:text-blue-400">{driveView}</span>
                  </>
                ) : (
                  breadcrumbs.map((b) => (
                    <React.Fragment key={b.id}>
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                      <button
                        type="button"
                        onClick={() => setCurrentFolderId(b.id)}
                        className="rounded-md px-2 py-1 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer truncate max-w-[160px]"
                      >
                        {b.name}
                      </button>
                    </React.Fragment>
                  ))
                )}
              </div>

              {/* Layout & Refresh Controls */}
              <div className="flex items-center gap-2">
                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  className="h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-700 dark:text-slate-200"
                  aria-label="Sort files"
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="name">Name (A–Z)</option>
                  <option value="scans">Most Scanned</option>
                  <option value="size">File Size</option>
                </select>
                <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setLayoutMode("grid")}
                    className={`rounded px-2 py-1 text-xs cursor-pointer ${
                      layoutMode === "grid"
                        ? "bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs"
                        : "text-slate-500"
                    }`}
                    title="Grid View"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutMode("list")}
                    className={`rounded px-2 py-1 text-xs cursor-pointer ${
                      layoutMode === "list"
                        ? "bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs"
                        : "text-slate-500"
                    }`}
                    title="List View"
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                </div>
                <Button variant="ghost" size="icon" onClick={() => fetchDrive()} title="Refresh">
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                </Button>
              </div>
            </div>

            {/* Search Input */}
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ID cards by employee name, card number, department, file name, format, or barcode token..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 pl-9 pr-8 py-2 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div className="py-20 text-center text-sm text-slate-400">
              Loading Company ID Card Drive...
            </div>
          ) : folders.length === 0 && files.length === 0 ? (
            <div className="py-16 text-center space-y-3 border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-900/30">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-blue-500/10 text-blue-500">
                <UploadCloud className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-800 dark:text-white">
                  {searchQuery
                    ? "No matching ID cards or folders"
                    : "This ID Card folder is empty"}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Upload ID card photos (JPG, PNG, WEBP, GIF, BMP, TIFF, AVIF, HEIC, SVG, ICO, RAW) or PDFs to get permanent scannable barcode links.
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-2">
                <Button variant="primary" size="sm" onClick={() => openUploadModalWithFiles([])}>
                  <UploadCloud className="h-4 w-4" /> Upload ID Card(s)
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditingFolder(null);
                    setFolderNameInput("");
                    setFolderModalOpen(true);
                  }}
                >
                  <FolderPlus className="h-4 w-4" /> Create Folder
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Folders Section */}
              {folders.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Folders ({folders.length})
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                    {folders.map((folder) => (
                      <div
                        key={folder.id}
                        className="group flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 hover:border-blue-500/40 hover:bg-blue-50/40 dark:hover:bg-slate-800/80 px-3.5 py-2.5 transition-all"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setDriveView("drive");
                            setCurrentFolderId(folder.id);
                          }}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <FolderOpen
                            className="h-5 w-5 shrink-0"
                            style={{ color: folder.color || "#2563eb" }}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {folder.name}
                            </p>
                            <p className="text-[10px] text-slate-400">
                              {folder._count?.files ?? 0} file{(folder._count?.files ?? 0) === 1 ? "" : "s"}
                            </p>
                          </div>
                        </button>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingFolder(folder);
                              setFolderNameInput(folder.name);
                              setFolderColorInput(folder.color || "#2563eb");
                              setFolderModalOpen(true);
                            }}
                            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 cursor-pointer"
                            title="Rename folder"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          {isManagerOrAbove && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget({ kind: "folder", item: folder })}
                              className="p-1 rounded hover:bg-rose-500/15 text-rose-500 cursor-pointer"
                              title="Delete folder"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Files Section */}
              {files.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    ID Card Files ({files.length})
                  </h3>

                  {layoutMode === "grid" ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                      {files.map((file) => {
                        const isCopied = copiedId === file.id;
                        const editable = canModifyFile(file);
                        return (
                          <div
                            key={file.id}
                            className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0f172a]/90 overflow-hidden shadow-xs hover:shadow-md hover:border-blue-500/40 transition-all flex flex-col"
                          >
                            {/* Card Header */}
                            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 dark:border-slate-800/80">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {file.fileKind === "PDF" ? (
                                  <FileText className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                                ) : (
                                  <FileImage className="h-3.5 w-3.5 text-blue-500 shrink-0" />
                                )}
                                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                                  {file.title}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleToggleStar(file)}
                                className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                                title={file.isStarred ? "Remove star" : "Star ID card"}
                              >
                                <Star
                                  className={`h-3.5 w-3.5 ${
                                    file.isStarred
                                      ? "fill-amber-400 text-amber-400"
                                      : "text-slate-400"
                                  }`}
                                />
                              </button>
                            </div>

                            {/* Thumbnail Preview (click to inspect) */}
                            <button
                              type="button"
                              onClick={() => openPreview(file)}
                              className="relative h-40 w-full overflow-hidden bg-slate-100 dark:bg-slate-950 cursor-pointer text-left"
                            >
                              <ThumbnailPreview file={file} />
                              <div className="absolute top-2 left-2 flex items-center gap-1">
                                <span className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider bg-slate-950/75 text-white backdrop-blur-xs">
                                  {file.fileExtension.replace(".", "") || file.fileKind}
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider backdrop-blur-xs ${
                                    file.isPublicLinkEnabled
                                      ? "bg-emerald-600/85 text-white"
                                      : "bg-rose-600/85 text-white"
                                  }`}
                                >
                                  {file.isPublicLinkEnabled ? "Link Live" : "Paused"}
                                </span>
                              </div>
                              <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100">
                                <span className="inline-flex items-center gap-1 rounded-full bg-white/95 text-slate-900 px-3 py-1 text-xs font-semibold shadow">
                                  <Eye className="h-3.5 w-3.5" /> Preview
                                </span>
                              </div>
                            </button>

                            {/* Card Body Metadata */}
                            <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                              <div className="space-y-1">
                                {(file.holderName || file.cardNumber) && (
                                  <p className="text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
                                    {[file.holderName, file.cardNumber].filter(Boolean).join(" • ")}
                                  </p>
                                )}
                                <div className="flex items-center justify-between text-[10px] text-slate-400">
                                  <span>{formatBytes(file.fileSize)}</span>
                                  <span className="inline-flex items-center gap-1 font-mono">
                                    <ScanLine className="h-3 w-3" /> {file.scanCount || 0} scans
                                  </span>
                                </div>
                              </div>

                              {/* Quick Barcode Actions */}
                              <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                                <Button
                                  variant={isCopied ? "primary" : "outline"}
                                  size="xs"
                                  className="flex-1"
                                  onClick={() => handleCopyLink(file)}
                                  title="Copy barcode redirect link"
                                >
                                  {isCopied ? (
                                    <>
                                      <Check className="h-3 w-3" /> Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3" /> Copy Link
                                    </>
                                  )}
                                </Button>
                                <Button
                                  variant="gold"
                                  size="xs"
                                  onClick={() => setBarcodeFile(file)}
                                  title="Open Barcode / QR Studio"
                                >
                                  <QrCode className="h-3.5 w-3.5" />
                                  <span>Barcode</span>
                                </Button>
                                {editable && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMoveFile(file);
                                      setMoveTargetFolderId(file.folderId || "");
                                    }}
                                    className="p-1.5 rounded-md text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                                    title="Move to folder"
                                  >
                                    <FolderInput className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                {editable && (
                                  <button
                                    type="button"
                                    onClick={() => setDeleteTarget({ kind: "file", item: file })}
                                    className="p-1.5 rounded-md text-slate-400 hover:bg-rose-500/15 hover:text-rose-500 cursor-pointer"
                                    title="Delete ID card"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    /* List View (Google Drive Table) */
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left border-collapse table-dense">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800">
                            <th>Name & Cardholder</th>
                            <th>Format</th>
                            <th>Folder</th>
                            <th>Barcode Status</th>
                            <th>Scans</th>
                            <th>Size</th>
                            <th className="text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {files.map((file) => {
                            const isCopied = copiedId === file.id;
                            const editable = canModifyFile(file);
                            return (
                              <tr
                                key={file.id}
                                className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                              >
                                <td>
                                  <div className="flex items-center gap-2.5 min-w-[200px]">
                                    <button
                                      type="button"
                                      onClick={() => handleToggleStar(file)}
                                      className="shrink-0 cursor-pointer"
                                    >
                                      <Star
                                        className={`h-3.5 w-3.5 ${
                                          file.isStarred
                                            ? "fill-amber-400 text-amber-400"
                                            : "text-slate-400"
                                        }`}
                                      />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openPreview(file)}
                                      className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
                                    >
                                      <div className="h-9 w-9 rounded border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0">
                                        <ThumbnailPreview file={file} />
                                      </div>
                                      <div className="min-w-0">
                                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                          {file.title}
                                        </p>
                                        <p className="text-[11px] text-slate-400 truncate">
                                          {[file.holderName, file.cardNumber, file.department]
                                            .filter(Boolean)
                                            .join(" • ") || file.fileName}
                                        </p>
                                      </div>
                                    </button>
                                  </div>
                                </td>
                                <td>
                                  <Badge variant="outline" size="sm">
                                    {file.fileExtension.replace(".", "").toUpperCase()}
                                  </Badge>
                                </td>
                                <td className="text-xs text-slate-500 dark:text-slate-400">
                                  {file.folder?.name || "Root"}
                                </td>
                                <td>
                                  <Badge
                                    variant={file.isPublicLinkEnabled ? "success" : "danger"}
                                    size="sm"
                                    className="gap-1"
                                  >
                                    {file.isPublicLinkEnabled ? (
                                      <>
                                        <ShieldCheck className="h-3 w-3" /> Active
                                      </>
                                    ) : (
                                      <>
                                        <ShieldOff className="h-3 w-3" /> Paused
                                      </>
                                    )}
                                  </Badge>
                                </td>
                                <td className="font-mono text-xs">{file.scanCount || 0}</td>
                                <td className="font-mono text-xs text-slate-500">
                                  {formatBytes(file.fileSize)}
                                </td>
                                <td>
                                  <div className="flex items-center justify-end gap-1.5">
                                    <Button
                                      variant="outline"
                                      size="xs"
                                      onClick={() => handleCopyLink(file)}
                                    >
                                      {isCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                                      <span>{isCopied ? "Copied" : "Link"}</span>
                                    </Button>
                                    <Button
                                      variant="gold"
                                      size="xs"
                                      onClick={() => setBarcodeFile(file)}
                                    >
                                      <QrCode className="h-3 w-3" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="xs"
                                      onClick={() => openPreview(file)}
                                      title="Preview"
                                    >
                                      <Eye className="h-3.5 w-3.5" />
                                    </Button>
                                    {editable && (
                                      <Button
                                        variant="ghost"
                                        size="xs"
                                        onClick={() => setDeleteTarget({ kind: "file", item: file })}
                                        title="Delete"
                                      >
                                        <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                                      </Button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Upload Modal */}
      <Dialog
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        title="Upload ID Card Photo(s) or PDF"
        description="Every uploaded file receives an instant, permanent barcode redirect URL pointing straight to the original file."
        size="lg"
      >
        <form onSubmit={handleUploadSubmit} className="space-y-4">
          <div
            onClick={() => fileInputRef.current?.click()}
            className="rounded-xl border-2 border-dashed border-blue-500/40 bg-blue-500/5 hover:bg-blue-500/10 p-5 text-center cursor-pointer transition-colors"
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPTED_FILE_INPUT}
              className="hidden"
              onChange={(e) => {
                const picked = Array.from(e.target.files || []);
                if (picked.length > 0) {
                  setSelectedUploadFiles(picked);
                  if (picked.length === 1 && !uploadTitle) {
                    setUploadTitle(
                      picked[0].name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim()
                    );
                  }
                }
              }}
            />
            <UploadCloud className="h-8 w-8 text-blue-500 mx-auto mb-2" />
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              {selectedUploadFiles.length > 0
                ? `${selectedUploadFiles.length} file${selectedUploadFiles.length === 1 ? "" : "s"} selected`
                : "Click to select ID card image(s) or PDF(s)"}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Supports all image types (JPG, JPEG, PNG, WEBP, GIF, BMP, TIFF, AVIF, HEIC, SVG, ICO, JXL, JP2, PSD, TGA, RAW) & PDF (max 25 MB each)
            </p>
            {selectedUploadFiles.length > 0 && (
              <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                {selectedUploadFiles.map((f, i) => (
                  <Badge key={i} variant="info" size="sm">
                    {f.name} ({formatBytes(f.size)})
                  </Badge>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block mb-1">
                Target Folder
              </label>
              <select
                value={uploadFolderId}
                onChange={(e) => setUploadFolderId(e.target.value)}
                className="w-full h-9 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs"
              >
                <option value="">My ID Drive (Root)</option>
                {allFolders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            {selectedUploadFiles.length <= 1 && (
              <div>
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block mb-1">
                  ID Card Title
                </label>
                <Input
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="e.g. Atharv Narawade ID Card"
                />
              </div>
            )}
          </div>

          {selectedUploadFiles.length <= 1 && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block mb-1">
                    Cardholder Name (Optional)
                  </label>
                  <Input
                    value={uploadHolderName}
                    onChange={(e) => setUploadHolderName(e.target.value)}
                    placeholder="Full name on ID card"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block mb-1">
                    ID Card / Badge Number (Optional)
                  </label>
                  <Input
                    value={uploadCardNumber}
                    onChange={(e) => setUploadCardNumber(e.target.value)}
                    placeholder="e.g. NFVS-0042"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block mb-1">
                    Department / Label (Optional)
                  </label>
                  <Input
                    value={uploadDepartment}
                    onChange={(e) => setUploadDepartment(e.target.value)}
                    placeholder="e.g. Engineering, Operations"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block mb-1">
                    Link to CRM Employee (Optional)
                  </label>
                  <select
                    value={uploadEmployeeId}
                    onChange={(e) => {
                      const empId = e.target.value;
                      setUploadEmployeeId(empId);
                      const emp = employees.find((x) => x.id === empId);
                      if (emp) {
                        if (!uploadHolderName) setUploadHolderName(`${emp.firstName} ${emp.lastName}`);
                        if (!uploadCardNumber) setUploadCardNumber(emp.employeeNumber);
                        if (!uploadDepartment && emp.departmentName) setUploadDepartment(emp.departmentName);
                      }
                    }}
                    className="w-full h-9 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs"
                  >
                    <option value="">-- Not linked --</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.firstName} {emp.lastName} ({emp.employeeNumber})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block mb-1">
                  Notes (Optional)
                </label>
                <Input
                  value={uploadNotes}
                  onChange={(e) => setUploadNotes(e.target.value)}
                  placeholder="Front/Back scan, validity, etc."
                />
              </div>
            </>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <Button type="button" variant="ghost" size="sm" onClick={() => setUploadModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={uploading}>
              <UploadCloud className="h-4 w-4" />
              <span>
                Upload {selectedUploadFiles.length > 1 ? `${selectedUploadFiles.length} Files` : "ID Card"}
              </span>
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Folder Create / Rename Modal */}
      <Dialog
        open={folderModalOpen}
        onClose={() => setFolderModalOpen(false)}
        title={editingFolder ? "Rename Folder" : "Create New ID Card Folder"}
        size="sm"
      >
        <form onSubmit={handleSaveFolder} className="space-y-4">
          <div>
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block mb-1">
              Folder Name
            </label>
            <Input
              value={folderNameInput}
              onChange={(e) => setFolderNameInput(e.target.value)}
              placeholder="e.g. 2026 Staff ID Cards"
              required
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block mb-1.5">
              Folder Color
            </label>
            <div className="flex items-center gap-2">
              {FOLDER_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setFolderColorInput(color)}
                  className={`h-6 w-6 rounded-full border-2 transition-transform cursor-pointer ${
                    folderColorInput === color ? "scale-110 border-slate-900 dark:border-white" : "border-transparent"
                  }`}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setFolderModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              {editingFolder ? "Save Changes" : "Create Folder"}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Move to Folder Modal */}
      <Dialog
        open={Boolean(moveFile)}
        onClose={() => setMoveFile(null)}
        title="Move ID Card to Folder"
        size="sm"
      >
        <form onSubmit={handleMoveFileConfirm} className="space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Select destination folder for <strong className="text-slate-900 dark:text-white">{moveFile?.title}</strong>:
          </p>
          <select
            value={moveTargetFolderId}
            onChange={(e) => setMoveTargetFolderId(e.target.value)}
            className="w-full h-9 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs"
          >
            <option value="">My ID Drive (Root)</option>
            {allFolders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setMoveFile(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Move Here
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Full Preview & Metadata Inspector Modal */}
      <Dialog
        open={Boolean(previewFile)}
        onClose={() => setPreviewFile(null)}
        title={previewFile?.title || "ID Card Preview"}
        description={previewFile ? `${previewFile.fileName} • ${formatBytes(previewFile.fileSize)} • ${previewFile.mimeType}` : ""}
        size="xl"
      >
        {previewFile && (
          <div className="grid grid-cols-1 md:grid-cols-[1.2fr_1fr] gap-4 max-h-[75vh] overflow-y-auto pr-1">
            {/* Left Original Media Preview */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 overflow-hidden flex flex-col min-h-[320px]">
              {previewFile.fileKind === "PDF" ? (
                <iframe
                  src={`/api/id-cards/${previewFile.id}/file?v=${encodeURIComponent(previewFile.updatedAt)}`}
                  title={previewFile.title}
                  className="w-full h-[420px] border-0"
                />
              ) : (
                <div className="flex-1 flex items-center justify-center p-3">
                  <ThumbnailPreview file={previewFile} className="max-h-[400px] object-contain rounded" />
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="flex items-center gap-3">
                  <a
                    href={`/api/id-cards/${previewFile.id}/file?download=1&v=${encodeURIComponent(previewFile.updatedAt)}`}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <Download className="h-3.5 w-3.5" /> Download Original
                  </a>
                  {canModifyFile(previewFile) && (
                    <>
                      <input
                        ref={replaceInputRef}
                        type="file"
                        accept={ACCEPTED_FILE_INPUT}
                        className="hidden"
                        onChange={handleReplaceFile}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        isLoading={replacingFile}
                        onClick={() => replaceInputRef.current?.click()}
                      >
                        <UploadCloud className="h-3 w-3" /> Replace File
                      </Button>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => window.open(getShareUrl(previewFile.shareToken), "_blank", "noopener,noreferrer")}
                  >
                    <ExternalLink className="h-3 w-3" /> Open Scan Redirect
                  </Button>
                  <Button
                    variant="gold"
                    size="xs"
                    onClick={() => setBarcodeFile(previewFile)}
                  >
                    <QrCode className="h-3 w-3" /> Barcode / QR
                  </Button>
                </div>
              </div>
            </div>

            {/* Right Metadata & Details Editor */}
            <form onSubmit={handleSaveMetadata} className="space-y-3">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-2.5 space-y-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  Barcode Redirect Link
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    readOnly
                    value={getShareUrl(previewFile.shareToken)}
                    className="flex-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] font-mono truncate"
                  />
                  <Button type="button" variant="primary" size="xs" onClick={() => handleCopyLink(previewFile)}>
                    <Copy className="h-3 w-3" />
                  </Button>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-medium text-slate-500 block mb-1">Title</label>
                <Input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  disabled={!canModifyFile(previewFile)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-medium text-slate-500 block mb-1">Cardholder</label>
                  <Input
                    value={editHolderName}
                    onChange={(e) => setEditHolderName(e.target.value)}
                    disabled={!canModifyFile(previewFile)}
                  />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-500 block mb-1">Card Number</label>
                  <Input
                    value={editCardNumber}
                    onChange={(e) => setEditCardNumber(e.target.value)}
                    disabled={!canModifyFile(previewFile)}
                  />
                </div>
              </div>
              <div>
                <label className="text-[11px] font-medium text-slate-500 block mb-1">Department</label>
                <Input
                  value={editDepartment}
                  onChange={(e) => setEditDepartment(e.target.value)}
                  disabled={!canModifyFile(previewFile)}
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-slate-500 block mb-1">Linked Employee</label>
                <select
                  value={editEmployeeId}
                  onChange={(e) => setEditEmployeeId(e.target.value)}
                  disabled={!canModifyFile(previewFile)}
                  className="w-full h-9 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
                >
                  <option value="">-- Not linked --</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.firstName} {emp.lastName} ({emp.employeeNumber})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-medium text-slate-500 block mb-1">Notes</label>
                <Input
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  disabled={!canModifyFile(previewFile)}
                />
              </div>

              {canModifyFile(previewFile) && (
                <div className="flex items-center justify-between pt-2">
                  <Button
                    type="button"
                    variant="danger"
                    size="xs"
                    onClick={() => setDeleteTarget({ kind: "file", item: previewFile })}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </Button>
                  <Button type="submit" variant="primary" size="sm" isLoading={savingMeta}>
                    Save Details
                  </Button>
                </div>
              )}
            </form>
          </div>
        )}
      </Dialog>

      {/* Barcode & QR Code Studio Modal */}
      <BarcodeStudioModal
        file={barcodeFile}
        onClose={() => setBarcodeFile(null)}
        onTogglePublicLink={handleTogglePublicLink}
        onRegenerateToken={handleRegenerateToken}
        canModify={barcodeFile ? canModifyFile(barcodeFile) : false}
      />

      {/* Delete Confirmation */}
      <ConfirmationDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title={deleteTarget?.kind === "folder" ? "Delete Folder?" : "Delete ID Card?"}
        message={
          deleteTarget?.kind === "folder"
            ? `Delete folder "${deleteTarget.item.name}"? All ID cards inside will be safely moved up to the parent folder.`
            : `Permanently delete "${deleteTarget?.item.title}"? Any printed barcodes pointing to this card will stop working.`
        }
        confirmLabel="Delete"
        variant="danger"
      />
    </div>
  );
}
