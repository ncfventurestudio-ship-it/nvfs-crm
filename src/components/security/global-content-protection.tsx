"use client";

import { useEffect } from "react";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], [data-allow-select="true"]'
    )
  );
}

function isExplicitDownloadControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('a[download], a[href*="download=1"], [data-allow-download="true"]')
  );
}

function isExplicitKanbanDraggable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.tagName === "IMG") return false;
  return Boolean(target.closest('[draggable="true"]'));
}

/**
 * Enforces CRM-wide content protection:
 * - Blocks dragging/moving any image, SVG, canvas, or text (except explicit Kanban [draggable="true"] cards).
 * - Blocks text selection/drag outside editable form controls.
 * - Blocks right-click "Save Image As" / "Copy Image" menus outside inputs and explicit download links.
 */
export function GlobalContentProtection() {
  useEffect(() => {
    const handleDragStart = (e: DragEvent) => {
      if (isExplicitKanbanDraggable(e.target)) return;
      e.preventDefault();
    };

    const handleSelectStart = (e: Event) => {
      if (isEditableElement(e.target)) return;
      e.preventDefault();
    };

    const handleContextMenu = (e: MouseEvent) => {
      if (isEditableElement(e.target) || isExplicitDownloadControl(e.target)) return;
      e.preventDefault();
    };

    document.addEventListener("dragstart", handleDragStart, { capture: true });
    document.addEventListener("selectstart", handleSelectStart, { capture: true });
    document.addEventListener("contextmenu", handleContextMenu, { capture: true });

    return () => {
      document.removeEventListener("dragstart", handleDragStart, { capture: true });
      document.removeEventListener("selectstart", handleSelectStart, { capture: true });
      document.removeEventListener("contextmenu", handleContextMenu, { capture: true });
    };
  }, []);

  return null;
}
