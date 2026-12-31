"use client";

import { useSyncExternalStore } from "react";

const EVENT = "iisor:intro-done";

/** Marks the intro curtain as lifting or gone, once per page load. */
export function markIntroDone() {
  const root = document.documentElement;
  if ("introDone" in root.dataset) return;
  root.dataset.introDone = "";
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

/** True once the page underneath the intro is visible. Always false while rendering on the server. */
export function useIntroDone(): boolean {
  return useSyncExternalStore(subscribe, () => "introDone" in document.documentElement.dataset, () => false);
}
