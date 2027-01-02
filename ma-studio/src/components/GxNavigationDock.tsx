import { useEffect, useState, useCallback } from "react";
import { emitStudioEvent, onStudioEvent, type WorkspaceTabTarget } from "../utils/studioBus";

function normalizeTab(raw?: string): WorkspaceTabTarget {
  const s = (raw || "").toLowerCase();
  if (s.includes("3d") || s.includes("studio") || s.includes("scene")) return "studio";
  if (s.includes("tag") || s.includes("conf")) return "tags";
  if (s.includes("ex") || s.includes("demo")) return "examples";
  return "monitor";
}

interface NavProps {
  activeTab?: string;
}

export function GxNavigationDock({ activeTab }: NavProps) {
  const [open, setOpen] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const v = window.localStorage.getItem("ma_gx_nav_open");
      if (v === "0") return false;
    }
    return true;
  });
  const [tab, setTab] = useState<WorkspaceTabTarget>(() => normalizeTab(activeTab));
  const [isSim, setIsSim] = useState(false);
  const [filter, setFilter] = useState("");
  const [projName, setProjName] = useState("Active Project");
  const [exp, setExp] = useState({ proj: true, machine: true, plc: true, templates: true });
  const [rect, setRect] = useState({ top: 68, height: 600 });

  useEffect(() => {
    if (activeTab) setTab(normalizeTab(activeTab));
  }, [activeTab]);

  useEffect(() => {
    const offTab = onStudioEvent("ma:active-tab", ({ target }) => setTab(target));
    const offSim = onStudioEvent("ma:sim-mode", ({ simulate }) => setIsSim(simulate));
    const offToggle = onStudioEvent("ma:toggle-nav", ({ open: force }) => {
      setOpen((prev) => {
        const next = typeof force === "boolean" ? force : !prev;
        window.localStorage.setItem("ma_gx_nav_open", next ? "1" : "0");
        return next;
      });
    });
    return () => {
      offTab();
      offSim();
      offToggle();
    };
  }, []);

  const toggleOpen = useCallback((next: boolean) => {
    setOpen(next);
    window.localStorage.setItem("ma_gx_nav_open", next ? "1" : "0");
    window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
      window.setTimeout(() => window.dispatchEvent(new Event("resize")), 80);
    });
  }, []);

  useEffect(() => {
    document.documentElement.style.setProperty("--gx-nav-w", open ? "204px" : "26px");
    window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
      window.setTimeout(() => window.dispatchEvent(new Event("resize")), 80);
    });
  }, [open]);

  useEffect(() => {
    let trackedEl: HTMLElement | null = null;
    let ro: ResizeObserver | null = null;

    const findWorkspaceEl = (): HTMLElement | null => {
      const bar = document.querySelector<HTMLElement>(".menubar");
      const shell = bar?.parentElement;
      if (!shell) return null;
      const kids = Array.from(shell.children) as HTMLElement[];
      let best: HTMLElement | null = null;
      let bestH = 0;
      for (const el of kids) {
        if (el.classList.contains("menubar") || el.classList.contains("statusbar") || el.classList.contains("status-bar")) continue;
        if (el.classList.contains("gx-nav-dock") || el.classList.contains("gx-modal-backdrop") || el.classList.contains("gx-toast")) continue;
        const h = el.getBoundingClientRect().height;
        if (h > bestH) {
          bestH = h;
          best = el;
        }
      }
      return best;
    };

    const syncGeometry = () => {
      const statusTxt = document.querySelector(".statusbar, .status-bar")?.textContent || "";
      const mProj = statusTxt.match(/PROJECT:\s*([^\s|]+)/i);
      if (mProj) setProjName(mProj[1]);

      const ws = findWorkspaceEl();
      if (!ws) return;
      if (trackedEl && trackedEl !== ws) {
        trackedEl.classList.remove("gx-ws-shifted");
        ro?.disconnect();
      }
      trackedEl = ws;
      ws.classList.add("gx-ws-shifted");
      const r = ws.getBoundingClientRect();
      if (r.height > 80) {
        setRect({ top: Math.round(r.top), height: Math.round(r.height) });
      }
      if (!ro) {
        ro = new ResizeObserver(() => {
          const cur = trackedEl?.getBoundingClientRect();
          if (cur && cur.height > 80) {
            setRect({ top: Math.round(cur.top), height: Math.round(cur.height) });
          }
        });
        ro.observe(ws);
      }
    };

    syncGeometry();
    const iv = window.setInterval(syncGeometry, 500);
    window.addEventListener("resize", syncGeometry);
    return () => {
      window.clearInterval(iv);
      window.removeEventListener("resize", syncGeometry);
      ro?.disconnect();
      trackedEl?.classList.remove("gx-ws-shifted");
    };
  }, [tab]);

  const go = (target: WorkspaceTabTarget, sim?: boolean) => {
    setTab(target);
    emitStudioEvent("ma:navigate-tab", { target });
    if (target === "studio" && typeof sim === "boolean") {
      setIsSim(sim);
      window.setTimeout(() => {
        emitStudioEvent("ma:sim-mode", { simulate: sim });
        if (sim) emitStudioEvent("ma:plc-run", { run: true });
      }, 60);
    }
  };

  const q = filter.trim().toLowerCase();
  const match = (s: string) => !q || s.toLowerCase().includes(q);

  if (!open) {
    return (
      <div
        className="gx-nav-dock collapsed"
        style={{ top: rect.top, height: rect.height }}
        onClick={() => toggleOpen(true)}
        title="Expand Navigation Tree (GX Works3)"
      >
        <span className="gx-nav-rail-btn">»</span>
        <span className="gx-nav-rail-txt">Navigation</span>
      </div>
    );
  }

  return (
    <aside className="gx-nav-dock" style={{ top: rect.top, height: rect.height }} aria-label="Project Navigation">
      <div className="gx-nav-title">
        <span>Navigation</span>
        <button type="button" className="gx-nav-close" onClick={() => toggleOpen(false)} title="Collapse Navigation">
          «
        </button>
      </div>

      <div className="gx-nav-filter">
        <input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter workspace..."
        />
      </div>

      <div className="gx-nav-tree">
        <button type="button" className="gx-tree-root" onClick={() => setExp((s) => ({ ...s, proj: !s.proj }))}>
          <span className="gx-twisty">{exp.proj ? "▾" : "▸"}</span>
          <span className="gx-ico ico-proj">▣</span>
          <span className="gx-tree-lbl" title={projName}>{projName}</span>
        </button>

        {exp.proj && (
          <div className="gx-tree-branch">
            <button type="button" className="gx-tree-folder" onClick={() => setExp((s) => ({ ...s, machine: !s.machine }))}>
              <span className="gx-twisty">{exp.machine ? "▾" : "▸"}</span>
              <span className="gx-ico ico-folder">▤</span>
              <span>3D Machine</span>
            </button>
            {exp.machine && (
              <div className="gx-tree-leaves">
                {match("3D Studio Layout Editor CAD") && (
                  <button
                    type="button"
                    className={`gx-tree-leaf ${tab === "studio" && !isSim ? "active" : ""}`}
                    onClick={() => go("studio", false)}
                  >
                    <span className="gx-ico ico-3d">◆</span>
                    <span>3D Layout Editor</span>
                  </button>
                )}
                {match("3D Simulation Run") && (
                  <button
                    type="button"
                    className={`gx-tree-leaf ${tab === "studio" && isSim ? "active" : ""}`}
                    onClick={() => go("studio", true)}
                  >
                    <span className="gx-ico ico-sim">▶</span>
                    <span>3D Simulation</span>
                  </button>
                )}
              </div>
            )}

            <button type="button" className="gx-tree-folder" onClick={() => setExp((s) => ({ ...s, plc: !s.plc }))}>
              <span className="gx-twisty">{exp.plc ? "▾" : "▸"}</span>
              <span className="gx-ico ico-folder">▤</span>
              <span>PLC &amp; Labels</span>
            </button>
            {exp.plc && (
              <div className="gx-tree-leaves">
                {match("Watch Table Monitor Live IO") && (
                  <button
                    type="button"
                    className={`gx-tree-leaf ${tab === "monitor" ? "active" : ""}`}
                    onClick={() => go("monitor")}
                  >
                    <span className="gx-ico ico-mon">▦</span>
                    <span>Watch Monitor</span>
                  </button>
                )}
                {match("Tag Config Global Labels PLC") && (
                  <button
                    type="button"
                    className={`gx-tree-leaf ${tab === "tags" ? "active" : ""}`}
                    onClick={() => go("tags")}
                  >
                    <span className="gx-ico ico-tag">◈</span>
                    <span>Tag Config (Labels)</span>
                  </button>
                )}
              </div>
            )}

            <button type="button" className="gx-tree-folder" onClick={() => setExp((s) => ({ ...s, templates: !s.templates }))}>
              <span className="gx-twisty">{exp.templates ? "▾" : "▸"}</span>
              <span className="gx-ico ico-folder">▤</span>
              <span>Library &amp; Samples</span>
            </button>
            {exp.templates && (
              <div className="gx-tree-leaves">
                {match("Example Projects Templates") && (
                  <button
                    type="button"
                    className={`gx-tree-leaf ${tab === "examples" ? "active" : ""}`}
                    onClick={() => go("examples")}
                  >
                    <span className="gx-ico ico-ex">❐</span>
                    <span>Example Projects</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="gx-nav-foot">
        <span>Project</span>
        <span className="gx-nav-foot-ver">GX-IDE v2.9</span>
      </div>
    </aside>
  );
}
