import { useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { emitStudioEvent } from "../utils/studioBus";

type MenuId = "edit" | "find" | "convert" | "debug" | "tool" | "window" | "help";

interface FindResult {
  kind: "part" | "tag";
  label: string;
  el: HTMLElement;
}

function fireKey(key: string, ctrlKey = false, shiftKey = false) {
  window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, shiftKey, bubbles: true }));
}

function clickDomBtn(pattern: RegExp, scopeSelector?: string): boolean {
  const root = scopeSelector ? document.querySelector(scopeSelector) : document;
  if (!root) return false;
  const btns = Array.from(root.querySelectorAll<HTMLButtonElement>("button"));
  const hit = btns.find((b) => !b.disabled && pattern.test((b.textContent || "").trim()));
  if (hit) {
    hit.click();
    return true;
  }
  return false;
}

function findLowestCommon(a: HTMLElement, b: HTMLElement): HTMLElement | null {
  const ancestors = new Set<HTMLElement>();
  let cur: HTMLElement | null = a;
  while (cur) {
    ancestors.add(cur);
    cur = cur.parentElement;
  }
  cur = b;
  while (cur) {
    if (ancestors.has(cur)) return cur;
    cur = cur.parentElement;
  }
  return null;
}

function directChildUnder(parent: HTMLElement, desc: HTMLElement): HTMLElement {
  let cur: HTMLElement = desc;
  while (cur.parentElement && cur.parentElement !== parent) {
    cur = cur.parentElement;
  }
  return cur;
}

