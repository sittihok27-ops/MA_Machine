import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import TrendChart, { type TrendSample } from "./components/TrendChart";
import Machine3DStudio from "./components/Machine3DStudio";
import ProjectModal, { type ExampleProjectItem } from "./components/ProjectModal";
import { DICT, type Lang } from "./i18n";
import { emitStudioEvent, onStudioEvent } from "./utils/studioBus";
import { GxMenuExtras } from "./components/GxMenuExtras";
import { GxNavigationDock } from "./components/GxNavigationDock";

type DataType = "BOOL" | "INT" | "FLOAT" | "STRING";

interface TagItem {
  id: string;
  name: string;
  driver: string;
  address: string;
  data_type: DataType;
  unit: string;
  value: boolean | number | string | null;
  quality: "GOOD" | "BAD" | "UNCERTAIN";
  writable: boolean;
  timestamp: string;
}

interface SnapshotPayload {
  timestamp: string;
  count: number;
  tags: TagItem[];
}

interface LogEntry {
  id: number;
  time: string;
  level: "info" | "ok" | "cmd" | "alm";
  message: string;
}

interface AlarmRecord {
  id: number;
  tagId: string;
  message: string;
  raisedAt: string;
  clearedAt: string | null;
  active: boolean;
  acknowledged: boolean;
}

interface TagFormState {
  id: string;
  name: string;
  driver: string;
  address: string;
  data_type: DataType;
  unit: string;
  writable: boolean;
}

interface PanelVisibility {
  toolbar: boolean;
  explorer: boolean;
  control: boolean;
  console: boolean;
  statusbar: boolean;
}

type ThemeMode = "light" | "dark";
type AccentMode = "steel" | "orange";
type DragTarget = "left" | "right" | "console" | null;
type AppMode = "monitor" | "studio3d" | "config";
type MonitorSubTab = "watch" | "trend" | "alarms";

const API_BASE = "http://127.0.0.1:8000";
const WS_URL = "ws://127.0.0.1:8000/ws/tags";

const DEFAULT_PANELS: PanelVisibility = {
  toolbar: true,
  explorer: false,
  control: true,
  console: false,
  statusbar: true,
};

const EMPTY_FORM: TagFormState = {
  id: "",
  name: "",
  driver: "simulator",
  address: "X0",
  data_type: "BOOL",
  unit: "",
  writable: true,
};

function clockNow(): string {
  return new Date().toLocaleTimeString("en-GB", { hour12: false });
}

function loadSavedPanels(): PanelVisibility {
  try {
    const raw = localStorage.getItem("ma-panels-v7");
    if (!raw) return { ...DEFAULT_PANELS };
    const parsed = JSON.parse(raw);
    return {
      toolbar: typeof parsed.toolbar === "boolean" ? parsed.toolbar : DEFAULT_PANELS.toolbar,
      explorer: typeof parsed.explorer === "boolean" ? parsed.explorer : DEFAULT_PANELS.explorer,
      control: typeof parsed.control === "boolean" ? parsed.control : DEFAULT_PANELS.control,
      console: typeof parsed.console === "boolean" ? parsed.console : DEFAULT_PANELS.console,
      statusbar: typeof parsed.statusbar === "boolean" ? parsed.statusbar : DEFAULT_PANELS.statusbar,
    };
  } catch {
    return { ...DEFAULT_PANELS };
  }
}

/* Crisp 1px Engineering SVG Icons */
function IconCheck() {
  return (
    <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.6">
      <path d="M2.5 8.5 6.2 12.2 13.5 4" />
    </svg>
  );
}

function IconClose() {
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3.5 3.5 12.5 12.5M12.5 3.5 3.5 12.5" />
    </svg>
  );
}

function IconPlay() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor">
      <path d="M4 2.8v10.4L13 8 4 2.8z" />
    </svg>
  );
}

function IconStop() {
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor">
      <rect x="3" y="3" width="10" height="10" rx="1" />
    </svg>
  );
}

function IconPlug() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M6 2v4M10 2v4M4 6h8v2a4 4 0 0 1-8 0V6zM8 12v2.5" />
    </svg>
  );
}

function IconAlert() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M8 2.2 14.2 13H1.8L8 2.2zM8 6.2v3.3M8 11.4v.4" />
    </svg>
  );
}

function IconSun() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <circle cx="8" cy="8" r="3" />
      <path d="M8 1.5v1.8M8 12.7v1.8M1.5 8h1.8M12.7 8h1.8M3.4 3.4l1.3 1.3M11.3 11.3l1.3 1.3M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3" />
    </svg>
  );
}

function IconMoon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M13 9.8A5.4 5.4 0 0 1 6.2 3a5.5 5.5 0 1 0 6.8 6.8z" />
    </svg>
  );
}

function IconFolder() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M1.8 3.5h4.3l1.4 1.5h6.7v7.8H1.8V3.5z" />
    </svg>
  );
}

function IconTable() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="2.5" width="12" height="11" rx="1" />
      <path d="M2 6h12M6.2 6v7.5" />
    </svg>
  );
}

function IconTrend() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M2 13V2.5M2 13h12" />
      <path d="M3.5 10.5 6.5 7 9 9.2 13.5 4" />
    </svg>
  );
}

function IconTag() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M2.2 2.2h5.2l6.2 6.2-5.2 5.2-6.2-6.2V2.2z" />
      <circle cx="5.2" cy="5.2" r="1" fill="currentColor" />
    </svg>
  );
}

function IconPlus() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M8 2.5v11M2.5 8h11" />
    </svg>
  );
}

function IconEdit() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M11.2 2.3 13.7 4.8 5.4 13.1 2.4 13.6 2.9 10.6 11.2 2.3z" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M2.8 4.2h10.4M6 4.2V2.6h4v1.6M4.4 4.2l.6 9.2h6l.6-9.2" />
    </svg>
  );
}

function IconCpu() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="4" y="4" width="8" height="8" rx="1" />
      <path d="M6 1.8V4M10 1.8V4M6 12v2.2M10 12v2.2M1.8 6H4M1.8 10H4M12 6h2.2M12 10h2.2" />
    </svg>
  );
}

function IconCube() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M8 1.8 13.5 5v6L8 14.2 2.5 11V5L8 1.8zM2.5 5 8 8.2 13.5 5M8 8.2v6" />
    </svg>
  );
}

function IconBook() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M2.5 3h4.5a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 0 7 12H2.5V3zM13.5 3H9a1.5 1.5 0 0 0-1.5 1.5v9A1.5 1.5 0 0 1 9 12h4.5V3z" />
    </svg>
  );
}

