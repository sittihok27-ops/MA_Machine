import { useEffect, useState, useCallback, useRef } from "react";
import { emitStudioEvent, onStudioEvent } from "../utils/studioBus";

interface RibbonBtnInfo {
  exists: boolean;
  active: boolean;
  disabled: boolean;
  label: string;
}

interface ExtraSimBtn {
  label: string;
  active: boolean;
  disabled: boolean;
}

interface RibbonState {
  isTh: boolean;
  edit: RibbonBtnInfo;
  simulate: RibbonBtnInfo;
  parts: RibbonBtnInfo;
  select: RibbonBtnInfo;
  move: RibbonBtnInfo;
  rotate: RibbonBtnInfo;
  stretch: RibbonBtnInfo;
  snap: RibbonBtnInfo;
  lockX: RibbonBtnInfo;
  lockY: RibbonBtnInfo;
  lockZ: RibbonBtnInfo;
  iso: RibbonBtnInfo;
  top: RibbonBtnInfo;
  front: RibbonBtnInfo;
  group: RibbonBtnInfo;
  ungroup: RibbonBtnInfo;
  focus: RibbonBtnInfo;
  undo: RibbonBtnInfo;
  redo: RibbonBtnInfo;
  selBadge: string;
  simExtras: ExtraSimBtn[];
}

const EMPTY_BTN: RibbonBtnInfo = { exists: false, active: false, disabled: true, label: "" };

const INIT_STATE: RibbonState = {
  isTh: false,
  edit: EMPTY_BTN,
  simulate: EMPTY_BTN,
  parts: EMPTY_BTN,
  select: EMPTY_BTN,
  move: EMPTY_BTN,
  rotate: EMPTY_BTN,
  stretch: EMPTY_BTN,
  snap: EMPTY_BTN,
  lockX: EMPTY_BTN,
  lockY: EMPTY_BTN,
  lockZ: EMPTY_BTN,
  iso: EMPTY_BTN,
  top: EMPTY_BTN,
  front: EMPTY_BTN,
  group: EMPTY_BTN,
  ungroup: EMPTY_BTN,
  focus: EMPTY_BTN,
  undo: EMPTY_BTN,
  redo: EMPTY_BTN,
  selBadge: "",
  simExtras: [],
};

type MatchKey =
  | "edit" | "simulate" | "parts" | "select" | "move" | "rotate" | "stretch"
  | "snap" | "lockX" | "lockY" | "lockZ" | "iso" | "top" | "front"
  | "group" | "ungroup" | "focus" | "undo" | "redo";

