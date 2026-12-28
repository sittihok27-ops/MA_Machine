import { type FormEvent, useEffect, useState } from "react";

export interface ProjectFileItem {
  name: string;
  size_kb: number;
  modified_at: string;
  active: boolean;
}

interface ProjectModalProps {
  mode: "new" | "open" | "saveas" | null;
  lang: "en" | "th";
  currentProject: string;
  projects: ProjectFileItem[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onCreate: (name: string, template: "coupled_laser" | "blank") => void;
  onOpen: (filename: string) => void;
  onSaveAs: (newName: string) => void;
}

export default function ProjectModal({
  mode,
  lang,
  currentProject,
  projects,
  busy,
  error,
  onClose,
  onCreate,
  onOpen,
  onSaveAs,
}: ProjectModalProps) {
  const [nameInput, setNameInput] = useState("");
  const [template, setTemplate] = useState<"coupled_laser" | "blank">("coupled_laser");

  useEffect(() => {
    if (mode === "new") {
      setNameInput("Line02_Station");
      setTemplate("coupled_laser");
    } else if (mode === "saveas") {
      const stem = currentProject.replace(/\.maproj$/i, "");
      setNameInput(`${stem}_Copy`);
    }
  }, [mode, currentProject]);

  if (!mode) return null;

  const title =
    mode === "new"
      ? lang === "th"
        ? "สร้างโปรเจกต์ใหม่ (.maproj)"
        : "New Project (.maproj)"
      : mode === "open"
      ? lang === "th"
        ? "เปิดโปรเจกต์ (.maproj)"
        : "Open Project (.maproj)"
      : lang === "th"
      ? "บันทึกเป็นไฟล์ใหม่ (Save As .maproj)"
      : "Save Project As (.maproj)";

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!nameInput.trim()) return;
    if (mode === "new") onCreate(nameInput.trim(), template);
    else if (mode === "saveas") onSaveAs(nameInput.trim());
  };

  return (
    <div className="proj-modal-backdrop" onClick={onClose}>
      <div className="proj-modal" onClick={(e) => e.stopPropagation()}>
        <div className="proj-modal-head">
          <span>{title}</span>
          <button className="pane-close-btn" onClick={onClose} title="Close">
            ×
          </button>
        </div>

        <div className="proj-modal-body">
          {mode === "open" ? (
            <>
              <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                {lang === "th"
                  ? "เลือกไฟล์ .maproj ในโฟลเดอร์ projects/ เพื่อสลับทั้ง Tag, 3D, คำสั่ง และลายเลเซอร์:"
                  : "Select a .maproj file from projects/ to switch Tags, 3D layout, Logic & Laser job:"}
              </div>

              <div className="proj-list">
                {projects.length === 0 ? (
                  <div style={{ padding: 14, textAlign: "center", fontSize: 11, color: "var(--text-muted)" }}>
                    {lang === "th" ? "ไม่พบไฟล์โปรเจกต์" : "No .maproj files found."}
                  </div>
                ) : (
                  projects.map((p) => (
                    <button
                      key={p.name}
                      className={`proj-list-item ${p.active ? "active" : ""}`}
                      disabled={busy}
                      onClick={() => onOpen(p.name)}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span className="mono" style={{ fontWeight: 700 }}>
                          {p.name}
                        </span>
                        {p.active && <span className="proj-active-badge mono">OPEN</span>}
                      </div>
                      <span className="mono" style={{ fontSize: 10, color: "var(--text-muted)" }}>
                        {p.size_kb} KB · {p.modified_at}
                      </span>
                    </button>
                  ))
                )}
              </div>

              {error && <div className="form-error">{error}</div>}

              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button className="eng-btn sm" onClick={onClose}>
                  {lang === "th" ? "ปิด" : "Close"}
                </button>
              </div>
            </>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="form-field">
                <label>{lang === "th" ? "ชื่อไฟล์โปรเจกต์" : "Project File Name"}</label>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <input
                    className="eng-input mono"
                    autoFocus
                    placeholder="e.g. Line02_Laser"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                  />
                  <span className="mono" style={{ fontSize: 11, color: "var(--accent)", fontWeight: 700 }}>
                    .maproj
                  </span>
                </div>
              </div>

              {mode === "new" && (
                <div className="form-field">
                  <label>{lang === "th" ? "แม่แบบเริ่มต้น (Template)" : "Starting Template"}</label>
                  <div className="btn-pair">
                    <button
                      type="button"
                      className={`eng-btn sm ${template === "coupled_laser" ? "primary" : ""}`}
                      onClick={() => setTemplate("coupled_laser")}
                    >
                      {lang === "th" ? "ชุดสายพาน+เลเซอร์" : "Conveyor + Laser"}
                    </button>
                    <button
                      type="button"
                      className={`eng-btn sm ${template === "blank" ? "primary" : ""}`}
                      onClick={() => setTemplate("blank")}
                    >
                      {lang === "th" ? "ฉาก 3D ว่างเปล่า" : "Blank 3D Scene"}
                    </button>
                  </div>
                </div>
              )}

              <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                {lang === "th"
                  ? "ไฟล์ .maproj 1 ไฟล์ จะเก็บครบทั้ง Tag, โครงสร้าง 3D, ล็อก Mate, บล็อกคำสั่ง, โค้ด และลายเลเซอร์"
                  : "A single .maproj file stores Tags, 3D scene, Mate links, Logic rules, Script & Laser pattern."}
              </div>

              {error && <div className="form-error">{error}</div>}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                <button type="button" className="eng-btn sm" onClick={onClose}>
                  {lang === "th" ? "ยกเลิก" : "Cancel"}
                </button>
                <button type="submit" className="eng-btn sm primary" disabled={busy || !nameInput.trim()}>
                  {busy
                    ? lang === "th"
                      ? "กำลังบันทึก..."
                      : "Working..."
                    : mode === "new"
                    ? lang === "th"
                      ? "สร้างโปรเจกต์"
                      : "Create .maproj"
                    : lang === "th"
                    ? "บันทึกเป็นไฟล์ใหม่"
                    : "Save As"}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
