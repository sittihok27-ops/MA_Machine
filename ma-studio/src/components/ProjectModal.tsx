export interface ExampleProjectItem {
  id: string;
  filename: string;
  title: string;
  title_th: string;
  desc: string;
  desc_th: string;
  badge: string;
  part_count: number;
  tag_count: number;
}

interface ProjectModalProps {
  open: boolean;
  lang: "en" | "th";
  examples: ExampleProjectItem[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onSelectExample: (exampleId: string) => void;
  onNewBlank: () => void;
  onBrowseDisk: () => void;
}

export default function ProjectModal({
  open,
  lang,
  examples,
  busy,
  error,
  onClose,
  onSelectExample,
  onNewBlank,
  onBrowseDisk,
}: ProjectModalProps) {
  if (!open) return null;

  return (
    <div className="proj-modal-backdrop" onClick={onClose}>
      <div className="proj-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="proj-modal-head">
          <span>
            {lang === "th"
              ? "คลังตัวอย่างโปรเจกต์ (.maproj Examples)"
              : "Built-in Example Projects (.maproj)"}
          </span>
          <button className="pane-close-btn" onClick={onClose} title="Close">
            ×
          </button>
        </div>

        <div className="proj-modal-body">
          <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
            {lang === "th"
              ? "เลือกโปรเจกต์ตัวอย่างเพื่อทดลองจำลองหรือศึกษาการผูก Tag — หากต้องการสร้างเครื่องจักรเองตั้งแต่ศูนย์ กด 'เริ่มจากฉากเปล่า' ด้านล่าง"
              : "Pick an example station to test or learn from. To build your own machine from scratch, start a blank project below."}
          </div>

          <div className="example-card-list">
            {examples.length === 0 ? (
              <div style={{ padding: 16, textAlign: "center", fontSize: 11, color: "var(--text-muted)" }}>
                {lang === "th" ? "กำลังโหลดรายการตัวอย่าง..." : "Loading examples..."}
              </div>
            ) : (
              examples.map((ex) => (
                <button
                  key={ex.id}
                  className="example-card"
                  disabled={busy}
                  onClick={() => onSelectExample(ex.id)}
                >
                  <div className="example-card-top">
                    <span className="example-card-title">
                      {lang === "th" ? ex.title_th : ex.title}
                    </span>
                    <span className="proj-active-badge mono">{ex.badge}</span>
                  </div>
                  <div className="example-card-desc">
                    {lang === "th" ? ex.desc_th : ex.desc}
                  </div>
                  <div className="example-card-meta mono">
                    <span>{ex.filename}</span>
                    <span>
                      {ex.part_count} 3D parts · {ex.tag_count} tags
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>

          {error && <div className="form-error">{error}</div>}

          <div className="example-modal-footer">
            <div style={{ display: "flex", gap: 6 }}>
              <button className="eng-btn sm primary" disabled={busy} onClick={onNewBlank}>
                + {lang === "th" ? "เริ่มจากฉากเปล่า (0 ชิ้น)" : "New Blank Project"}
              </button>
              <button className="eng-btn sm" disabled={busy} onClick={onBrowseDisk}>
                {lang === "th" ? "เปิดไฟล์จากเครื่อง..." : "Browse Folder..."}
              </button>
            </div>
            <button className="eng-btn sm" onClick={onClose}>
              {lang === "th" ? "ปิด" : "Close"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