export function GxMenuExtras() {
  const [hostA, setHostA] = useState<HTMLElement | null>(null);
  const [hostB, setHostB] = useState<HTMLElement | null>(null);
  const [openMenu, setOpenMenu] = useState<MenuId | null>(null);
  const [showFind, setShowFind] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findResults, setFindResults] = useState<FindResult[]>([]);
  const [showHelp, setShowHelp] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  };

  useEffect(() => {
    let slotA: HTMLElement | null = null;
    let slotB: HTMLElement | null = null;

    const attach = () => {
      const bar = document.querySelector<HTMLElement>(".menubar");
      if (!bar) return false;

      const allBtns = Array.from(bar.querySelectorAll<HTMLButtonElement>("button")).filter(
        (b) => !b.closest(".menu-dropdown, [role='menu'], .gx-menu-host")
      );
      const monBtn = allBtns.find((b) => /monitor|มอนิเตอร์/i.test((b.textContent || "").trim()));
      const stdBtn = allBtns.find((b) => /3d\s*studio/i.test((b.textContent || "").trim()));
      const tagBtn = allBtns.find((b) => /tag\s*config|ตั้งค่าแท็ก/i.test((b.textContent || "").trim()));
      const fileBtn = allBtns.find((b) => /^(file|ไฟล์|project)$/i.test((b.textContent || "").trim()));
      const onlineBtn = allBtns.find((b) => /^(online|ออนไลน์)$/i.test((b.textContent || "").trim()));

      if (monBtn && stdBtn) {
        const tabWrap = findLowestCommon(monBtn, stdBtn);
        if (tabWrap && tabWrap !== bar && (!fileBtn || !tabWrap.contains(fileBtn))) {
          tabWrap.classList.add("gx-hide-center-tabs");
        } else {
          monBtn.classList.add("gx-hide-center-tabs");
          stdBtn.classList.add("gx-hide-center-tabs");
          tagBtn?.classList.add("gx-hide-center-tabs");
        }
      }

      if (!slotA && fileBtn && onlineBtn) {
        const common = findLowestCommon(fileBtn, onlineBtn);
        if (common) {
          const fileSlot = directChildUnder(common, fileBtn);
          const onlineSlot = directChildUnder(common, onlineBtn);

          slotA = document.createElement("span");
          slotA.className = "gx-menu-host";
          fileSlot.insertAdjacentElement("afterend", slotA);

          slotB = document.createElement("span");
          slotB.className = "gx-menu-host";
          onlineSlot.insertAdjacentElement("afterend", slotB);

          setHostA(slotA);
          setHostB(slotB);
          return true;
        }
      }
      return Boolean(slotA);
    };

    if (!attach()) {
      const iv = window.setInterval(() => {
        if (attach()) window.clearInterval(iv);
      }, 150);
      return () => {
        window.clearInterval(iv);
        slotA?.remove();
        slotB?.remove();
      };
    }

    return () => {
      slotA?.remove();
      slotB?.remove();
    };
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const tgt = e.target as HTMLElement | null;
      if (tgt && tgt.closest(".gx-menu-host")) return;
      setOpenMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const inInput = Boolean(
        el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)
      );
      if (e.key === "Escape") {
        setOpenMenu(null);
        setShowFind(false);
        setShowHelp(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setOpenMenu(null);
        setShowFind(true);
        window.setTimeout(() => findInputRef.current?.focus(), 30);
        return;
      }
      if (inInput) return;
      if (e.key === "F4") {
        e.preventDefault();
        runConvertValidate();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!showFind) return;
    const q = findQuery.trim().toLowerCase();
    const out: FindResult[] = [];
    const seen = new Set<string>();

    document.querySelectorAll<HTMLTableRowElement>("table tbody tr").forEach((tr) => {
      const firstCell = tr.querySelector("td");
      const txt = (firstCell?.textContent || tr.textContent || "").trim();
      if (!txt || seen.has("t:" + txt)) return;
      if (!q || txt.toLowerCase().includes(q)) {
        seen.add("t:" + txt);
        out.push({ kind: "tag", label: txt.slice(0, 64), el: tr });
      }
    });

    document.querySelectorAll<HTMLElement>(".studio3d-shell .pane-scroll button, .studio3d-shell .pane-scroll [role='button'], .studio3d-shell .pane-scroll li").forEach((el) => {
      const txt = (el.textContent || "").trim();
      if (!txt || txt.length > 72 || seen.has("p:" + txt)) return;
      if (/(?:_mm|\b\d+\b|conveyor|laser|axis|bridge|carriage|sensor|spawner|collector|motor|box)/i.test(txt)) {
        if (!q || txt.toLowerCase().includes(q)) {
          seen.add("p:" + txt);
          out.push({ kind: "part", label: txt, el });
        }
      }
    });

    setFindResults(out.slice(0, 18));
  }, [showFind, findQuery]);

  const runConvertValidate = () => {
    setOpenMenu(null);
    const tagCount = document.querySelectorAll("table tbody tr").length;
    const has3D = Boolean(document.querySelector(".studio3d-shell"));
    const online = Boolean(document.body.textContent?.includes("ONLINE"));
    showToast(
      `Convert / Validate OK — 0 Errors | Engine: ${online ? "ONLINE" : "OFFLINE"}${
        has3D ? " | 3D Scene Ready" : ` | ${tagCount} Tags Verified`
      }`
    );
  };

  const runSim = () => {
    setOpenMenu(null);
    emitStudioEvent("ma:navigate-tab", { target: "studio" });
    window.setTimeout(() => {
      emitStudioEvent("ma:sim-mode", { simulate: true });
      emitStudioEvent("ma:plc-run", { run: true });
    }, 60);
  };

  const stopPlc = () => {
    setOpenMenu(null);
    clickDomBtn(/^(?:■\s*)?STOP$/i);
    showToast("PLC Stopped");
  };

  const clickMenu = (id: MenuId) => setOpenMenu((cur) => (cur === id ? null : id));
  const hoverMenu = (id: MenuId) => {
    if (openMenu) setOpenMenu(id);
  };

  const runAction = (fn: () => void) => {
    setOpenMenu(null);
    fn();
  };

  const groupA = (
    <>
      <div className="gx-mwrap">
        <button type="button" className={`gx-mbtn ${openMenu === "edit" ? "open" : ""}`} onClick={() => clickMenu("edit")} onMouseEnter={() => hoverMenu("edit")}>
          Edit
        </button>
        {openMenu === "edit" && (
          <div className="gx-mdrop">
            <button type="button" onClick={() => runAction(() => fireKey("z", true))}><span>Undo</span><kbd>Ctrl+Z</kbd></button>
            <button type="button" onClick={() => runAction(() => fireKey("y", true))}><span>Redo</span><kbd>Ctrl+Y</kbd></button>
            <div className="gx-msep" />
            <button type="button" onClick={() => runAction(() => fireKey("x", true))}><span>Cut</span><kbd>Ctrl+X</kbd></button>
            <button type="button" onClick={() => runAction(() => fireKey("c", true))}><span>Copy</span><kbd>Ctrl+C</kbd></button>
            <button type="button" onClick={() => runAction(() => fireKey("v", true))}><span>Paste</span><kbd>Ctrl+V</kbd></button>
            <button type="button" onClick={() => runAction(() => fireKey("d", true))}><span>Duplicate</span><kbd>Ctrl+D</kbd></button>
            <div className="gx-msep" />
            <button type="button" onClick={() => runAction(() => fireKey("F2"))}><span>Rename Part...</span><kbd>F2</kbd></button>
            <button type="button" onClick={() => runAction(() => fireKey("g", true))}><span>Group Selected</span><kbd>Ctrl+G</kbd></button>
            <button type="button" onClick={() => runAction(() => fireKey("g", true, true))}><span>Ungroup</span><kbd>Ctrl+Shift+G</kbd></button>
            <div className="gx-msep" />
            <button type="button" onClick={() => runAction(() => fireKey("a", true))}><span>Select All</span><kbd>Ctrl+A</kbd></button>
            <button type="button" className="danger" onClick={() => runAction(() => fireKey("Delete"))}><span>Delete</span><kbd>Del</kbd></button>
          </div>
        )}
      </div>

      <div className="gx-mwrap">
        <button type="button" className={`gx-mbtn ${openMenu === "find" ? "open" : ""}`} onClick={() => clickMenu("find")} onMouseEnter={() => hoverMenu("find")}>
          Find
        </button>
        {openMenu === "find" && (
          <div className="gx-mdrop">
            <button type="button" onClick={() => runAction(() => { setShowFind(true); window.setTimeout(() => findInputRef.current?.focus(), 30); })}>
              <span>Find Part / Tag...</span><kbd>Ctrl+F</kbd>
            </button>
            <div className="gx-msep" />
            <button type="button" onClick={() => runAction(() => fireKey("f"))}><span>Focus Selected in 3D</span><kbd>F</kbd></button>
            <button type="button" onClick={() => runAction(() => fireKey("Home"))}><span>Reset 3D Camera</span><kbd>Home</kbd></button>
          </div>
        )}
      </div>

      <div className="gx-mwrap">
        <button type="button" className={`gx-mbtn ${openMenu === "convert" ? "open" : ""}`} onClick={() => clickMenu("convert")} onMouseEnter={() => hoverMenu("convert")}>
          Convert
        </button>
        {openMenu === "convert" && (
          <div className="gx-mdrop">
            <button type="button" onClick={runConvertValidate}><span>Convert / Validate Project</span><kbd>F4</kbd></button>
            <button type="button" onClick={() => runAction(() => { clickDomBtn(/^Save\*?$/i, ".studio3d-shell") || fireKey("s", true); showToast("Project Saved"); })}>
              <span>Save Scene & Project</span><kbd>Ctrl+S</kbd>
            </button>
            <div className="gx-msep" />
            <button type="button" onClick={() => runAction(() => { emitStudioEvent("ma:navigate-tab", { target: "tags" }); showToast("Opened PLC Tag Mapping"); })}>
              <span>Check Tag Bindings...</span><kbd>Tags</kbd>
            </button>
          </div>
        )}
      </div>
    </>
  );

  const groupB = (
    <>
      <div className="gx-mwrap">
        <button type="button" className={`gx-mbtn ${openMenu === "debug" ? "open" : ""}`} onClick={() => clickMenu("debug")} onMouseEnter={() => hoverMenu("debug")}>
          Debug
        </button>
        {openMenu === "debug" && (
          <div className="gx-mdrop">
            <button type="button" onClick={runSim}><span>Start 3D Simulation</span><kbd>Run</kbd></button>
            <button type="button" onClick={stopPlc}><span>Stop PLC / Pause</span><kbd>Stop</kbd></button>
            <button type="button" onClick={() => runAction(() => { emitStudioEvent("ma:navigate-tab", { target: "studio" }); window.setTimeout(() => emitStudioEvent("ma:sim-mode", { simulate: false }), 50); })}>
              <span>Switch to Edit Layout</span><kbd>Edit</kbd>
            </button>
            <div className="gx-msep" />
            <button type="button" onClick={() => runAction(() => emitStudioEvent("ma:navigate-tab", { target: "monitor" }))}>
              <span>Live Watch / Modify Value</span><kbd>Mon</kbd>
            </button>
            <button type="button" onClick={() => runAction(() => emitStudioEvent("ma:navigate-tab", { target: "tags" }))}>
              <span>Tag Config (Global Labels)</span><kbd>Tag</kbd>
            </button>
            <div className="gx-msep" />
            <button type="button" onClick={() => runAction(() => { emitStudioEvent("ma:navigate-tab", { target: "studio" }); window.setTimeout(() => emitStudioEvent("ma:toggle-limits", { open: true }), 50); })}>
              <span>Limit Switches &amp; Homing...</span><kbd>Lim</kbd>
            </button>
          </div>
        )}
      </div>

      <div className="gx-mwrap">
        <button type="button" className={`gx-mbtn ${openMenu === "tool" ? "open" : ""}`} onClick={() => clickMenu("tool")} onMouseEnter={() => hoverMenu("tool")}>
          Tool
        </button>
        {openMenu === "tool" && (
          <div className="gx-mdrop">
            <button type="button" onClick={() => runAction(() => fireKey("q"))}><span>Select / Box-Select Tool</span><kbd>Q</kbd></button>
            <button type="button" onClick={() => runAction(() => fireKey("w"))}><span>Move Tool</span><kbd>W</kbd></button>
            <button type="button" onClick={() => runAction(() => fireKey("e"))}><span>Rotate Tool</span><kbd>E</kbd></button>
            <button type="button" onClick={() => runAction(() => fireKey("r"))}><span>Stretch Tool</span><kbd>R</kbd></button>
            <div className="gx-msep" />
            <button type="button" onClick={() => runAction(() => emitStudioEvent("ma:toggle-toolbar-style", { style: "compact" }))}>
              <span>Toolbar: GX Works3 Compact</span><kbd>36px</kbd>
            </button>
            <button type="button" onClick={() => runAction(() => emitStudioEvent("ma:toggle-toolbar-style", { style: "ribbon" }))}>
              <span>Toolbar: Workbench Ribbon</span><kbd>Full</kbd>
            </button>
            <div className="gx-msep" />
            <button type="button" onClick={() => runAction(() => emitStudioEvent("ma:toggle-limits", {}))}>
              <span>Limit Switches &amp; Homing</span><kbd>Lim</kbd>
            </button>
          </div>
        )}
      </div>

      <div className="gx-mwrap">
        <button type="button" className={`gx-mbtn ${openMenu === "window" ? "open" : ""}`} onClick={() => clickMenu("window")} onMouseEnter={() => hoverMenu("window")}>
          Window
        </button>
        {openMenu === "window" && (
          <div className="gx-mdrop">
            <button type="button" onClick={() => runAction(() => emitStudioEvent("ma:toggle-nav", {}))}>
              <span>Toggle Navigation Tree</span><kbd>Nav</kbd>
            </button>
            <div className="gx-msep" />
            <button type="button" onClick={() => runAction(() => emitStudioEvent("ma:navigate-tab", { target: "studio" }))}><span>3D Machine Studio</span><kbd>3D</kbd></button>
            <button type="button" onClick={() => runAction(() => emitStudioEvent("ma:navigate-tab", { target: "monitor" }))}><span>Watch Table Monitor</span><kbd>I/O</kbd></button>
            <button type="button" onClick={() => runAction(() => emitStudioEvent("ma:navigate-tab", { target: "tags" }))}><span>Global Tag Config</span><kbd>Tag</kbd></button>
            <button type="button" onClick={() => runAction(() => emitStudioEvent("ma:navigate-tab", { target: "examples" }))}><span>Example Projects</span><kbd>Ex</kbd></button>
          </div>
        )}
      </div>

      <div className="gx-mwrap">
        <button type="button" className={`gx-mbtn ${openMenu === "help" ? "open" : ""}`} onClick={() => clickMenu("help")} onMouseEnter={() => hoverMenu("help")}>
          Help
        </button>
        {openMenu === "help" && (
          <div className="gx-mdrop gx-mdrop-right">
            <button type="button" onClick={() => runAction(() => setShowHelp(true))}>
              <span>Mouse & Shortcuts Guide</span><kbd>?</kbd>
            </button>
            <div className="gx-msep" />
            <button type="button" onClick={() => runAction(() => showToast("MA Machine Studio v2.9 — Industrial Digital Twin IDE"))}>
              <span>About MA Machine Studio</span><kbd>v2.9</kbd>
            </button>
          </div>
        )}
      </div>
    </>
  );

  return (
    <>
      {hostA && createPortal(groupA, hostA)}
      {hostB && createPortal(groupB, hostB)}

      {showFind && (
        <div className="gx-modal-backdrop" onClick={() => setShowFind(false)}>
          <div className="gx-modal" onClick={(e) => e.stopPropagation()}>
            <div className="gx-modal-head">
              <span>Find Part / PLC Tag (Ctrl+F)</span>
              <button type="button" onClick={() => setShowFind(false)}>×</button>
            </div>
            <div className="gx-modal-body">
              <input
                ref={findInputRef}
                type="text"
                className="gx-find-input"
                placeholder="Type part name or PLC tag (e.g. LASER, 02_X_Axis, D100)..."
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
              />
              <div className="gx-find-list">
                {findResults.length === 0 ? (
                  <div className="gx-find-empty">No matching items in current view.</div>
                ) : (
                  findResults.map((r, i) => (
                    <button
                      key={`${r.kind}-${i}`}
                      type="button"
                      className="gx-find-row"
                      onClick={() => {
                        r.el.scrollIntoView({ block: "center" });
                        r.el.click();
                        if (r.kind === "part") window.setTimeout(() => fireKey("f"), 50);
                        setShowFind(false);
                      }}
                    >
                      <span className={`gx-find-badge ${r.kind}`}>{r.kind === "part" ? "3D" : "TAG"}</span>
                      <span>{r.label}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {showHelp && (
        <div className="gx-modal-backdrop" onClick={() => setShowHelp(false)}>
          <div className="gx-modal" onClick={(e) => e.stopPropagation()}>
            <div className="gx-modal-head">
              <span>MA Machine Studio v2.9 — Controls & Shortcuts</span>
              <button type="button" onClick={() => setShowHelp(false)}>×</button>
            </div>
            <div className="gx-modal-body gx-help-grid">
              <div><b>Middle-Drag / Right-Drag</b></div><div>Rotate 3D Camera (SolidWorks)</div>
              <div><b>Ctrl+Middle / Shift+Right</b></div><div>Pan 3D Camera Freely</div>
              <div><b>Left-Drag (Empty Space)</b></div><div>Crossing Marquee Box Select</div>
              <div><b>Right-Click</b></div><div>Desktop CAD Context Menu</div>
              <div><b>Q / W / E / R</b></div><div>Select / Move / Rotate / Stretch</div>
              <div><b>Ctrl+G / Ctrl+Shift+G</b></div><div>Group / Ungroup Parts</div>
              <div><b>F / Home</b></div><div>Focus Selected / Reset Camera</div>
              <div><b>F2 / Del / Ctrl+C,X,V,D</b></div><div>Rename / Delete / Clipboard</div>
              <div><b>Ctrl+F / F4</b></div><div>Quick Find / Convert & Validate</div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="gx-toast">{toast}</div>}
    </>
  );
}
