export type WorkspaceTabTarget = "monitor" | "studio" | "tags" | "examples";

export type StudioBusEvents = {
  "ma:navigate-tab": { target: WorkspaceTabTarget };
  "ma:active-tab": { target: WorkspaceTabTarget };
  "ma:sim-mode": { simulate: boolean };
  "ma:plc-run": { run: boolean };
  "ma:toggle-nav": { open?: boolean };
  "ma:toggle-toolbar-style": { style?: "compact" | "ribbon" };
  "ma:toggle-limits": { open?: boolean };
};

export function emitStudioEvent<K extends keyof StudioBusEvents>(
  type: K,
  detail: StudioBusEvents[K]
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(type, { detail }));
}

export function onStudioEvent<K extends keyof StudioBusEvents>(
  type: K,
  handler: (detail: StudioBusEvents[K]) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (ev: Event) => {
    handler((ev as CustomEvent<StudioBusEvents[K]>).detail);
  };
  window.addEventListener(type, listener);
  return () => window.removeEventListener(type, listener);
}