function MenuCheckItem({
  checked,
  label,
  onToggle,
}: {
  checked: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      className="menu-item"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      <span className="menu-check-left">
        <span className={`menu-check-box ${checked ? "checked" : ""}`}>
          {checked && <IconCheck />}
        </span>
        <span>{label}</span>
      </span>
    </button>
  );
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() =>
    localStorage.getItem("ma-theme") === "light" ? "light" : "light"
  );
  const [accent, setAccent] = useState<AccentMode>(() =>
    localStorage.getItem("ma-accent") === "orange" ? "orange" : "steel"
  );
  const [lang, setLang] = useState<Lang>(() =>
    localStorage.getItem("ma-lang") === "th" ? "th" : "en"
  );
  const [panels, setPanels] = useState<PanelVisibility>(loadSavedPanels);

  /* Clean 3-Mode Workspace State */
  const [appMode, setAppMode] = useState<AppMode>("monitor");

  // ma_bus_app_hook: GXW3/Workbench tab routing, hide top Examples tab, and Run<->Simulate sync
  useEffect(() => {
    // Hide top-bar Examples tab (keep Examples inside File -> Open Example Project...)
    const hideTopExamples = () => {
      const btns = document.querySelectorAll<HTMLButtonElement>(".menubar button, header button");
      btns.forEach((b) => {
        if (b.closest(".menu-dropdown, [role='menu']")) return;
        const txt = (b.textContent || "").trim();
        if (txt === "Examples" || txt === "ตัวอย่าง") {
          b.classList.add("ide-hide-nav-example");
          const prev = b.previousElementSibling as HTMLElement | null;
          if (prev && ((prev.textContent || "").trim() === "|" || prev.className.includes("sep") || prev.className.includes("div"))) {
            prev.classList.add("ide-hide-nav-sep");
          }
        }
      });
    };
    hideTopExamples();
    const tHide = window.setTimeout(hideTopExamples, 150);

    const findRunBtn = (): HTMLButtonElement | null => {
      const direct = document.querySelector<HTMLButtonElement>('[data-ma-run-btn="1"]');
      if (direct) return direct;
      const btns = Array.from(document.querySelectorAll<HTMLButtonElement>(".menubar button, header button"));
      return btns.find((b) => /^(?:▶\s*)?RUN$/i.test((b.textContent || "").trim())) || null;
    };

    const offNav = onStudioEvent("ma:navigate-tab", ({ target }) => {
      if (target === "monitor") setAppMode("monitor");
      if (target === "studio") setAppMode("studio3d");
      if (target === "tags") setAppMode("config");
    });
    const offRun = onStudioEvent("ma:plc-run", ({ run }) => {
      if (!run) return;
      const btn = findRunBtn();
      if (btn && !btn.disabled && !btn.classList.contains("active") && !btn.classList.contains("run-active")) {
        btn.click();
      }
    });
    const onDocClick = (ev: MouseEvent) => {
      const runBtn = findRunBtn();
      const clicked = (ev.target as HTMLElement | null)?.closest("button");
      if (clicked && runBtn && clicked === runBtn) {
        emitStudioEvent("ma:sim-mode", { simulate: true });
      }
    };
    document.addEventListener("click", onDocClick);
    return () => {
      window.clearTimeout(tHide);
      offNav();
      offRun();
      document.removeEventListener("click", onDocClick);
    };
  }, []);

  const [monitorTab, setMonitorTab] = useState<MonitorSubTab>("watch");
  const [simActiveInBg, setSimActiveInBg] = useState<boolean>(false);

  /* v2.0 Native File & Examples Manager State */
  const [projectName, setProjectName] = useState<string>("Line01_Sim.maproj");
  const [projectPath, setProjectPath] = useState<string>("");
  const [isUnsaved, setIsUnsaved] = useState<boolean>(false);
  const [isExample, setIsExample] = useState<boolean>(false);
  const [projectVersion, setProjectVersion] = useState<number>(0);

  const [examplesOpen, setExamplesOpen] = useState<boolean>(false);
  const [examplesList, setExamplesList] = useState<ExampleProjectItem[]>([]);
  const [examplesBusy, setExamplesBusy] = useState<boolean>(false);
  const [examplesError, setExamplesError] = useState<string>("");

  /* v2.3 Mitsubishi FX5U (MC Protocol SLMP 3E) Connection State */
  const [mcModalOpen, setMcModalOpen] = useState<boolean>(false);
  const [mcHost, setMcHost] = useState<string>("192.168.3.250");
  const [mcPort, setMcPort] = useState<number>(5000);
  const [mcPollMs, setMcPollMs] = useState<number>(200);
  const [mcEnabled, setMcEnabled] = useState<boolean>(false);
  const [mcConnected, setMcConnected] = useState<boolean>(false);
  const [mcError, setMcError] = useState<string>("");
  const [mcBusy, setMcBusy] = useState<boolean>(false);

  /* v2.4 OPC UA Client Connection State */
  /* v2.5 OPC UA Tag Browser State */
  const [opcBrowseOpen, setOpcBrowseOpen] = useState(false);
  const [opcBrowseLoading, setOpcBrowseLoading] = useState(false);
  const [opcBrowseError, setOpcBrowseError] = useState("");
  const [opcBrowseQuery, setOpcBrowseQuery] = useState("");
  const [opcHideSys, setOpcHideSys] = useState(true);
  const [opcBrowseNodes, setOpcBrowseNodes] = useState<
    Array<{ node_id: string; name: string; path: string; data_type: string }>
  >([]);

  const openOpcBrowseModal = async () => {
    setOpcBrowseOpen(true);
    setOpcBrowseLoading(true);
    setOpcBrowseError("");
    try {
      const res = await fetch(`${API_BASE}/api/drivers/opcua/browse`);
      const data = await res.json();
      if (!data.ok) {
        setOpcBrowseNodes([]);
        setOpcBrowseError(data.error || "Cannot browse OPC UA nodes");
      } else {
        setOpcBrowseNodes(Array.isArray(data.nodes) ? data.nodes : []);
      }
    } catch {
      setOpcBrowseNodes([]);
      setOpcBrowseError(lang === "th" ? "ติดต่อ Core Engine ไม่ได้" : "Cannot reach Core Engine");
    } finally {
      setOpcBrowseLoading(false);
    }
  };

  const [opcModalOpen, setOpcModalOpen] = useState<boolean>(false);
  const [opcUrl, setOpcUrl] = useState<string>("opc.tcp://127.0.0.1:49320");
  const [opcPollMs, setOpcPollMs] = useState<number>(250);
  const [opcEnabled, setOpcEnabled] = useState<boolean>(false);
  const [opcConnected, setOpcConnected] = useState<boolean>(false);
  const [opcError, setOpcError] = useState<string>("");
  const [opcBusy, setOpcBusy] = useState<boolean>(false);

  const [onlineEnabled, setOnlineEnabled] = useState(true);
  const [connected, setConnected] = useState(false);
  const [tags, setTags] = useState<TagItem[]>([]);
  const [trendBuffer, setTrendBuffer] = useState<TrendSample[]>([]);
  const [selectedTagId, setSelectedTagId] = useState<string>("CONV.SPEED_HZ");
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<string>("--:--:--");
  const [speedInput, setSpeedInput] = useState<string>("35");
  const [quickWriteVal, setQuickWriteVal] = useState<string>("");

  /* Tag Editor States */
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [formMode, setFormMode] = useState<"closed" | "create" | "edit">("closed");
  const [formState, setFormState] = useState<TagFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string>("");
  const [savingTag, setSavingTag] = useState<boolean>(false);

  const [alarms, setAlarms] = useState<AlarmRecord[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([
    {
      id: 1,
      time: clockNow(),
      level: "info",
      message: "MA Machine Studio v2.0 initialized. Context-aware Dynamic I/O Control ready.",
    },
  ]);

  /* Resizable Pane Dimensions */
  const [leftWidth, setLeftWidth] = useState(205);
  const [rightWidth, setRightWidth] = useState(268);
  const [consoleHeight, setConsoleHeight] = useState(120);
  const [dragging, setDragging] = useState<DragTarget>(null);

  const prevOverheatRef = useRef(false);
  const initSpeedRef = useRef(false);
  const idCounterRef = useRef(2);
  const saveStudioRef = useRef<(() => Promise<boolean>) | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const t = DICT[lang];

  const pushLog = useCallback((level: LogEntry["level"], message: string) => {
    const nextId = idCounterRef.current++;
    setLogs((prev) => [{ id: nextId, time: clockNow(), level, message }, ...prev].slice(0, 100));
  }, []);

  const togglePanel = (key: keyof PanelVisibility) => {
    setPanels((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  /* Persist Preferences */
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("ma-theme", theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute("data-accent", accent);
    localStorage.setItem("ma-accent", accent);
  }, [accent]);

  useEffect(() => {
    localStorage.setItem("ma-lang", lang);
  }, [lang]);

  useEffect(() => {
    localStorage.setItem("ma-panels-v7", JSON.stringify(panels));
  }, [panels]);

  /* Fetch Project Metadata */
  useEffect(() => {
    fetch(`${API_BASE}/api/project`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.name) {
          setProjectName(data.name);
          setProjectPath(data.path || "");
          setIsUnsaved(Boolean(data.is_unsaved));
          setIsExample(Boolean(data.is_example));
          pushLog("ok", `Project loaded: ${data.name} (${data.tag_count} tags)`);
        }
      })
      .catch(() => {});
  }, [pushLog]);

  /* Native File Explorer Operations */
  const handleSaveAsDialog = useCallback(async () => {
    setOpenMenu(null);
    try {
      await saveStudioRef.current?.();
      const res = await fetch(`${API_BASE}/api/projects/dialog/save-as`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        pushLog("alm", `SAVE AS FAILED: ${data.detail ?? res.statusText}`);
        return;
      }
      if (data.status === "CANCELLED") return;

      setProjectName(data.name);
      setProjectPath(data.path || "");
      setIsUnsaved(false);
      setIsExample(false);
      pushLog("ok", `PROJECT SAVED AS: ${data.path || data.name}`);
    } catch {
      pushLog("alm", "SAVE AS ERROR: Core Engine unreachable.");
    }
  }, [pushLog]);

  const handleSaveProject = useCallback(async () => {
    setOpenMenu(null);
    if (isUnsaved || isExample) {
      await handleSaveAsDialog();
      return;
    }
    await saveStudioRef.current?.();
  }, [isUnsaved, isExample, handleSaveAsDialog]);

  const handleOpenDialog = useCallback(async () => {
    setOpenMenu(null);
    setExamplesOpen(false);
    try {
      const res = await fetch(`${API_BASE}/api/projects/dialog/open`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        pushLog("alm", `OPEN FAILED: ${data.detail ?? res.statusText}`);
        return;
      }
      if (data.status === "CANCELLED") return;

      setProjectName(data.name);
      setProjectPath(data.path || "");
      setIsUnsaved(false);
      setIsExample(false);
      setTrendBuffer([]);
      setProjectVersion((v) => v + 1);
      pushLog("ok", `PROJECT OPENED: ${data.path || data.name} (${data.tag_count} tags)`);
    } catch {
      pushLog("alm", "OPEN ERROR: Core Engine unreachable.");
    }
  }, [pushLog]);

  const handleNewBlankProject = useCallback(async () => {
    setOpenMenu(null);
    setExamplesOpen(false);
    try {
      const res = await fetch(`${API_BASE}/api/projects/new-blank`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        pushLog("alm", `NEW PROJECT FAILED: ${data.detail ?? res.statusText}`);
        return;
      }
      setProjectName(data.name || "Untitled.maproj");
      setProjectPath("");
      setIsUnsaved(true);
      setIsExample(false);
      setTrendBuffer([]);
      setProjectVersion((v) => v + 1);
      setAppMode("studio3d");
      pushLog("ok", "NEW BLANK PROJECT: Started from scratch (0 parts, 0 tags).");
    } catch {
      pushLog("alm", "NEW PROJECT ERROR: Core Engine unreachable.");
    }
  }, [pushLog]);

  const handleOpenExamplesModal = useCallback(async () => {
    setOpenMenu(null);
    setExamplesError("");
    setExamplesOpen(true);
    try {
      const res = await fetch(`${API_BASE}/api/projects/examples`);
      const data = await res.json();
      if (Array.isArray(data?.examples)) {
        setExamplesList(data.examples);
      }
    } catch {
      setExamplesError(t.errNoCore);
    }
  }, [t.errNoCore]);

  const handleSelectExample = useCallback(
    async (exampleId: string) => {
      setExamplesBusy(true);
      setExamplesError("");
      try {
        const res = await fetch(`${API_BASE}/api/projects/examples/open`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ example_id: exampleId }),
        });
        const data = await res.json();
        if (!res.ok) {
          setExamplesError(data.detail ?? "Cannot load example project.");
          return;
        }
        setProjectName(data.name);
        setProjectPath(data.path || "");
        setIsUnsaved(false);
        setIsExample(true);
        setTrendBuffer([]);
        setProjectVersion((v) => v + 1);
        setExamplesOpen(false);
        setAppMode("studio3d");
        pushLog("ok", `EXAMPLE LOADED: ${data.name} (${data.tag_count} tags)`);
      } catch {
        setExamplesError(t.errNoCore);
      } finally {
        setExamplesBusy(false);
      }
    },
    [pushLog, t.errNoCore]
  );

  const handleExportProject = async () => {
    setOpenMenu(null);
    await saveStudioRef.current?.();
    const link = document.createElement("a");
    link.href = `${API_BASE}/api/projects/export`;
    link.download = projectName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    pushLog("ok", `PROJECT DOWNLOADED: ${projectName}`);
  };

  const handleImportFilePicked = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const res = await fetch(
        `${API_BASE}/api/projects/import?filename=${encodeURIComponent(file.name)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: buf,
        }
      );
      const json = await res.json();
      if (!res.ok) {
        pushLog("alm", `IMPORT FAILED: ${json.detail ?? res.statusText}`);
        return;
      }
      setProjectName(json.name);
      setProjectPath(json.path || "");
      setIsUnsaved(false);
      setIsExample(false);
      setTrendBuffer([]);
      setProjectVersion((v) => v + 1);
      pushLog("ok", `PROJECT IMPORTED: ${json.name} (${json.tag_count} tags)`);
    } catch {
      pushLog("alm", "IMPORT ERROR: Core Engine unreachable.");
    }
  };

  /* Global Ctrl+S and Ctrl+O */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === "s") {
        e.preventDefault();
        handleSaveProject();
      } else if (key === "o") {
        e.preventDefault();
        handleOpenDialog();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSaveProject, handleOpenDialog]);

  useEffect(() => {
    const close = () => setOpenMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  useEffect(() => {
    const found = tags.find((item) => item.id === selectedTagId);
    if (found) {
      setQuickWriteVal(found.value === null ? "" : String(found.value));
    }
  }, [selectedTagId]);

  /* Pane Drag Resizing */
  useEffect(() => {
    if (!dragging) return;

    const onMouseMove = (e: MouseEvent) => {
      if (dragging === "left") {
        setLeftWidth(Math.max(160, Math.min(340, e.clientX)));
      } else if (dragging === "right") {
        setRightWidth(Math.max(230, Math.min(400, window.innerWidth - e.clientX)));
      } else if (dragging === "console") {
        const footerH = panels.statusbar ? 22 : 0;
        const nextH = window.innerHeight - footerH - e.clientY;
        setConsoleHeight(Math.max(70, Math.min(340, nextH)));
      }
    };

    const onMouseUp = () => setDragging(null);

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [dragging, panels.statusbar]);

  /* WebSocket Live Connection */
  useEffect(() => {
    if (!onlineEnabled) {
      setConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let timer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      ws = new WebSocket(WS_URL);

      ws.onopen = () => {
        setConnected(true);
        pushLog("ok", "Online monitor established: ws://127.0.0.1:8000/ws/tags (Instant Sync)");
      };

      ws.onmessage = (event) => {
        try {
          const data: SnapshotPayload = JSON.parse(event.data);
          const nowStr = clockNow();
          setTags(data.tags);
          setLastSync(nowStr);

          const numericValues: Record<string, number> = {};
          for (const item of data.tags) {
            if ((item.data_type === "FLOAT" || item.data_type === "INT") && typeof item.value === "number") {
              numericValues[item.id] = item.value;
            }
          }
          setTrendBuffer((prev) => [
            ...prev.slice(-239),
            { time: nowStr, epochMs: Date.now(), values: numericValues },
          ]);

          const speedTag = data.tags.find((item) => item.id === "CONV.SPEED_HZ");
          if (speedTag && !initSpeedRef.current && speedTag.value !== null) {
            setSpeedInput(String(speedTag.value));
            initSpeedRef.current = true;
          }

          const overheatTag = data.tags.find((item) => item.id === "ALM.OVERHEAT");
          const tempTag = data.tags.find((item) => item.id === "MOTOR.TEMP_C");
          const isOverheat = Boolean(overheatTag?.value);

          if (isOverheat && !prevOverheatRef.current) {
            const tempVal = Number(tempTag?.value ?? 0).toFixed(2);
            pushLog("alm", `ALARM RAISED [ALM.OVERHEAT]: Motor temperature ${tempVal} °C >= 75.0 °C`);
            const nextAlarmId = idCounterRef.current++;
            setAlarms((prev) => [
              {
                id: nextAlarmId,
                tagId: "ALM.OVERHEAT",
                message: `Motor temperature exceeded 75.0 °C (${tempVal} °C)`,
                raisedAt: nowStr,
                clearedAt: null,
                active: true,
                acknowledged: false,
              },
              ...prev,
            ]);
          } else if (!isOverheat && prevOverheatRef.current) {
            pushLog("ok", "ALARM CLEARED [ALM.OVERHEAT]: Motor temperature returned to safe range.");
            setAlarms((prev) =>
              prev.map((a) =>
                a.tagId === "ALM.OVERHEAT" && a.active
                  ? { ...a, active: false, clearedAt: nowStr }
                  : a
              )
            );
          }

          prevOverheatRef.current = isOverheat;
        } catch {
          // Ignore malformed packet
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!disposed) {
          pushLog("alm", "Connection lost with MA Core Engine. Retrying in 2s...");
          timer = window.setTimeout(connect, 2000);
        }
      };

      ws.onerror = () => ws?.close();
    };

    connect();

    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
      ws?.close();
    };
  }, [onlineEnabled, pushLog]);

  const openMcModal = async () => {
    setOpenMenu(null);
    setMcModalOpen(true);
    try {
      const res = await fetch(`${API_BASE}/api/drivers/mc`);
      const d = await res.json();
      if (d) {
        setMcHost(d.host || "192.168.3.250");
        setMcPort(Number(d.port) || 5000);
        setMcPollMs(Number(d.poll_ms) || 200);
        setMcEnabled(Boolean(d.enabled));
        setMcConnected(Boolean(d.connected));
        setMcError(d.last_error || "");
      }
    } catch {
      setMcError("Core Engine unreachable.");
    }
  };

  const applyMcConfig = async (enableFlag: boolean) => {
    setMcBusy(true);
    setMcError("");
    try {
      const res = await fetch(`${API_BASE}/api/drivers/mc/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: mcHost,
          port: mcPort,
          enabled: enableFlag,
          poll_ms: mcPollMs,
        }),
      });
      const d = await res.json();
      setMcEnabled(Boolean(d.enabled));
      setMcConnected(Boolean(d.connected));
      setMcError(d.last_error || "");
      pushLog(
        d.connected ? "ok" : enableFlag ? "alm" : "info",
        d.connected
          ? `FX5U MC CONNECTED: ${d.host}:${d.port}`
          : enableFlag
          ? `FX5U MC FAILED: ${d.last_error || "No response"}`
          : "FX5U MC Driver disconnected."
      );
    } catch {
      setMcError("Core Engine unreachable.");
    } finally {
      setMcBusy(false);
    }
  };

  const openOpcModal = async () => {
    setOpenMenu(null);
    setOpcModalOpen(true);
    try {
      const res = await fetch(`${API_BASE}/api/drivers/opcua`);
      const d = await res.json();
      if (d) {
        setOpcUrl(d.endpoint_url || "opc.tcp://127.0.0.1:49320");
        setOpcPollMs(Number(d.poll_ms) || 250);
        setOpcEnabled(Boolean(d.enabled));
        setOpcConnected(Boolean(d.connected));
        setOpcError(d.last_error || "");
      }
    } catch {
      setOpcError("Core Engine unreachable.");
    }
  };

  const applyOpcConfig = async (enableFlag: boolean) => {
    setOpcBusy(true);
    setOpcError("");
    try {
      const res = await fetch(`${API_BASE}/api/drivers/opcua/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint_url: opcUrl,
          enabled: enableFlag,
          poll_ms: opcPollMs,
        }),
      });
      const d = await res.json();
      setOpcEnabled(Boolean(d.enabled));
      setOpcConnected(Boolean(d.connected));
      setOpcError(d.last_error || "");
      pushLog(
        d.connected ? "ok" : enableFlag ? "alm" : "info",
        d.connected
          ? `OPC UA CONNECTED: ${d.endpoint_url}`
          : enableFlag
          ? `OPC UA FAILED: ${d.last_error || "No response"}`
          : "OPC UA Client disconnected."
      );
    } catch {
      setOpcError("Core Engine unreachable.");
    } finally {
      setOpcBusy(false);
    }
  };

  const writeTag = async (tagId: string, value: boolean | number | string) => {
    try {
      const res = await fetch(`${API_BASE}/api/tags/${encodeURIComponent(tagId)}/write`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });
      const raw = await res.text();
      let detail = res.statusText;
      try {
        const json = JSON.parse(raw);
        detail = json.detail ?? detail;
      } catch {
        if (raw) detail = raw.slice(0, 140);
      }
      if (!res.ok) {
        pushLog("alm", `WRITE REJECTED [${tagId}] (${res.status}): ${detail}`);
        return;
      }
      pushLog("cmd", `WRITE [${tagId}] = ${String(value)}`);
    } catch {
      pushLog("alm", `WRITE ERROR [${tagId}]: Core Engine unreachable.`);
    }
  };

  /* Tag Editor CRUD Handlers */
  const openCreateForm = () => {
    setAppMode("config");
    setFormError("");
    setFormState({ ...EMPTY_FORM });
    setFormMode("create");
  };

  const openEditForm = (tag: TagItem) => {
    setFormError("");
    setFormState({
      id: tag.id,
      name: tag.name,
      driver: tag.driver,
      address: tag.address,
      data_type: tag.data_type,
      unit: tag.unit,
      writable: tag.writable,
    });
    setFormMode("edit");
  };

  const handleSaveTag = async (e: FormEvent) => {
    e.preventDefault();
    setFormError("");

    const cleanId = formState.id.trim().toUpperCase();
    const cleanAddr = formState.address.trim();
    if (!cleanId || !cleanAddr) {
      setFormError(t.errRequired);
      return;
    }

    setSavingTag(true);
    try {
      const isCreate = formMode === "create";
      const url = isCreate
        ? `${API_BASE}/api/tags`
        : `${API_BASE}/api/tags/${encodeURIComponent(formState.id)}`;
      const method = isCreate ? "POST" : "PUT";

      const payload = isCreate
        ? {
            id: cleanId,
            name: formState.name.trim() || cleanId,
            driver: formState.driver,
            address: cleanAddr,
            data_type: formState.data_type,
            unit: formState.unit.trim(),
            writable: formState.writable,
          }
        : {
            name: formState.name.trim() || formState.id,
            driver: formState.driver,
            address: cleanAddr,
            data_type: formState.data_type,
            unit: formState.unit.trim(),
            writable: formState.writable,
          };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setFormError(json.detail ?? t.errSaveFail);
        return;
      }

      pushLog(
        "ok",
        isCreate
          ? `TAG CREATED [${cleanId}] saved to ${projectName}`
          : `TAG UPDATED [${formState.id}] saved to ${projectName}`
      );
      setSelectedTagId(cleanId);
      setFormMode("closed");
    } catch {
      setFormError(t.errNoCore);
    } finally {
      setSavingTag(false);
    }
  };

  const handleDeleteTag = async (tag: TagItem) => {
    if (!window.confirm(t.confirmDelete(tag.id, projectName))) return;
    try {
      const res = await fetch(`${API_BASE}/api/tags/${encodeURIComponent(tag.id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        pushLog("alm", `DELETE FAILED [${tag.id}]: ${json.detail ?? res.statusText}`);
        return;
      }
      pushLog("cmd", `TAG DELETED [${tag.id}] removed from ${projectName}`);
      if (formMode === "edit" && formState.id === tag.id) {
        setFormMode("closed");
      }
    } catch {
      pushLog("alm", `DELETE ERROR [${tag.id}]: Core Engine unreachable.`);
    }
  };

  const toggleOnline = () => {
    setOnlineEnabled((prev) => {
      const next = !prev;
      pushLog("info", next ? "Switched to ONLINE monitor mode." : "Switched to OFFLINE mode.");
      return next;
    });
  };

  const ackAlarm = (id: number) => {
    setAlarms((prev) => prev.map((a) => (a.id === id ? { ...a, acknowledged: true } : a)));
    pushLog("info", `Alarm #${id} acknowledged by operator.`);
  };

  const ackAllAlarms = () => {
    setAlarms((prev) => prev.map((a) => ({ ...a, acknowledged: true })));
    pushLog("info", "All alarms acknowledged.");
  };

  const getTag = (id: string) => tags.find((item) => item.id === id);

  /* Detect which legacy/example tags exist so blank/custom projects stay 100% clean */
  const hasSysRun = Boolean(getTag("SYS.RUN_CMD"));
  const hasConvSpeed = Boolean(getTag("CONV.SPEED_HZ"));
  const hasMotorTemp = Boolean(getTag("MOTOR.TEMP_C"));
  const hasVisionQc = Boolean(getTag("QC.OK_COUNT") || getTag("QC.NG_COUNT"));

  const isRunning = Boolean(getTag("SYS.RUN_CMD")?.value);
  const currentSpeed = Number(getTag("CONV.SPEED_HZ")?.value ?? 0);
  const motorTemp = Number(getTag("MOTOR.TEMP_C")?.value ?? 0);
  const okCount = Number(getTag("QC.OK_COUNT")?.value ?? 0);
  const ngCount = Number(getTag("QC.NG_COUNT")?.value ?? 0);
  const isOverheat = Boolean(getTag("ALM.OVERHEAT")?.value);
  const selectedTag = getTag(selectedTagId) ?? tags[0] ?? null;

  const totalCount = okCount + ngCount;
  const yieldPct = totalCount > 0 ? ((okCount / totalCount) * 100).toFixed(1) : "100.0";
  const tempPercent = Math.min(100, Math.max(0, (motorTemp / 90) * 100));
  const limitTickPercent = (75 / 90) * 100;
  const tempColor =
    motorTemp >= 75
      ? "var(--status-alm)"
      : motorTemp >= 60
      ? "var(--status-warn)"
      : "var(--status-run)";

  const unackedCount = alarms.filter((a) => !a.acknowledged || a.active).length;
  const numericTags = tags.filter((item) => item.data_type === "FLOAT" || item.data_type === "INT");
  const customBoolTags = tags.filter((item) => item.data_type === "BOOL" && item.writable);

  const filteredTags = tags.filter((item) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      item.id.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.address.toLowerCase().includes(q) ||
      item.driver.toLowerCase().includes(q)
    );
  });

  const projectDisplayLabel = isUnsaved
    ? `${projectName} *`
    : isExample
    ? `${projectName} [EXAMPLE]`
    : projectName;

  /* Context-aware Right Panel: Auto-hide during 3D EDIT & Tag Config so viewport stays spacious! */
  const showRightControlPanel =
    panels.control && (appMode === "monitor" || (appMode === "studio3d" && simActiveInBg));

  return (
    <div className="ide-shell">
      <input
        ref={importInputRef}
        type="file"
        accept=".maproj,.ma"
        style={{ display: "none" }}
        onChange={handleImportFilePicked}
      />

      <ProjectModal
        open={examplesOpen}
        lang={lang}
        examples={examplesList}
        busy={examplesBusy}
        error={examplesError}
        onClose={() => setExamplesOpen(false)}
        onSelectExample={handleSelectExample}
        onNewBlank={handleNewBlankProject}
        onBrowseDisk={handleOpenDialog}
      />

      {/* v2.3 Mitsubishi FX5U MC Protocol (SLMP 3E) Modal */}
      {mcModalOpen && (
        <div className="proj-modal-backdrop" onClick={() => setMcModalOpen(false)}>
          <div className="proj-modal" onClick={(e) => e.stopPropagation()}>
            <div className="proj-modal-head">
              <span>
                {lang === "th"
                  ? "เชื่อมต่อ PLC Mitsubishi FX5U (MC Protocol 3E)"
                  : "Mitsubishi FX5U PLC (SLMP / MC Protocol 3E)"}
              </span>
              <button className="pane-close-btn" onClick={() => setMcModalOpen(false)}>
                ×
              </button>
            </div>
            <div className="proj-modal-body">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  {lang === "th" ? "สถานะการเชื่อมต่อ" : "Connection Status"}
                </span>
                <span className={`state-chip mono ${mcConnected ? "state-on" : "state-off"}`}>
                  <span className="led" />
                  {mcConnected ? "PLC ONLINE" : mcEnabled ? "RETRYING..." : "DISCONNECTED"}
                </span>
              </div>

              <div className="bhv-grid-2">
                <div className="form-field">
                  <label>PLC IP Address</label>
                  <input
                    className="eng-input mono"
                    value={mcHost}
                    onChange={(e) => setMcHost(e.target.value)}
                    placeholder="192.168.3.250"
                  />
                </div>
                <div className="form-field">
                  <label>SLMP Port (TCP)</label>
                  <input
                    className="eng-input mono"
                    type="number"
                    value={mcPort}
                    onChange={(e) => setMcPort(Number(e.target.value) || 5000)}
                  />
                </div>
              </div>

              <div className="form-field">
                <label>{lang === "th" ? "รอบสแกน (ms)" : "Scan Interval (ms)"}</label>
                <input
                  className="eng-input mono"
                  type="number"
                  min={50}
                  max={5000}
                  step={50}
                  value={mcPollMs}
                  onChange={(e) => setMcPollMs(Number(e.target.value) || 200)}
                />
              </div>

              <div style={{ fontSize: 10.5, color: "var(--text-muted)", lineHeight: 1.45 }}>
                {lang === "th"
                  ? "* ตั้งค่า Tag ในหน้า 'ตั้งค่า Tag' ให้ Driver = mitsubishi_mc และ Address เช่น X0, Y0, M0, D100 (ใน GX Works3 เปิด SLMP Binary Mode พอร์ต 5000)"
                  : "* Set Tag Driver = mitsubishi_mc with FX5U addresses (X0, Y0, M0, D100). Enable SLMP Binary on TCP port 5000 in GX Works3."}
              </div>

              {mcError && <div className="form-error mono">{mcError}</div>}

              <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    className="eng-btn sm run-active"
                    disabled={mcBusy}
                    onClick={() => applyMcConfig(true)}
                  >
                    {mcBusy ? "..." : lang === "th" ? "เชื่อมต่อ PLC" : "Connect PLC"}
                  </button>
                  <button
                    className="eng-btn sm stop-active"
                    disabled={mcBusy || !mcEnabled}
                    onClick={() => applyMcConfig(false)}
                  >
                    {lang === "th" ? "ตัดการเชื่อมต่อ" : "Disconnect"}
                  </button>
                </div>
                <button className="eng-btn sm" onClick={() => setMcModalOpen(false)}>
                  {lang === "th" ? "ปิด" : "Close"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* v2.5 OPC UA Tag Browser Modal */}
      {opcBrowseOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.68)",
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onClick={() => setOpcBrowseOpen(false)}
        >
          <div
            style={{
              width: "min(620px, 92vw)",
              maxHeight: "80vh",
              background: "#0f172a",
              border: "1px solid #334155",
              borderRadius: 10,
              padding: 16,
              display: "flex",
              flexDirection: "column",
              gap: 10,
              color: "#e2e8f0",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ fontSize: 15 }}>
                {lang === "th" ? "เลือก Tag จาก OPC UA Server" : "OPC UA Tag Browser"}
              </strong>
              <button
                type="button"
                className="eng-btn"
                style={{ padding: "4px 10px" }}
                onClick={() => setOpcBrowseOpen(false)}
              >
                ✕
              </button>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="eng-input mono"
                style={{ flex: 1 }}
                placeholder={lang === "th" ? "ค้นหา เช่น Device2, X0, M0..." : "Search e.g. Device2, X0, M0..."}
                value={opcBrowseQuery}
                onChange={(e) => setOpcBrowseQuery(e.target.value)}
              />
              <button
                type="button"
                className="eng-btn"
                disabled={opcBrowseLoading}
                onClick={openOpcBrowseModal}
              >
                {opcBrowseLoading ? "..." : lang === "th" ? "รีเฟรช" : "Refresh"}
              </button>
            </div>

            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#94a3b8", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={opcHideSys}
                onChange={(e) => setOpcHideSys(e.target.checked)}
              />
              {lang === "th" ? "ซ่อน System Tag (พวก $ และ SYSTEM)" : "Hide System Tags ($ / SYSTEM)"}
            </label>

            {opcBrowseError && (
              <div style={{ color: "#f87171", fontSize: 13 }}>{opcBrowseError}</div>
            )}

            <div style={{ overflowY: "auto", flex: 1, border: "1px solid #1e293b", borderRadius: 6 }}>
              {opcBrowseLoading ? (
                <div style={{ padding: 16, textAlign: "center", color: "#94a3b8" }}>
                  {lang === "th" ? "กำลังสแกน Tag จาก OPC UA..." : "Scanning OPC UA nodes..."}
                </div>
              ) : (
                (() => {
                  const q = opcBrowseQuery.trim().toLowerCase();
                  const filtered = opcBrowseNodes
                    .filter((n) => {
                      if (
                        opcHideSys &&
                        (n.name.startsWith("$") ||
                          n.path.includes(".$") ||
                          n.path.toUpperCase().startsWith("SYSTEM."))
                      ) {
                        return false;
                      }
                      return (
                        !q ||
                        n.path.toLowerCase().includes(q) ||
                        n.node_id.toLowerCase().includes(q)
                      );
                    })
                    .sort((a, b) => a.path.localeCompare(b.path));
                  if (filtered.length === 0) {
                    return (
                      <div style={{ padding: 16, textAlign: "center", color: "#94a3b8", fontSize: 13 }}>
                        {lang === "th" ? "ไม่พบรายการ Tag" : "No tags found"}
                      </div>
                    );
                  }
                  return filtered.map((n) => (
                    <div
                      key={n.node_id}
                      onClick={() => {
                        setFormState((prev: any) => ({
                          ...prev,
                          address: n.node_id,
                          data_type: ["BOOL", "INT", "FLOAT", "STRING"].includes(n.data_type)
                            ? (n.data_type as any)
                            : prev.data_type,
                        }));
                        setOpcBrowseOpen(false);
                      }}
                      style={{
                        padding: "8px 12px",
                        borderBottom: "1px solid #1e293b",
                        cursor: "pointer",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{n.path}</div>
                        <div className="mono" style={{ fontSize: 11, color: "#94a3b8" }}>
                          {n.node_id}
                        </div>
                      </div>
                      <span
                        className="mono"
                        style={{
                          fontSize: 11,
                          padding: "2px 6px",
                          borderRadius: 4,
                          background: "#1e293b",
                          color: "#38bdf8",
                        }}
                      >
                        {n.data_type}
                      </span>
                    </div>
                  ));
                })()
              )}
            </div>
          </div>
        </div>
      )}

      {/* v2.4 OPC UA Client Modal */}
      {opcModalOpen && (
        <div className="proj-modal-backdrop" onClick={() => setOpcModalOpen(false)}>
          <div className="proj-modal" onClick={(e) => e.stopPropagation()}>
            <div className="proj-modal-head">
              <span>
                {lang === "th"
                  ? "เชื่อมต่อ OPC UA Server (DeviceXPlorer / PLC ทุกยี่ห้อ)"
                  : "OPC UA Client (DeviceXPlorer / Universal PLC)"}
              </span>
              <button className="pane-close-btn" onClick={() => setOpcModalOpen(false)}>
                ×
              </button>
            </div>
            <div className="proj-modal-body">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  {lang === "th" ? "สถานะการเชื่อมต่อ" : "Connection Status"}
                </span>
                <span className={`state-chip mono ${opcConnected ? "state-on" : "state-off"}`}>
                  <span className="led" />
                  {opcConnected ? "OPC UA ONLINE" : opcEnabled ? "RETRYING..." : "DISCONNECTED"}
                </span>
              </div>

              <div className="form-field">
                <label>OPC UA Endpoint URL</label>
                <input
                  className="eng-input mono"
                  value={opcUrl}
                  onChange={(e) => setOpcUrl(e.target.value)}
                  placeholder="opc.tcp://127.0.0.1:49320"
                />
              </div>

              <div className="form-field">
                <label>{lang === "th" ? "รอบสแกน (ms)" : "Scan Interval (ms)"}</label>
                <input
                  className="eng-input mono"
                  type="number"
                  min={100}
                  max={5000}
                  step={50}
                  value={opcPollMs}
                  onChange={(e) => setOpcPollMs(Number(e.target.value) || 250)}
                />
              </div>

              <div style={{ fontSize: 10.5, color: "var(--text-muted)", lineHeight: 1.45 }}>
                {lang === "th"
                  ? "* ในหน้า 'ตั้งค่า Tag' เลือก Driver = opcua แล้วใส่ Node ID ในช่อง Address (เช่น ns=2;s=DEV1.X0 จาก DeviceXPlorer OPC Server 7)"
                  : "* Set Tag Driver = opcua and put the OPC UA Node ID in Address (e.g. ns=2;s=DEV1.X0)."}
              </div>

              {opcError && <div className="form-error mono">{opcError}</div>}

              <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    className="eng-btn sm run-active"
                    disabled={opcBusy}
                    onClick={() => applyOpcConfig(true)}
                  >
                    {opcBusy ? "..." : lang === "th" ? "เชื่อมต่อ OPC UA" : "Connect OPC UA"}
                  </button>
                  <button
                    className="eng-btn sm stop-active"
                    disabled={opcBusy || !opcEnabled}
                    onClick={() => applyOpcConfig(false)}
                  >
                    {lang === "th" ? "ตัดการเชื่อมต่อ" : "Disconnect"}
                  </button>
                </div>
                <button className="eng-btn sm" onClick={() => setOpcModalOpen(false)}>
                  {lang === "th" ? "ปิด" : "Close"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 1. Native Menu Bar */}
      <nav className="menubar" onClick={(e) => e.stopPropagation()}>
        <div className="menu-left">
          <div className="app-mark">
            <span className="app-mark-box">MA</span>
            <span>MA STUDIO</span>
          </div>

          <div className="menu-group">
            <button
              className={`menu-trigger ${openMenu === "file" ? "open" : ""}`}
              onClick={() => setOpenMenu(openMenu === "file" ? null : "file")}
            >
              {t.menuFile}
            </button>
            {openMenu === "file" && (
              <div className="menu-dropdown">
                <button className="menu-item" onClick={handleNewBlankProject}>
                  <span>{t.newProject}</span>
                </button>
                <button className="menu-item" onClick={handleOpenDialog}>
                  <span>{t.openProject}</span>
                  <span className="mono" style={{ opacity: 0.65, fontSize: 10 }}>
                    Ctrl+O
                  </span>
                </button>
                <button className="menu-item" onClick={handleOpenExamplesModal}>
                  <span>{t.openExample}</span>
                </button>
                <div className="menu-sep" />
                <button className="menu-item" onClick={handleSaveProject}>
                  <span>{t.saveProject}</span>
                  <span className="mono" style={{ opacity: 0.65, fontSize: 10 }}>
                    Ctrl+S
                  </span>
                </button>
                <button className="menu-item" onClick={handleSaveAsDialog}>
                  <span>{t.saveProjectAs}</span>
                </button>
                <div className="menu-sep" />
                <button className="menu-item" onClick={handleExportProject}>
                  <span>{t.exportProject}</span>
                </button>
                <button
                  className="menu-item"
                  onClick={() => {
                    setOpenMenu(null);
                    importInputRef.current?.click();
                  }}
                >
                  <span>{t.importProject}</span>
                </button>
                <div className="menu-sep" />
                <button
                  className="menu-item"
                  onClick={() => {
                    openCreateForm();
                    setOpenMenu(null);
                  }}
                >
                  <span>{t.newTag}</span>
                </button>
                <button className="menu-item" disabled title={projectPath || projectName}>
                  <span>
                    {t.activeFile}: {projectDisplayLabel}
                  </span>
                </button>
                <div className="menu-sep" />
                <button
                  className="menu-item"
                  onClick={() => {
                    setLogs([]);
                    setOpenMenu(null);
                  }}
                >
                  <span>{t.clearConsole}</span>
                </button>
              </div>
            )}
          </div>

          <div className="menu-group">
            <button
              className={`menu-trigger ${openMenu === "view" ? "open" : ""}`}
              onClick={() => setOpenMenu(openMenu === "view" ? null : "view")}
            >
              {t.menuView}
            </button>
            {openMenu === "view" && (
              <div className="menu-dropdown">
                <div className="menu-section-label">{t.secPanels}</div>
                <MenuCheckItem
                  checked={panels.toolbar}
                  label={t.panelToolbar}
                  onToggle={() => togglePanel("toolbar")}
                />
                <MenuCheckItem
                  checked={panels.explorer}
                  label={t.panelExplorer}
                  onToggle={() => togglePanel("explorer")}
                />
                <MenuCheckItem
                  checked={panels.control}
                  label={t.panelControl}
                  onToggle={() => togglePanel("control")}
                />
                <MenuCheckItem
                  checked={panels.console}
                  label={t.panelConsole}
                  onToggle={() => togglePanel("console")}
                />
                <MenuCheckItem
                  checked={panels.statusbar}
                  label={t.panelStatus}
                  onToggle={() => togglePanel("statusbar")}
                />
                <div className="menu-sep" />
                <button
                  className="menu-item"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPanels({ ...DEFAULT_PANELS });
                  }}
                >
                  <span>{t.resetLayout}</span>
                </button>

                <div className="menu-sep" />
                <div className="menu-section-label">{t.secAppearance}</div>
                <MenuCheckItem
                  checked={theme === "light"}
                  label={t.themeLight}
                  onToggle={() => setTheme("light")}
                />
                <MenuCheckItem
                  checked={theme === "dark"}
                  label={t.themeDark}
                  onToggle={() => setTheme("dark")}
                />
                <div className="menu-sep" />
                <MenuCheckItem
                  checked={accent === "steel"}
                  label={t.accentSteel}
                  onToggle={() => setAccent("steel")}
                />
                <MenuCheckItem
                  checked={accent === "orange"}
                  label={t.accentOrange}
                  onToggle={() => setAccent("orange")}
                />

                <div className="menu-sep" />
                <div className="menu-section-label">{t.secLanguage}</div>
                <MenuCheckItem
                  checked={lang === "en"}
                  label="English (EN)"
                  onToggle={() => setLang("en")}
                />
                <MenuCheckItem
                  checked={lang === "th"}
                  label="ภาษาไทย (TH)"
                  onToggle={() => setLang("th")}
                />
              </div>
            )}
          </div>

          <div className="menu-group">
            <button
              className={`menu-trigger ${openMenu === "online" ? "open" : ""}`}
              onClick={() => setOpenMenu(openMenu === "online" ? null : "online")}
            >
              {t.menuOnline}
            </button>
            {openMenu === "online" && (
              <div className="menu-dropdown">
                <button
                  className="menu-item"
                  onClick={() => {
                    toggleOnline();
                    setOpenMenu(null);
                  }}
                >
                  <span>{onlineEnabled ? t.disconnectCore : t.connectCore}</span>
                </button>
                <div className="menu-sep" />
                <button className="menu-item" onClick={openMcModal}>
                  <span>
                    {lang === "th" ? "เชื่อมต่อ FX5U (MC Protocol)..." : "Mitsubishi FX5U (MC Protocol)..."}
                  </span>
                </button>
                <button className="menu-item" onClick={openOpcModal}>
                  <span>
                    {lang === "th" ? "เชื่อมต่อ OPC UA Server..." : "OPC UA Client (Universal)..."}
                  </span>
                </button>
                {hasSysRun && (
                  <>
                    <div className="menu-sep" />
                    <button
                      className="menu-item"
                      onClick={() => {
                        writeTag("SYS.RUN_CMD", true);
                        setOpenMenu(null);
                      }}
                    >
                      <span>{t.startMachineCmd}</span>
                    </button>
                    <button
                      className="menu-item"
                      onClick={() => {
                        writeTag("SYS.RUN_CMD", false);
                        setOpenMenu(null);
                      }}
                    >
                      <span>{t.stopMachineCmd}</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* CENTER: CLEAN 3-MODE WORKSPACE SWITCHER + QUICK EXAMPLES */}
        <div className="mode-switcher-bar">
          <button
            className={`mode-pill-btn ${appMode === "monitor" ? "active" : ""}`}
            onClick={() => setAppMode("monitor")}
          >
            <IconTable />
            <span>{t.modeMonitor}</span>
          </button>
          <button
            className={`mode-pill-btn ${appMode === "studio3d" ? "active" : ""}`}
            onClick={() => setAppMode("studio3d")}
          >
            <IconCube />
            <span>{t.mode3D}</span>
            {simActiveInBg && appMode !== "studio3d" && (
              <span className="sim-bg-pill mono">SIM</span>
            )}
          </button>
          <button
            className={`mode-pill-btn ${appMode === "config" ? "active" : ""}`}
            onClick={() => setAppMode("config")}
          >
            <IconTag />
            <span>{t.modeConfig}</span>
          </button>
          <span style={{ color: "var(--border)", padding: "0 2px" }}>|</span>
          <button
            className="mode-pill-btn"
            onClick={handleOpenExamplesModal}
            title={t.openExample}
          >
            <IconBook />
            <span>{t.examplesBtn}</span>
          </button>
        </div>

        <div className="menu-right-tools">
          <button
            className="mini-bar-btn mono"
            onClick={() => setLang(lang === "en" ? "th" : "en")}
            title="Switch Language (EN / TH)"
          >
            {lang === "en" ? "TH" : "EN"}
          </button>
          <button
            className="mini-bar-btn"
            onClick={() => setAccent(accent === "steel" ? "orange" : "steel")}
            title="Switch Accent Color"
          >
            <span
              className="swatch-dot"
              style={{ background: accent === "steel" ? "#1d5b9b" : "#c95d16" }}
            />
          </button>
          <button
            className="mini-bar-btn"
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            title="Switch Light / Dark Mode"
          >
            {theme === "light" ? <IconMoon /> : <IconSun />}
          </button>
        </div>
      </nav>

      {/* 2. Quick Action Toolbar — Adapts dynamically to tags in project */}
      {panels.toolbar && (
        <div className="toolbar">
          <div className="toolbar-group">
            <button
              className={`tb-btn ${connected ? "active-online" : "active-offline"}`}
              onClick={toggleOnline}
            >
              <IconPlug />
              <span>{connected ? t.online : onlineEnabled ? t.reconnecting : t.offline}</span>
            </button>

            {hasSysRun && (
              <>
                <div className="tb-sep" />
                <button
                  className={`tb-btn ${isRunning ? "active-run" : ""}`}
                  onClick={() => writeTag("SYS.RUN_CMD", true)}
                >
                  <IconPlay />
                  <span>{t.run}</span>
                </button>
                <button
                  className={`tb-btn ${!isRunning ? "active-stop" : ""}`}
                  onClick={() => writeTag("SYS.RUN_CMD", false)}
                >
                  <IconStop />
                  <span>{t.stop}</span>
                </button>
              </>
            )}

            <div className="tb-sep" />

            <button
              className={`tb-alarm-pill ${isOverheat || unackedCount > 0 ? "has-alarm" : ""}`}
              onClick={() => {
                setAppMode("monitor");
                setMonitorTab("alarms");
              }}
            >
              <IconAlert />
              <span className="num">
                {t.alarms}: {unackedCount}
              </span>
            </button>
          </div>

          <div className="tb-telemetry mono">
            {hasConvSpeed && (
              <span>
                SPEED: <strong>{currentSpeed.toFixed(1)} Hz</strong>
              </span>
            )}
            {hasMotorTemp && (
              <span>
                TEMP:{" "}
                <strong style={{ color: tempColor }}>{motorTemp.toFixed(1)} °C</strong>
              </span>
            )}
            {hasVisionQc && (
              <span>
                QC: <strong>{okCount}/{totalCount}</strong>
              </span>
            )}
            {!hasConvSpeed && !hasMotorTemp && !hasVisionQc && (
              <span>
                {t.project}: <strong>{projectDisplayLabel}</strong> ({tags.length} {t.tags})
              </span>
            )}
          </div>
        </div>
      )}

      {/* 3. Main Workspace Row */}
      <div className="workspace-row">
        {panels.explorer && (
          <>
            <aside className="pane" style={{ width: leftWidth }}>
              <div className="pane-titlebar">
                <span>{t.explorerTitle}</span>
                <button
                  className="pane-close-btn"
                  onClick={() => togglePanel("explorer")}
                  title="Close Panel"
                >
                  <IconClose />
                </button>
              </div>
              <div className="pane-scroll">
                <div className="tree-root">
                  <div className="tree-section">
                    <div className="tree-folder">
                      <IconFolder />
                      <span>{projectDisplayLabel}</span>
                    </div>
                    <div
                      className={`tree-node ${appMode === "monitor" && monitorTab === "watch" ? "active" : ""}`}
                      onClick={() => {
                        setAppMode("monitor");
                        setMonitorTab("watch");
                      }}
                    >
                      <span className="tree-node-left">
                        <IconTable />
                        <span>{t.tabWatch}</span>
                      </span>
                      <span className="tree-meta mono">{tags.length}</span>
                    </div>
                    <div
                      className={`tree-node ${appMode === "monitor" && monitorTab === "trend" ? "active" : ""}`}
                      onClick={() => {
                        setAppMode("monitor");
                        setMonitorTab("trend");
                      }}
                    >
                      <span className="tree-node-left">
                        <IconTrend />
                        <span>{t.tabTrend}</span>
                      </span>
                      <span className="tree-meta mono run">REC</span>
                    </div>
                    <div
                      className={`tree-node ${appMode === "studio3d" ? "active" : ""}`}
                      onClick={() => setAppMode("studio3d")}
                    >
                      <span className="tree-node-left">
                        <IconCube />
                        <span>{t.mode3D}</span>
                      </span>
                      <span className="tree-meta mono run">
                        {simActiveInBg ? "SIM" : "3D"}
                      </span>
                    </div>
                    <div
                      className={`tree-node ${appMode === "config" ? "active" : ""}`}
                      onClick={() => setAppMode("config")}
                    >
                      <span className="tree-node-left">
                        <IconTag />
                        <span>{t.modeConfig}</span>
                      </span>
                      <span className="tree-meta mono">SQL</span>
                    </div>
                    <div
                      className={`tree-node ${appMode === "monitor" && monitorTab === "alarms" ? "active" : ""}`}
                      onClick={() => {
                        setAppMode("monitor");
                        setMonitorTab("alarms");
                      }}
                    >
                      <span className="tree-node-left">
                        <IconAlert />
                        <span>{t.tabAlarms}</span>
                      </span>
                      <span className={`tree-meta mono ${unackedCount > 0 ? "alm" : ""}`}>
                        {unackedCount}
                      </span>
                    </div>
                  </div>

                  <div className="tree-section">
                    <div className="tree-folder">
                      <IconCpu />
                      <span>{t.ioDrivers}</span>
                    </div>
                    <div className="tree-node">
                      <span>SimulatorDriver</span>
                      <span className={`tree-meta mono ${connected ? "run" : ""}`}>
                        {connected ? "RUN" : "OFF"}
                      </span>
                    </div>
                    <div className="tree-node" onClick={openMcModal}>
                      <span>Mitsubishi MC</span>
                      <span className={`tree-meta mono ${mcConnected ? "run" : ""}`}>
                        {mcConnected ? "RUN" : "CFG"}
                      </span>
                    </div>
                    <div className="tree-node" onClick={openOpcModal}>
                      <span>OPC UA Client</span>
                      <span className={`tree-meta mono ${opcConnected ? "run" : ""}`}>
                        {opcConnected ? "RUN" : "CFG"}
                      </span>
                    </div>
                    <div className="tree-node disabled">
                      <span>AI Vision Cam</span>
                      <span className="tree-meta">Idle</span>
                    </div>
                  </div>
                </div>
              </div>
            </aside>

            <div
              className={`resizer-v ${dragging === "left" ? "dragging" : ""}`}
              onMouseDown={() => setDragging("left")}
            />
          </>
        )}

        {/* CENTER WORKSPACE */}
        <section className="pane pane-center">
          {isOverheat && (
            <div className="alarm-strip">
              <span className="mono">
                {t.activeAlarmPrefix} {motorTemp.toFixed(2)} °C ({t.limitText})
              </span>
              <button
                className="eng-btn stop-active sm"
                onClick={() => writeTag("SYS.RUN_CMD", false)}
              >
                <IconStop />
                <span>{t.eStop}</span>
              </button>
            </div>
          )}

          {/* MODE 1: MONITOR */}
          {appMode === "monitor" && (
            <>
              <div className="tabbar">
                <button
                  className={`tab-btn ${monitorTab === "watch" ? "active" : ""}`}
                  onClick={() => setMonitorTab("watch")}
                >
                  <IconTable />
                  <span>{t.tabWatch}</span>
                  <span className="tab-badge mono">{tags.length}</span>
                </button>
                <button
                  className={`tab-btn ${monitorTab === "trend" ? "active" : ""}`}
                  onClick={() => setMonitorTab("trend")}
                >
                  <IconTrend />
                  <span>{t.tabTrend}</span>
                </button>
                <button
                  className={`tab-btn ${monitorTab === "alarms" ? "active" : ""}`}
                  onClick={() => setMonitorTab("alarms")}
                >
                  <IconAlert />
                  <span>{t.tabAlarms}</span>
                  <span className={`tab-badge mono ${unackedCount > 0 ? "alm" : ""}`}>
                    {unackedCount}
                  </span>
                </button>
              </div>

              {monitorTab === "watch" && (
                <div className="pane-scroll">
                  <table className="grid-table">
                    <thead>
                      <tr>
                        <th>{t.colTagId}</th>
                        <th>{t.colDesc}</th>
                        <th>{t.colDriver}</th>
                        <th>{t.colAddress}</th>
                        <th>{t.colType}</th>
                        <th>{t.colValue}</th>
                        <th>{t.colUnit}</th>
                        <th>{t.colQuality}</th>
                        <th>{t.colAccess}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tags.length === 0 ? (
                        <tr>
                          <td
                            colSpan={9}
                            style={{ textAlign: "center", padding: 28, color: "var(--text-muted)" }}
                          >
                            {t.noTagsBlank}
                          </td>
                        </tr>
                      ) : (
                        tags.map((tag) => {
                          const isBool = tag.data_type === "BOOL";
                          const isAlarmTag = tag.id.startsWith("ALM.");
                          const isSel = selectedTag?.id === tag.id;
                          return (
                            <tr
                              key={tag.id}
                              className={isSel ? "selected" : ""}
                              onClick={() => setSelectedTagId(tag.id)}
                            >
                              <td className="mono" style={{ fontWeight: 600 }}>
                                {tag.id}
                              </td>
                              <td style={{ color: "var(--text-secondary)" }}>{tag.name}</td>
                              <td className="mono" style={{ color: "var(--text-muted)" }}>
                                {tag.driver}
                              </td>
                              <td className="mono" style={{ color: "var(--text-muted)" }}>
                                {tag.address}
                              </td>
                              <td className="mono" style={{ color: "var(--accent)", fontWeight: 600 }}>
                                {tag.data_type}
                              </td>
                              <td className="mono">
                                {isBool ? (
                                  <span
                                    className={`state-chip ${
                                      tag.value
                                        ? isAlarmTag
                                          ? "state-alm"
                                          : "state-on"
                                        : "state-off"
                                    }`}
                                  >
                                    <span className="led" />
                                    {tag.value ? (isAlarmTag ? "ALARM" : "ON (1)") : "OFF (0)"}
                                  </span>
                                ) : (
                                  <strong>
                                    {typeof tag.value === "number" && tag.data_type === "FLOAT"
                                      ? tag.value.toFixed(2)
                                      : String(tag.value)}
                                  </strong>
                                )}
                              </td>
                              <td className="mono" style={{ color: "var(--text-muted)" }}>
                                {tag.unit || "-"}
                              </td>
                              <td
                                className={
                                  tag.quality === "GOOD"
                                    ? "qual-good"
                                    : tag.quality === "BAD"
                                    ? "qual-bad"
                                    : "qual-unc"
                                }
                              >
                                {tag.quality}
                              </td>
                              <td
                                className="mono"
                                style={{
                                  color: tag.writable ? "var(--status-warn)" : "var(--text-muted)",
                                  fontWeight: tag.writable ? 700 : 400,
                                }}
                              >
                                {tag.writable ? "R/W" : "R"}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {monitorTab === "trend" && (
                <TrendChart
                  samples={trendBuffer}
                  numericTags={numericTags}
                  onClear={() => {
                    setTrendBuffer([]);
                    pushLog("info", "Live Trend buffer cleared.");
                  }}
                />
              )}

              {monitorTab === "alarms" && (
                <div className="pane-scroll">
                  <div className="subbar">
                    <span style={{ fontWeight: 600, color: "var(--text-secondary)" }}>
                      {t.sessionAlarms} ({alarms.length})
                    </span>
                    <button
                      className="eng-btn sm"
                      onClick={ackAllAlarms}
                      disabled={alarms.length === 0}
                    >
                      {t.ackAll}
                    </button>
                  </div>
                  <table className="grid-table">
                    <thead>
                      <tr>
                        <th>{t.colState}</th>
                        <th>{t.colTagId}</th>
                        <th>{t.colMessage}</th>
                        <th>{t.colRaised}</th>
                        <th>{t.colCleared}</th>
                        <th>{t.colActions}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {alarms.length === 0 ? (
                        <tr>
                          <td
                            colSpan={6}
                            style={{ textAlign: "center", padding: 20, color: "var(--text-muted)" }}
                          >
                            {t.noAlarms}
                          </td>
                        </tr>
                      ) : (
                        alarms.map((alm) => (
                          <tr key={alm.id}>
                            <td>
                              <span
                                className={`state-chip ${
                                  alm.active
                                    ? "state-alm"
                                    : alm.acknowledged
                                    ? "state-off"
                                    : "state-on"
                                }`}
                              >
                                <span className="led" />
                                {alm.active ? "ACTIVE" : alm.acknowledged ? "ACKED" : "CLEARED"}
                              </span>
                            </td>
                            <td className="mono" style={{ fontWeight: 600 }}>
                              {alm.tagId}
                            </td>
                            <td>{alm.message}</td>
                            <td className="mono">{alm.raisedAt}</td>
                            <td className="mono">{alm.clearedAt ?? "-"}</td>
                            <td>
                              <button
                                className="eng-btn sm"
                                disabled={alm.acknowledged}
                                onClick={() => ackAlarm(alm.id)}
                              >
                                {alm.acknowledged ? t.acked : t.ack}
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* MODE 2: 3D STUDIO (KEEP-ALIVE MOUNTED) */}
          <div
            style={{
              display: appMode === "studio3d" ? "flex" : "none",
              flex: 1,
              minHeight: 0,
              flexDirection: "column",
            }}
          >
            <Machine3DStudio
              apiBase={API_BASE}
              projectName={projectDisplayLabel}
              projectVersion={projectVersion}
              theme={theme}
              lang={lang}
              visible={appMode === "studio3d"}
              tags={tags}
              onLog={pushLog}
              onSimRunningChange={setSimActiveInBg}
              saveAllRef={saveStudioRef}
            />
          </div>

          {/* MODE 3: TAG CONFIG (.maproj SQLITE) */}
          {appMode === "config" && (
            <>
              <div className="subbar">
                <div className="subbar-group">
                  <button className="eng-btn primary sm" onClick={openCreateForm}>
                    <IconPlus />
                    <span>{t.btnNewTag}</span>
                  </button>
                  <input
                    className="eng-input mono"
                    style={{ width: 230, height: 22, fontSize: 11 }}
                    placeholder={t.filterPlaceholder}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                <span className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  STORE: {projectDisplayLabel} ({filteredTags.length}/{tags.length})
                </span>
              </div>

              {formMode !== "closed" && (
                <form className="editor-form-dock" onSubmit={handleSaveTag}>
                  <div className="editor-form-title">
                    <span>
                      {formMode === "create"
                        ? t.createTagTitle
                        : `${t.editTagTitle}: ${formState.id}`}
                    </span>
                    <button
                      type="button"
                      className="eng-btn sm"
                      onClick={() => setFormMode("closed")}
                    >
                      {t.cancel}
                    </button>
                  </div>

                  <div className="form-grid">
                    <div className="form-field">
                      <label>{t.lblTagId}</label>
                      <input
                        className="eng-input mono"
                        placeholder="e.g. X0 / M0 / Y0"
                        disabled={formMode === "edit"}
                        value={formState.id}
                        onChange={(e) => setFormState({ ...formState, id: e.target.value })}
                      />
                    </div>
                    <div className="form-field">
                      <label>{t.lblDesc}</label>
                      <input
                        className="eng-input"
                        placeholder="e.g. Part Sensor / Drill Motor"
                        value={formState.name}
                        onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                      />
                    </div>
                    <div className="form-field">
                      <label>{t.lblDriver}</label>
                      <select
                        className="eng-select mono"
                        value={formState.driver}
                        onChange={(e) => setFormState({ ...formState, driver: e.target.value })}
                      >
                        <option value="simulator">simulator</option>
                        <option value="mitsubishi_mc">mitsubishi_mc</option>
                        <option value="opcua">opcua</option>
                        <option value="vision">vision</option>
                      </select>
                    </div>
                    <div className="form-field">
                      <label>{t.lblAddress}</label>
                      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <input
                        className="eng-input mono"
                        placeholder="e.g. X0 / Y0 / M0 / D100"
                        value={formState.address}
                        onChange={(e) => setFormState({ ...formState, address: e.target.value })}
                      />
                      </div>
                      {formState.driver === "opcua" && (
                        <button
                          type="button"
                          className="eng-btn"
                          style={{ whiteSpace: "nowrap", padding: "6px 10px", fontSize: 12 }}
                          onClick={openOpcBrowseModal}
                        >
                          {lang === "th" ? "เลือก Tag" : "Browse"}
                        </button>
                      )}
                    </div>
                    </div>
                    <div className="form-field">
                      <label>{t.lblType}</label>
                      <select
                        className="eng-select mono"
                        value={formState.data_type}
                        onChange={(e) =>
                          setFormState({ ...formState, data_type: e.target.value as DataType })
                        }
                      >
                        <option value="BOOL">BOOL</option>
                        <option value="INT">INT</option>
                        <option value="FLOAT">FLOAT</option>
                        <option value="STRING">STRING</option>
                      </select>
                    </div>
                    <div className="form-field">
                      <label>{t.lblUnit}</label>
                      <input
                        className="eng-input mono"
                        placeholder="Hz, °C, mm, pcs"
                        value={formState.unit}
                        onChange={(e) => setFormState({ ...formState, unit: e.target.value })}
                      />
                    </div>
                    <div className="form-field">
                      <label>{t.lblPermission}</label>
                      <label className="form-checkbox-row">
                        <input
                          type="checkbox"
                          checked={formState.writable}
                          onChange={(e) =>
                            setFormState({ ...formState, writable: e.target.checked })
                          }
                        />
                        <span>{t.lblWritable}</span>
                      </label>
                    </div>
                    <div className="form-actions" style={{ marginTop: 0 }}>
                      <button type="submit" className="eng-btn primary" disabled={savingTag}>
                        {savingTag ? t.saving : formMode === "create" ? t.saveToMa : t.updateTag}
                      </button>
                    </div>
                  </div>
                  {formError && <div className="form-error">{formError}</div>}
                </form>
              )}

              <div className="pane-scroll">
                <table className="grid-table">
                  <thead>
                    <tr>
                      <th>{t.colTagId}</th>
                      <th>{t.colDesc}</th>
                      <th>{t.colDriver}</th>
                      <th>{t.colAddress}</th>
                      <th>{t.colType}</th>
                      <th>{t.colUnit}</th>
                      <th>{t.colAccess}</th>
                      <th>{t.colActions}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTags.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          style={{ textAlign: "center", padding: 24, color: "var(--text-muted)" }}
                        >
                          {t.noTagsBlank}
                        </td>
                      </tr>
                    ) : (
                      filteredTags.map((tag) => (
                        <tr
                          key={tag.id}
                          className={selectedTag?.id === tag.id ? "selected" : ""}
                          onClick={() => setSelectedTagId(tag.id)}
                        >
                          <td className="mono" style={{ fontWeight: 600 }}>
                            {tag.id}
                          </td>
                          <td style={{ color: "var(--text-secondary)" }}>{tag.name}</td>
                          <td className="mono">{tag.driver}</td>
                          <td className="mono">{tag.address}</td>
                          <td className="mono" style={{ color: "var(--accent)", fontWeight: 600 }}>
                            {tag.data_type}
                          </td>
                          <td className="mono">{tag.unit || "-"}</td>
                          <td
                            className="mono"
                            style={{
                              color: tag.writable ? "var(--status-warn)" : "var(--text-muted)",
                              fontWeight: tag.writable ? 700 : 400,
                            }}
                          >
                            {tag.writable ? "R/W" : "R"}
                          </td>
                          <td>
                            <div className="row-actions">
                              <button
                                className="eng-btn sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditForm(tag);
                                }}
                              >
                                <IconEdit />
                                <span>{t.edit}</span>
                              </button>
                              <button
                                className="eng-btn sm danger"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteTag(tag);
                                }}
                              >
                                <IconTrash />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>

        {/* Right Panel: Auto-hidden during 3D EDIT & Tag Config; Dynamic Live I/O Panel */}
        {showRightControlPanel && (
          <>
            <div
              className={`resizer-v ${dragging === "right" ? "dragging" : ""}`}
              onMouseDown={() => setDragging("right")}
            />

            <aside className="pane" style={{ width: rightWidth }}>
              <div className="pane-titlebar">
                <span>{t.controlTitle}</span>
                <button
                  className="pane-close-btn"
                  onClick={() => togglePanel("control")}
                  title="Close Panel"
                >
                  <IconClose />
                </button>
              </div>
              <div className="pane-scroll">
                <div className="inspector-body">
                  {/* Empty Project Prompt */}
                  {tags.length === 0 && (
                    <div className="group-box">
                      <div className="group-head">
                        <span>{lang === "th" ? "ยังไม่มี Tag ในโปรเจกต์" : "No Project Tags"}</span>
                      </div>
                      <div className="group-content" style={{ gap: 8 }}>
                        <div style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.45 }}>
                          {lang === "th"
                            ? "สร้าง Tag เอง (เช่น X0, M0, Y0) เพื่อใช้กดสั่งงานหรือดูสถานะเครื่องจักรสดๆ จากแผงนี้"
                            : "Create your own PLC/Sensor tags (e.g. X0, M0, Y0) to control and monitor your machine here."}
                        </div>
                        <button className="eng-btn sm primary" onClick={openCreateForm}>
                          <IconPlus />
                          <span>{lang === "th" ? "สร้าง Tag แรกเลย" : "Create First Tag"}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Legacy/Example Specialized Widgets (Rendered ONLY when those tags exist) */}
                  {hasSysRun && (
                    <div className="group-box">
                      <div className="group-head">
                        <span>{t.machineOp}</span>
                        <span className="mono">SYS.RUN_CMD</span>
                      </div>
                      <div className="group-content">
                        <div className="btn-pair">
                          <button
                            className={`eng-btn ${isRunning ? "run-active" : ""}`}
                            onClick={() => writeTag("SYS.RUN_CMD", true)}
                          >
                            <IconPlay />
                            <span>{t.start}</span>
                          </button>
                          <button
                            className={`eng-btn ${!isRunning ? "stop-active" : ""}`}
                            onClick={() => writeTag("SYS.RUN_CMD", false)}
                          >
                            <IconStop />
                            <span>{t.stop}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {hasConvSpeed && (
                    <div className="group-box">
                      <div className="group-head">
                        <span>{t.conveyorInv}</span>
                        <span className="mono">CONV.SPEED_HZ</span>
                      </div>
                      <div className="group-content">
                        <div className="readout-row">
                          <span style={{ color: "var(--text-muted)", fontSize: 11 }}>
                            {t.outputFreq}
                          </span>
                          <div className="mono">
                            <span className="readout-val">{currentSpeed.toFixed(1)}</span>
                            <span className="readout-unit">Hz</span>
                          </div>
                        </div>
                        <input
                          className="eng-slider"
                          type="range"
                          min={0}
                          max={60}
                          step={1}
                          value={Number(speedInput) || 0}
                          onChange={(e) => {
                            setSpeedInput(e.target.value);
                            writeTag("CONV.SPEED_HZ", Number(e.target.value));
                          }}
                        />
                        <div className="input-row">
                          <input
                            className="eng-input mono"
                            type="number"
                            min={0}
                            max={60}
                            value={speedInput}
                            onChange={(e) => setSpeedInput(e.target.value)}
                          />
                          <button
                            className="eng-btn primary"
                            onClick={() => writeTag("CONV.SPEED_HZ", Number(speedInput))}
                          >
                            {t.write}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {hasMotorTemp && (
                    <div className="group-box">
                      <div className="group-head">
                        <span>{t.motorThermal}</span>
                        <span className="mono">75.0 °C</span>
                      </div>
                      <div className="group-content">
                        <div className="readout-row">
                          <span style={{ color: "var(--text-muted)", fontSize: 11 }}>
                            {t.windingTemp}
                          </span>
                          <div className="mono">
                            <span className="readout-val" style={{ color: tempColor }}>
                              {motorTemp.toFixed(2)}
                            </span>
                            <span className="readout-unit">°C</span>
                          </div>
                        </div>
                        <div className="meter-track">
                          <div
                            className="meter-fill"
                            style={{ width: `${tempPercent}%`, background: tempColor }}
                          />
                          <div
                            className="meter-limit-tick"
                            style={{ left: `${limitTickPercent}%` }}
                            title="Alarm Limit: 75.0 °C"
                          />
                        </div>
                        <div className="meter-scale mono">
                          <span>0°C</span>
                          <span>45°C</span>
                          <span style={{ color: "var(--status-alm)" }}>75°C</span>
                          <span>90°C</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {hasVisionQc && (
                    <div className="group-box">
                      <div className="group-head">
                        <span>{t.visionQc}</span>
                        <span className="mono">
                          {t.total} {totalCount}
                        </span>
                      </div>
                      <div className="group-content">
                        <div className="qc-matrix">
                          <div className="qc-cell">
                            <div className="qc-val mono" style={{ color: "var(--status-run)" }}>
                              {okCount}
                            </div>
                            <div className="qc-lbl">OK</div>
                          </div>
                          <div className="qc-cell">
                            <div className="qc-val mono" style={{ color: "var(--status-alm)" }}>
                              {ngCount}
                            </div>
                            <div className="qc-lbl">NG</div>
                          </div>
                          <div className="qc-cell">
                            <div className="qc-val mono" style={{ color: "var(--accent)" }}>
                              {yieldPct}%
                            </div>
                            <div className="qc-lbl">{t.yield}</div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Dynamic Quick I/O Switchboard for ALL Writable BOOL Tags */}
                  {customBoolTags.length > 0 && (
                    <div className="group-box">
                      <div className="group-head">
                        <span>{lang === "th" ? "สวิตช์สั่งงาน I/O สด" : "Live I/O Switches"}</span>
                        <span className="mono">{customBoolTags.length} BOOL</span>
                      </div>
                      <div className="group-content" style={{ gap: 4 }}>
                        {customBoolTags.map((tag) => {
                          const on = Boolean(tag.value);
                          return (
                            <div
                              key={tag.id}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 6,
                                padding: "3px 5px",
                                borderRadius: 2,
                                background:
                                  selectedTag?.id === tag.id
                                    ? "var(--bg-row-selected)"
                                    : "var(--bg-surface)",
                                border: "1px solid var(--border-subtle)",
                                cursor: "pointer",
                              }}
                              onClick={() => setSelectedTagId(tag.id)}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div
                                  className="mono"
                                  style={{
                                    fontSize: 10.5,
                                    fontWeight: 700,
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                  }}
                                >
                                  {tag.id}
                                </div>
                                <div
                                  style={{
                                    fontSize: 9.5,
                                    color: "var(--text-muted)",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {tag.name}
                                </div>
                              </div>
                              <button
                                className={`eng-btn sm mono ${on ? "run-active" : ""}`}
                                style={{ minWidth: 54, height: 22, fontSize: 10 }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  writeTag(tag.id, !on);
                                }}
                              >
                                {on ? "ON (1)" : "OFF (0)"}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Selected Tag Properties + Quick Force */}
                  {selectedTag && (
                    <div className="group-box">
                      <div className="group-head">
                        <span>{t.tagProps}</span>
                        <span className="mono">{selectedTag.driver}</span>
                      </div>
                      <div className="group-content">
                        <div className="prop-list">
                          <span className="prop-key">{t.colTagId}</span>
                          <span className="prop-val mono">{selectedTag.id}</span>
                          <span className="prop-key">{t.colAddress}</span>
                          <span className="prop-val mono">{selectedTag.address}</span>
                          <span className="prop-key">{t.colType}</span>
                          <span className="prop-val mono">{selectedTag.data_type}</span>
                          <span className="prop-key">{t.colAccess}</span>
                          <span className="prop-val mono">
                            {selectedTag.writable ? t.readWrite : t.readOnly}
                          </span>
                        </div>

                        {selectedTag.writable && (
                          <div className="quick-write-box">
                            <div className="quick-write-label">{t.forceWrite}</div>
                            {selectedTag.data_type === "BOOL" ? (
                              <div className="btn-pair">
                                <button
                                  className={`eng-btn sm ${selectedTag.value ? "run-active" : ""}`}
                                  onClick={() => writeTag(selectedTag.id, true)}
                                >
                                  {t.forceOn}
                                </button>
                                <button
                                  className={`eng-btn sm ${!selectedTag.value ? "stop-active" : ""}`}
                                  onClick={() => writeTag(selectedTag.id, false)}
                                >
                                  {t.forceOff}
                                </button>
                              </div>
                            ) : (
                              <div className="input-row">
                                <input
                                  className="eng-input mono"
                                  value={quickWriteVal}
                                  onChange={(e) => setQuickWriteVal(e.target.value)}
                                />
                                <button
                                  className="eng-btn primary"
                                  onClick={() => writeTag(selectedTag.id, quickWriteVal)}
                                >
                                  {t.force}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </aside>
          </>
        )}
      </div>

      {/* 4. Optional Bottom Output Console */}
      {panels.console && (
        <>
          <div
            className={`resizer-h ${dragging === "console" ? "dragging" : ""}`}
            onMouseDown={() => setDragging("console")}
          />

          <section className="console-pane" style={{ height: consoleHeight }}>
            <div className="pane-titlebar">
              <span>{t.consoleTitle}</span>
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <button className="eng-btn sm" onClick={() => setLogs([])}>
                  {t.clear}
                </button>
                <button
                  className="pane-close-btn"
                  onClick={() => togglePanel("console")}
                  title="Close Panel"
                >
                  <IconClose />
                </button>
              </div>
            </div>
            <div className="console-scroll mono">
              {logs.map((entry) => (
                <div key={entry.id} className="log-row">
                  <span className="log-ts">[{entry.time}]</span>
                  <span className={`log-tag-${entry.level}`}>
                    [{entry.level.toUpperCase().padEnd(4, " ")}]
                  </span>
                  <span>{entry.message}</span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {/* 5. Optional Native Status Bar */}
      {panels.statusbar && (
        <footer className={`statusbar mono ${connected ? "" : "offline"}`}>
          <div className="sb-group">
            <span className="sb-item">{connected ? t.coreOnline : t.coreOffline}</span>
            <span className="sb-item" title={projectPath || projectName}>
              {t.project}: {projectDisplayLabel}
            </span>
            <span className="sb-item">
              {t.tags}: {tags.length}
            </span>
          </div>
          <div className="sb-group">
            <button className="sb-btn" onClick={() => togglePanel("console")}>
              {t.consoleBtn} ({logs.length})
            </button>
            <span className="sb-item">{t.scan}: LIVE</span>
            <span className="sb-item">
              {t.lastSync}: {lastSync}
            </span>
            <span className="sb-item">{lang.toUpperCase()}</span>
          </div>
        </footer>
      )}
    
      <GxMenuExtras />
      <GxNavigationDock activeTab={String(appMode)} />
    </div>
  );
}