const MATCHERS: Record<MatchKey, (txt: string, title: string) => boolean> = {
  edit: (t) => /edit\s*layout|แก้ไขผัง|\(edit\)/i.test(t),
  simulate: (t) => /^simulate$|จำลอง|\(sim\)/i.test(t),
  parts: (t) => /parts\s*\(|คลังชิ้นส่วน|ชิ้นส่วน\s*\(/i.test(t),
  select: (t) => /select\s*\(q\)|เลือก\s*\(q\)/i.test(t),
  move: (t) => /move\s*\(w\)|ย้าย\s*\(w\)/i.test(t),
  rotate: (t) => /rotate\s*\(e\)|หมุน\s*\(e\)/i.test(t),
  stretch: (t) => /stretch\s*\(r\)|ยืด\s*\(r\)/i.test(t),
  snap: (t) => /^snap$|ดูดกริด/i.test(t),
  lockX: (t) => t === "X",
  lockY: (t) => t === "Y",
  lockZ: (t) => t === "Z",
  iso: (t) => /^iso$/i.test(t),
  top: (t) => /^top$/i.test(t),
  front: (t) => /^front$/i.test(t),
  group: (t) => /^group$|^รวมกรุ๊ป$/i.test(t),
  ungroup: (t) => /^ungroup$|^ปลดกรุ๊ป$/i.test(t),
  focus: (t) => /^focus$|โฟกัส/i.test(t),
  undo: (t, ti) => /undo|ย้อนกลับ/i.test(ti) || /^[↶↩↺]$/.test(t),
  redo: (t, ti) => /redo|ทำซ้ำ/i.test(ti) || /^[↷↪↻]$/.test(t),
};

function isActiveBtn(b: HTMLButtonElement): boolean {
  return (
    b.classList.contains("active") ||
    b.classList.contains("primary") ||
    b.getAttribute("aria-pressed") === "true"
  );
}

function readBtnInfo(b: HTMLButtonElement | null): RibbonBtnInfo {
  if (!b) return EMPTY_BTN;
  return {
    exists: true,
    active: isActiveBtn(b),
    disabled: b.disabled,
    label: (b.textContent || "").trim(),
  };
}

/* Crisp 15-16px GX Works3 Industrial Icons */
const IcEdit = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#1d4ed8" strokeWidth="2">
    <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" fill="#dbeafe" />
  </svg>
);
const IcPlay = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="#15803d" stroke="#166534" strokeWidth="1.8">
    <polygon points="6 4 20 12 6 20 6 4" />
  </svg>
);
const IcCursor = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="#e2e8f0" stroke="currentColor" strokeWidth="2">
    <path d="M5 3l14 9-7 1.5L9.5 21 5 3z" />
  </svg>
);
const IcMove = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0369a1" strokeWidth="2.1">
    <path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3" />
  </svg>
);
const IcRotate = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#b45309" strokeWidth="2.1">
    <path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 3v6h-6" />
  </svg>
);
const IcStretch = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#6d28d9" strokeWidth="2">
    <rect x="4" y="4" width="16" height="16" rx="1" /><path d="M9 15l6-6M15 13V9h-4" />
  </svg>
);
const IcSnap = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#b91c1c" strokeWidth="2.1">
    <path d="M6 4v8a6 6 0 0 0 12 0V4" /><path d="M6 8h3M15 8h3" stroke="#334155" />
  </svg>
);
const IcGroup = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0f5ea8" strokeWidth="2">
    <rect x="3" y="3" width="8" height="8" fill="#dbeafe" /><rect x="13" y="13" width="8" height="8" fill="#dbeafe" />
    <path d="M11 7h6v6M7 11v6h6" strokeDasharray="2 2" />
  </svg>
);
const IcUngroup = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <rect x="3" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" />
    <path d="M14 5l5 5M19 5l-5 5" stroke="#b91c1c" />
  </svg>
);
const IcCube = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#0f5ea8" strokeWidth="2">
    <path d="M12 2l9 5v10l-9 5-9-5V7l9-5z" /><path d="M12 22V12M21 7l-9 5-9-5" />
  </svg>
);
const IcFocus = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0284c7" strokeWidth="2.1">
    <circle cx="12" cy="12" r="4" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
  </svg>
);
const IcHome = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M3 11l9-8 9 8" /><path d="M5 10v10h14V10" />
  </svg>
);
const IcCopy = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <rect x="9" y="9" width="11" height="11" rx="1" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
  </svg>
);
const IcPaste = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#b45309" strokeWidth="2">
    <path d="M16 4h2a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2" />
    <rect x="8" y="2" width="8" height="4" rx="1" />
  </svg>
);
const IcRename = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M4 7V5h16v2M12 5v14M9 19h6" />
  </svg>
);
const IcTrash = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#b91c1c" strokeWidth="2">
    <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
  </svg>
);
const IcTag = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0f5ea8" strokeWidth="2">
    <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" fill="#dbeafe" />
    <circle cx="7" cy="7" r="1.5" fill="#0f5ea8" />
  </svg>
);
const IcLimit = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#d97706" strokeWidth="2">
    <path d="M4 19h16M7 19V8l10-3v3M14 13l3 3-3 3" /><circle cx="7" cy="8" r="2" fill="#dc2626" stroke="#991b1b" />
  </svg>
);
const IcMonitor = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#15803d" strokeWidth="2">
    <rect x="2" y="3" width="20" height="14" rx="1" /><path d="M8 21h8M12 17v4" /><path d="M6 12l3-3 3 2 5-5" />
  </svg>
);
const IcPanel = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0f5ea8" strokeWidth="2">
    <rect x="3" y="3" width="18" height="18" rx="1" /><path d="M9 3v18" />
  </svg>
);
const IcUndo = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0369a1" strokeWidth="2.1">
    <path d="M3 7v6h6" /><path d="M21 17a9 9 0 0 0-15-6.7L3 13" />
  </svg>
);
const IcRedo = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#0369a1" strokeWidth="2.1">
    <path d="M21 7v6h-6" /><path d="M3 17a9 9 0 0 1 15-6.7L21 13" />
  </svg>
);

