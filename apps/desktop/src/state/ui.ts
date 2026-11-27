import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";

// Transient interface state: what is open, what is being hovered, what was just copied.

export type Panel = null | "settings" | "shortcuts" | "about";
export const panel = signal<Panel>(null);
export const settingsTab = signal<string>("general");

export interface TooltipState {
  anchor: DOMRect;
  content: ComponentChildren;
  /** Preferred side of the anchor. */
  side?: "top" | "bottom" | "left";
}
export const tooltip = signal<TooltipState | null>(null);

let tooltipTimer: ReturnType<typeof setTimeout> | undefined;

export function showTooltip(
  el: Element,
  content: ComponentChildren,
  side: TooltipState["side"] = "top",
  delay = 350,
) {
  clearTimeout(tooltipTimer);
  tooltipTimer = setTimeout(
    () => {
      if (el.isConnected) tooltip.value = { anchor: el.getBoundingClientRect(), content, side };
    },
    tooltip.value ? 0 : delay,
  );
}

export function hideTooltip() {
  clearTimeout(tooltipTimer);
  tooltip.value = null;
}

export interface ToastState {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}
export const toast = signal<ToastState | null>(null);
let toastId = 0;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function showToast(text: string, action?: ToastState["action"], ms = 1800) {
  clearTimeout(toastTimer);
  const id = ++toastId;
  toast.value = { id, text, action };
  toastTimer = setTimeout(
    () => {
      if (toast.value?.id === id) toast.value = null;
    },
    action ? Math.max(ms, 6000) : ms,
  );
}

export interface MenuItem {
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  separator?: boolean;
  run?: () => void;
}
export interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
  /** Element to return focus to when the menu closes. */
  origin?: HTMLElement | null;
}
export const menu = signal<MenuState | null>(null);

export function openMenu(at: { x: number; y: number } | Element, items: MenuItem[]) {
  if (at instanceof Element) {
    const rect = at.getBoundingClientRect();
    menu.value = { x: rect.left, y: rect.bottom + 4, items, origin: at as HTMLElement };
  } else menu.value = { ...at, items, origin: document.activeElement as HTMLElement | null };
}

/** Text announced to screen readers (the result of the current line, a copy confirmation). */
export const announcement = signal("");

/** Whether the main window is maximised (Windows draws a different caption icon). */
export const maximized = signal(false);

/** How many live quotes the open sheet uses (drives the footer's price status). */
export const liveCount = signal(0);

/** Lines waiting for the user to choose a source for stock prices. */
export const needsSource = signal(0);

/** Footer summary of the selection or the current block. */
export interface FooterTotal {
  label: string;
  text: string;
  full: string;
  count: number;
}
export const footerTotal = signal<FooterTotal | null>(null);