export function StudioRibbon() {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [toolbarStyle, setToolbarStyle] = useState<"compact" | "ribbon">(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem("ma_toolbar_style");
      if (saved === "ribbon" || saved === "compact") return saved;
    }
    return "compact";
  });
  const [ribbonTab, setRibbonTab] = useState<"home" | "sim" | "plc">("home");
  const [st, setSt] = useState<RibbonState>(INIT_STATE);

  useEffect(() => {
    return onStudioEvent("ma:toggle-toolbar-style", ({ style }) => {
      setToolbarStyle((prev) => {
        const next = style || (prev === "compact" ? "ribbon" : "compact");
        window.localStorage.setItem("ma_toolbar_style", next);
        return next;
      });
    });
  }, []);

  const toggleStyle = (next: "compact" | "ribbon") => {
    setToolbarStyle(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("ma_toolbar_style", next);
    }
  };

  const getLegacyBar = useCallback((): HTMLElement | null => {
    const shell = rootRef.current?.closest(".studio3d-shell") || document.querySelector(".studio3d-shell");
    return shell?.querySelector<HTMLElement>(".wb-legacy-subbar") || null;
  }, []);

  const findLegacyBtn = useCallback(
    (key: MatchKey): HTMLButtonElement | null => {
      const bar = getLegacyBar();
      if (!bar) return null;
      const btns = Array.from(bar.querySelectorAll<HTMLButtonElement>("button"));
      return btns.find((b) => MATCHERS[key]((b.textContent || "").trim(), b.title || "")) || null;
    },
    [getLegacyBar]
  );

  const syncFromLegacy = useCallback(() => {
    const bar = getLegacyBar();
    if (!bar) return;
    const btns = Array.from(bar.querySelectorAll<HTMLButtonElement>("button"));
    const used = new Set<HTMLButtonElement>();
    const pick = (k: MatchKey): RibbonBtnInfo => {
      const b = btns.find((x) => MATCHERS[k]((x.textContent || "").trim(), x.title || "")) || null;
      if (b) used.add(b);
      return readBtnInfo(b);
    };

    const edit = pick("edit");
    const simulate = pick("simulate");
    const parts = pick("parts");
    const select = pick("select");
    const move = pick("move");
    const rotate = pick("rotate");
    const stretch = pick("stretch");
    const snap = pick("snap");
    const lockX = pick("lockX");
    const lockY = pick("lockY");
    const lockZ = pick("lockZ");
    const iso = pick("iso");
    const top = pick("top");
    const front = pick("front");
    const group = pick("group");
    const ungroup = pick("ungroup");
    const focus = pick("focus");
    const undo = pick("undo");
    const redo = pick("redo");

    const simExtras: ExtraSimBtn[] = [];
    for (const b of btns) {
      if (used.has(b)) continue;
      const lbl = (b.textContent || "").trim();
      if (!lbl) continue;
      simExtras.push({ label: lbl, active: isActiveBtn(b), disabled: b.disabled });
    }

    const selEl = bar.querySelector<HTMLElement>(".cad-sel-badge");
    const isTh = /[\u0E00-\u0E7F]/.test(edit.label + parts.label + group.label);

    setSt({
      isTh,
      edit,
      simulate,
      parts,
      select,
      move,
      rotate,
      stretch,
      snap,
      lockX,
      lockY,
      lockZ,
      iso,
      top,
      front,
      group,
      ungroup,
      focus,
      undo,
      redo,
      selBadge: selEl ? (selEl.textContent || "").trim() : "",
      simExtras,
    });
  }, [getLegacyBar]);

  useEffect(() => {
    syncFromLegacy();
    const bar = getLegacyBar();
    if (!bar) {
      const t = window.setInterval(() => {
        if (getLegacyBar()) {
          window.clearInterval(t);
          syncFromLegacy();
        }
      }, 150);
      return () => window.clearInterval(t);
    }
    const obs = new MutationObserver(() => syncFromLegacy());
    obs.observe(bar, { childList: true, subtree: true, attributes: true, characterData: true });
    const t = window.setInterval(syncFromLegacy, 400);
    return () => {
      obs.disconnect();
      window.clearInterval(t);
    };
  }, [getLegacyBar, syncFromLegacy]);

  const clickLegacy = (key: MatchKey) => {
    const b = findLegacyBtn(key);
    if (b && !b.disabled) {
      b.click();
      window.setTimeout(syncFromLegacy, 20);
    }
  };

  const clickExtraByLabel = (label: string) => {
    const bar = getLegacyBar();
    if (!bar) return;
    const b = Array.from(bar.querySelectorAll<HTMLButtonElement>("button")).find(
      (x) => (x.textContent || "").trim() === label
    );
    if (b && !b.disabled) {
      b.click();
      window.setTimeout(syncFromLegacy, 20);
    }
  };

  const fireKey = (key: string, ctrlKey = false, shiftKey = false) => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, shiftKey, bubbles: true }));
  };

  const t = (th: string, en: string) => (st.isTh ? th : en);

  /* =====================================================================
     MODE A: GX Works3 Compact Icon Toolbar (Default — slim 34px, zero clutter)
     ===================================================================== */
  if (toolbarStyle === "compact") {
    return (
      <div ref={rootRef} className="gx-toolbar" role="toolbar" aria-label="3D Engineering Toolbar">
        {/* Group 1: Mode & History */}
        <span className="gx-grip" aria-hidden="true" />
        <button
          type="button"
          className={`gx-btn ${st.edit.active ? "active" : ""}`}
          onClick={() => clickLegacy("edit")}
          title={t("โหมดออกแบบ / แก้ไขผัง (Edit Layout)", "Edit Layout Mode")}
        >
          <IcEdit /><span className="gx-kbd">Edit</span>
        </button>
        <button
          type="button"
          className={`gx-btn ${st.simulate.active ? "active-sim" : ""}`}
          onClick={() => clickLegacy("simulate")}
          title={t("เริ่มจำลอง 3D + เชื่อม PLC (Simulate)", "Start 3D Simulation")}
        >
          <IcPlay /><span className="gx-kbd">Sim</span>
        </button>
        {(st.undo.exists || st.redo.exists) && (
          <>
            <span className="gx-sep" />
            <button type="button" className="gx-btn" disabled={st.undo.disabled} onClick={() => clickLegacy("undo")} title="Undo (Ctrl+Z)">
              <IcUndo /><span className="gx-kbd">^Z</span>
            </button>
            <button type="button" className="gx-btn" disabled={st.redo.disabled} onClick={() => clickLegacy("redo")} title="Redo (Ctrl+Y)">
              <IcRedo /><span className="gx-kbd">^Y</span>
            </button>
          </>
        )}

        {/* Group 2: Transform Tools (Edit) OR Live Sim Buttons */}
        <span className="gx-grip" aria-hidden="true" />
        {!st.simulate.active ? (
          <>
            <button
              type="button"
              className={`gx-btn ${st.select.active ? "active" : ""}`}
              onClick={() => clickLegacy("select")}
              title={t("เลือก / ลากคลุมดำ (Q)", "Select / Marquee Box (Q)")}
            >
              <IcCursor /><span className="gx-kbd">Q</span>
            </button>
            <button
              type="button"
              className={`gx-btn ${st.move.active && !st.select.active ? "active" : ""}`}
              onClick={() => clickLegacy("move")}
              title={t("เลื่อนชิ้นส่วน (W)", "Move Tool (W)")}
            >
              <IcMove /><span className="gx-kbd">W</span>
            </button>
            <button
              type="button"
              className={`gx-btn ${st.rotate.active && !st.select.active ? "active" : ""}`}
              onClick={() => clickLegacy("rotate")}
              title={t("หมุนชิ้นส่วน (E)", "Rotate Tool (E)")}
            >
              <IcRotate /><span className="gx-kbd">E</span>
            </button>
            <button
              type="button"
              className={`gx-btn ${st.stretch.active && !st.select.active ? "active" : ""}`}
              onClick={() => clickLegacy("stretch")}
              title={t("ปรับขนาด / ยืด (R)", "Stretch Tool (R)")}
            >
              <IcStretch /><span className="gx-kbd">R</span>
            </button>
            <span className="gx-sep" />
            <button
              type="button"
              className={`gx-btn ${st.snap.active ? "active" : ""}`}
              onClick={() => clickLegacy("snap")}
              title={t("ดูดกริด (Snap)", "Grid Snap")}
            >
              <IcSnap /><span className="gx-kbd">Snap</span>
            </button>
            <div className="gx-axis-grp" title={t("ล็อกแกน X / Y / Z", "Axis Lock X / Y / Z")}>
              <button type="button" className={`wb-axis-btn ax-x ${st.lockX.active ? "active" : ""}`} onClick={() => clickLegacy("lockX")}>X</button>
              <button type="button" className={`wb-axis-btn ax-y ${st.lockY.active ? "active" : ""}`} onClick={() => clickLegacy("lockY")}>Y</button>
              <button type="button" className={`wb-axis-btn ax-z ${st.lockZ.active ? "active" : ""}`} onClick={() => clickLegacy("lockZ")}>Z</button>
            </div>
          </>
        ) : (
          <div className="gx-sim-inline">
            {st.simExtras.map((ex) => (
              <button
                key={ex.label}
                type="button"
                className={`gx-txt-btn ${ex.active ? "active" : ""}`}
                disabled={ex.disabled}
                onClick={() => clickExtraByLabel(ex.label)}
              >
                {ex.label}
              </button>
            ))}
          </div>
        )}

        {/* Group 3: Assembly & Clipboard */}
        <span className="gx-grip" aria-hidden="true" />
        <button type="button" className="gx-btn" disabled={st.group.disabled} onClick={() => clickLegacy("group")} title={t("รวมกรุ๊ป (Ctrl+G)", "Group Selected (Ctrl+G)")}>
          <IcGroup /><span className="gx-kbd">^G</span>
        </button>
        <button type="button" className="gx-btn" disabled={st.ungroup.disabled} onClick={() => clickLegacy("ungroup")} title={t("ปลดกรุ๊ป (Ctrl+Shift+G)", "Ungroup (Ctrl+Shift+G)")}>
          <IcUngroup /><span className="gx-kbd">UnG</span>
        </button>
        <span className="gx-sep" />
        <button type="button" className="gx-btn" onClick={() => fireKey("c", true)} title={t("คัดลอก (Ctrl+C)", "Copy (Ctrl+C)")}>
          <IcCopy /><span className="gx-kbd">^C</span>
        </button>
        <button type="button" className="gx-btn" onClick={() => fireKey("v", true)} title={t("วาง (Ctrl+V)", "Paste (Ctrl+V)")}>
          <IcPaste /><span className="gx-kbd">^V</span>
        </button>
        <button type="button" className="gx-btn" onClick={() => fireKey("F2")} title={t("เปลี่ยนชื่อ (F2)", "Rename (F2)")}>
          <IcRename /><span className="gx-kbd">F2</span>
        </button>
        <button type="button" className="gx-btn gx-btn-danger" onClick={() => fireKey("Delete")} title={t("ลบชิ้นส่วนที่เลือก (Del)", "Delete Selected (Del)")}>
          <IcTrash /><span className="gx-kbd">Del</span>
        </button>

        {/* Group 4: Camera & Explorer */}
        <span className="gx-grip" aria-hidden="true" />
        <button type="button" className={`gx-txt-btn ${st.iso.active ? "active" : ""}`} onClick={() => clickLegacy("iso")} title="Isometric View">Iso</button>
        <button type="button" className={`gx-txt-btn ${st.top.active ? "active" : ""}`} onClick={() => clickLegacy("top")} title="Top View">Top</button>
        <button type="button" className={`gx-txt-btn ${st.front.active ? "active" : ""}`} onClick={() => clickLegacy("front")} title="Front View">Front</button>
        <span className="gx-sep" />
        <button type="button" className="gx-btn" onClick={() => clickLegacy("focus")} title={t("โฟกัสกล้องไปที่ชิ้นงาน (F)", "Focus Selected (F)")}>
          <IcFocus /><span className="gx-kbd">F</span>
        </button>
        <button type="button" className="gx-btn" onClick={() => fireKey("Home")} title={t("รีเซ็ตมุมกล้อง (Home)", "Reset Camera (Home)")}>
          <IcHome /><span className="gx-kbd">Home</span>
        </button>
        <button type="button" className={`gx-btn ${st.parts.active ? "active" : ""}`} onClick={() => clickLegacy("parts")} title={t("เปิด/ปิดแผงคลังชิ้นส่วน", "Toggle Parts Explorer")}>
          <IcPanel /><span className="gx-kbd">Lib</span>
        </button>

        {/* Group 5: PLC Quick Jump */}
        <span className="gx-grip" aria-hidden="true" />
        <button type="button" className="gx-btn" onClick={() => emitStudioEvent("ma:navigate-tab", { target: "tags" })} title={t("ตั้งค่าแท็ก PLC (Tag Config)", "Open Tag Config")}>
          <IcTag /><span className="gx-kbd">Tag</span>
        </button>
        <button type="button" className="gx-btn" onClick={() => emitStudioEvent("ma:navigate-tab", { target: "monitor" })} title={t("ดู Watch Table (Monitor)", "Open Live Monitor")}>
          <IcMonitor /><span className="gx-kbd">Mon</span>
        </button>
        <button type="button" className="gx-btn" onClick={() => emitStudioEvent("ma:toggle-limits", {})} title={t("ลิมิตสวิตช์และโฮมมิ่ง (Limit Switches & Homing)", "Limit Switches & Homing")}>
          <IcLimit /><span className="gx-kbd">Lim</span>
        </button>

        {/* Right Side: Compact Status + Expand to Workbench Ribbon */}
        <div className="gx-right">
          {st.selBadge && <span className="wb-sel-chip">{st.selBadge}</span>}
          <span className={`wb-mode-chip ${st.simulate.active ? "sim" : "edit"}`}>
            {st.simulate.active ? "SIM" : "EDIT"}
          </span>
          <button
            type="button"
            className="gx-mode-toggle"
            onClick={() => toggleStyle("ribbon")}
            title={t("ขยายเป็นแถบ Ribbon (มีชื่อเมนูเต็ม)", "Switch to Expanded Workbench Ribbon")}
          >
            Ribbon ▾
          </button>
        </div>
      </div>
    );
  }

  /* =====================================================================
     MODE B: ICONICS Workbench Expanded Ribbon (Optional toggle)
     ===================================================================== */
  return (
    <div ref={rootRef} className="wb-ribbon">
      <div className="wb-ribbon-tabs">
        <span className="wb-ribbon-brand">3D WORKBENCH</span>
        <button type="button" className={`wb-rtab ${ribbonTab === "home" ? "active" : ""}`} onClick={() => setRibbonTab("home")}>
          {t("หน้าหลัก (Home)", "Home")}
        </button>
        <button type="button" className={`wb-rtab ${ribbonTab === "sim" ? "active" : ""}`} onClick={() => setRibbonTab("sim")}>
          {t("จำลองและทดสอบ (Sim)", "Simulation")}
        </button>
        <button type="button" className={`wb-rtab ${ribbonTab === "plc" ? "active" : ""}`} onClick={() => setRibbonTab("plc")}>
          {t("PLC & มุมมอง", "View & PLC")}
        </button>

        <div className="wb-ribbon-status">
          <span className={`wb-mode-chip ${st.simulate.active ? "sim" : "edit"}`}>
            {st.simulate.active ? t("● SIMULATE", "● SIMULATE") : t("● EDIT", "● EDIT")}
          </span>
          {st.selBadge && <span className="wb-sel-chip">{st.selBadge}</span>}
          <button
            type="button"
            className="gx-mode-toggle"
            onClick={() => toggleStyle("compact")}
            title={t("ยุบเป็นทูลบาร์ไอคอนแบบ GX Works3", "Switch to GX Works3 Compact Icon Toolbar")}
          >
            Toolbar ▴
          </button>
        </div>
      </div>

      <div className="wb-ribbon-body">
        {ribbonTab === "home" && (
          <>
            <div className="wb-group">
              <div className="wb-group-tools">
                <button type="button" className={`wb-btn-lg ${st.edit.active ? "active" : ""}`} onClick={() => clickLegacy("edit")}>
                  <IcEdit /><span>{t("แก้ไขผัง", "Edit")}</span>
                </button>
                <button type="button" className={`wb-btn-lg ${st.simulate.active ? "active-sim" : ""}`} onClick={() => clickLegacy("simulate")}>
                  <IcPlay /><span>{t("ซิม 3D", "Simulate")}</span>
                </button>
                {(st.undo.exists || st.redo.exists) && (
                  <div className="wb-col">
                    <button type="button" className="wb-btn-sm" disabled={st.undo.disabled} onClick={() => clickLegacy("undo")}><IcUndo /><span>Undo</span></button>
                    <button type="button" className="wb-btn-sm" disabled={st.redo.disabled} onClick={() => clickLegacy("redo")}><IcRedo /><span>Redo</span></button>
                  </div>
                )}
              </div>
              <div className="wb-group-label">{t("โหมด", "Mode")}</div>
            </div>

            {!st.simulate.active ? (
              <div className="wb-group">
                <div className="wb-group-tools">
                  <button type="button" className={`wb-btn-lg ${st.select.active ? "active" : ""}`} onClick={() => clickLegacy("select")}>
                    <IcCursor /><span>Select (Q)</span>
                  </button>
                  <div className="wb-col">
                    <button type="button" className={`wb-btn-sm ${st.move.active && !st.select.active ? "active" : ""}`} onClick={() => clickLegacy("move")}><IcMove /><span>Move (W)</span></button>
                    <button type="button" className={`wb-btn-sm ${st.rotate.active && !st.select.active ? "active" : ""}`} onClick={() => clickLegacy("rotate")}><IcRotate /><span>Rotate (E)</span></button>
                    <button type="button" className={`wb-btn-sm ${st.stretch.active && !st.select.active ? "active" : ""}`} onClick={() => clickLegacy("stretch")}><IcStretch /><span>Stretch (R)</span></button>
                  </div>
                  <div className="wb-col">
                    <button type="button" className={`wb-btn-sm ${st.snap.active ? "active" : ""}`} onClick={() => clickLegacy("snap")}><IcSnap /><span>Snap</span></button>
                    <div className="wb-axis-row">
                      <button type="button" className={`wb-axis-btn ax-x ${st.lockX.active ? "active" : ""}`} onClick={() => clickLegacy("lockX")}>X</button>
                      <button type="button" className={`wb-axis-btn ax-y ${st.lockY.active ? "active" : ""}`} onClick={() => clickLegacy("lockY")}>Y</button>
                      <button type="button" className={`wb-axis-btn ax-z ${st.lockZ.active ? "active" : ""}`} onClick={() => clickLegacy("lockZ")}>Z</button>
                    </div>
                  </div>
                </div>
                <div className="wb-group-label">{t("จัดวาง", "Transform")}</div>
              </div>
            ) : (
              <div className="wb-group">
                <div className="wb-group-tools">
                  {st.simExtras.map((ex) => (
                    <button key={ex.label} type="button" className={`wb-btn-sm ${ex.active ? "active" : ""}`} disabled={ex.disabled} onClick={() => clickExtraByLabel(ex.label)}>
                      <span>{ex.label}</span>
                    </button>
                  ))}
                </div>
                <div className="wb-group-label">{t("ซิม", "Simulation")}</div>
              </div>
            )}

            <div className="wb-group">
              <div className="wb-group-tools">
                <div className="wb-col">
                  <button type="button" className="wb-btn-sm" disabled={st.group.disabled} onClick={() => clickLegacy("group")}><IcGroup /><span>Group</span></button>
                  <button type="button" className="wb-btn-sm" disabled={st.ungroup.disabled} onClick={() => clickLegacy("ungroup")}><IcUngroup /><span>Ungroup</span></button>
                </div>
                <div className="wb-col">
                  <button type="button" className="wb-btn-sm" onClick={() => fireKey("c", true)}><IcCopy /><span>Copy</span></button>
                  <button type="button" className="wb-btn-sm" onClick={() => fireKey("v", true)}><IcPaste /><span>Paste</span></button>
                </div>
                <div className="wb-col">
                  <button type="button" className="wb-btn-sm" onClick={() => fireKey("F2")}><IcRename /><span>Rename</span></button>
                  <button type="button" className="wb-btn-sm wb-danger" onClick={() => fireKey("Delete")}><IcTrash /><span>Delete</span></button>
                </div>
              </div>
              <div className="wb-group-label">{t("แก้ไข", "Assembly & Edit")}</div>
            </div>

            <div className="wb-group">
              <div className="wb-group-tools">
                <div className="wb-col">
                  <button type="button" className={`wb-btn-sm ${st.iso.active ? "active" : ""}`} onClick={() => clickLegacy("iso")}><IcCube /><span>Iso</span></button>
                  <button type="button" className={`wb-btn-sm ${st.top.active ? "active" : ""}`} onClick={() => clickLegacy("top")}><IcCube /><span>Top</span></button>
                  <button type="button" className={`wb-btn-sm ${st.front.active ? "active" : ""}`} onClick={() => clickLegacy("front")}><IcCube /><span>Front</span></button>
                </div>
                <div className="wb-col">
                  <button type="button" className="wb-btn-sm" onClick={() => clickLegacy("focus")}><IcFocus /><span>Focus (F)</span></button>
                  <button type="button" className="wb-btn-sm" onClick={() => fireKey("Home")}><IcHome /><span>Reset Cam</span></button>
                  <button type="button" className={`wb-btn-sm ${st.parts.active ? "active" : ""}`} onClick={() => clickLegacy("parts")}><IcPanel /><span>{st.parts.label || "Explorer"}</span></button>
                </div>
              </div>
              <div className="wb-group-label">{t("มุมกล้อง", "Viewport")}</div>
            </div>

            <div className="wb-group">
              <div className="wb-group-tools">
                <button type="button" className="wb-btn-lg" onClick={() => emitStudioEvent("ma:navigate-tab", { target: "tags" })}><IcTag /><span>Tag Config</span></button>
                <button type="button" className="wb-btn-lg" onClick={() => emitStudioEvent("ma:navigate-tab", { target: "monitor" })}><IcMonitor /><span>Monitor</span></button>
                <button type="button" className="wb-btn-lg" onClick={() => emitStudioEvent("ma:toggle-limits", {})}><IcLimit /><span>Limits</span></button>
              </div>
              <div className="wb-group-label">PLC</div>
            </div>
          </>
        )}

        {ribbonTab === "sim" && (
          <div className="wb-group">
            <div className="wb-group-tools">
              <button type="button" className={`wb-btn-lg ${st.simulate.active ? "active-sim" : ""}`} onClick={() => clickLegacy("simulate")}><IcPlay /><span>Start Sim</span></button>
              <button type="button" className={`wb-btn-lg ${st.edit.active ? "active" : ""}`} onClick={() => clickLegacy("edit")}><IcEdit /><span>Edit Mode</span></button>
              {st.simExtras.map((ex) => (
                <button key={ex.label} type="button" className={`wb-btn-sm ${ex.active ? "active" : ""}`} disabled={ex.disabled} onClick={() => clickExtraByLabel(ex.label)}>
                  <span>{ex.label}</span>
                </button>
              ))}
            </div>
            <div className="wb-group-label">{t("ควบคุมการซิม", "Simulation")}</div>
          </div>
        )}

        {ribbonTab === "plc" && (
          <div className="wb-group">
            <div className="wb-group-tools">
              <button type="button" className="wb-btn-lg" onClick={() => emitStudioEvent("ma:navigate-tab", { target: "tags" })}><IcTag /><span>Tag Config</span></button>
              <button type="button" className="wb-btn-lg" onClick={() => emitStudioEvent("ma:navigate-tab", { target: "monitor" })}><IcMonitor /><span>Monitor</span></button>
              <button type="button" className="wb-btn-sm" onClick={() => clickLegacy("focus")}><IcFocus /><span>Focus (F)</span></button>
              <button type="button" className="wb-btn-sm" onClick={() => fireKey("Home")}><IcHome /><span>Reset Cam</span></button>
            </div>
            <div className="wb-group-label">PLC & Camera</div>
          </div>
        )}
      </div>
    </div>
  );
}
