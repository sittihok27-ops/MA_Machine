import { useMemo, useState, useEffect, useRef } from "react";
import {
  PART_CATALOG,
  PART_CATEGORIES,
  type CustomCategoryItem,
  type CustomPartItem,
  type PartBlueprint,
  type PartCategory,
} from "./catalog";

interface AssetDrawerProps {
  theme?: "light" | "dark";
  lang?: "en" | "th";
  customParts?: CustomPartItem[];
  customCategories?: CustomCategoryItem[];
  onAddPart: (bp: PartBlueprint) => void;
  onAddCustomPart?: (part: CustomPartItem) => void;
  onEditCustomPart?: (part: CustomPartItem) => void;
  onDeleteCustomPart?: (part: CustomPartItem) => void;
  onClose: () => void;

  apiBase?: string;
  onImportModel?: (model: { filename: string; url: string; ext: string; scale?: number }) => void;
}

const CAT_BADGE_COLOR: Record<PartCategory, string> = {
  workpiece: "#0284c7",
  machining: "#d97706",
  conveyor: "#2563eb",
  drive: "#16a34a",
  sensor: "#9333ea",
  structure: "#64748b",
};

export default function AssetDrawer({
  apiBase = "http://127.0.0.1:8000",
  onImportModel,
  lang = "en",
  customParts = [],
  customCategories = [],
  onAddPart,
  onAddCustomPart,
  onEditCustomPart,
  onDeleteCustomPart,
  onClose,
}: AssetDrawerProps) {
  const [activeCat, setActiveCat] = useState<string>("all");
  const [query, setQuery] = useState("");
  const isTh = lang === "th";

  const totalCount = PART_CATALOG.length + customParts.length;

  const filteredCustom = useMemo(() => {
    const q = query.trim().toLowerCase();
    return customParts.filter((p) => {
      if (activeCat !== "all" && p.category !== activeCat) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.desc || "").toLowerCase().includes(q) ||
        p.baseType.toLowerCase().includes(q)
      );
    });
  }, [customParts, activeCat, query]);

  const filteredBuiltIn = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PART_CATALOG.filter((p) => {
      if (activeCat !== "all" && p.category !== activeCat) return false;
      if (!q) return true;
      return (
        p.labelEn.toLowerCase().includes(q) ||
        p.labelTh.toLowerCase().includes(q) ||
        p.type.toLowerCase().includes(q)
      );
    });
  }, [activeCat, query]);

  const getCategoryColor = (catId: string) =>
    CAT_BADGE_COLOR[catId as PartCategory] ?? "#0f766e";

  const getCategoryLabel = (part: CustomPartItem) => {
    if (part.categoryLabel) return part.categoryLabel;
    const foundCustom = customCategories.find((c) => c.id === part.category);
    if (foundCustom) return foundCustom.label;
    const foundBuiltIn = PART_CATEGORIES.find((c) => c.id === part.category);
    if (foundBuiltIn) return isTh ? foundBuiltIn.labelTh : foundBuiltIn.labelEn;
    return part.category;
  };

  /* v2.6 Imported 3D Models (.STL / .GLB) */
  const modelFileRef = useRef<HTMLInputElement | null>(null);
  const [uploadedModels, setUploadedModels] = useState<
    Array<{ filename: string; ext: string; size_kb: number; url: string }>
  >([]);
  const [modelUploading, setModelUploading] = useState(false);
  const [modelUploadMsg, setModelUploadMsg] = useState("");
  const [importScale, setImportScale] = useState<number>(3);

  const fetchUploadedModels = async () => {
    try {
      const res = await fetch(`${apiBase.replace(/\/+$/, "")}/api/models`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.models)) {
        setUploadedModels(data.models);
      }
    } catch {
      /* ignore offline */
    }
  };

  useEffect(() => {
    fetchUploadedModels();
  }, [apiBase]);

  const handleModelUpload = async (file: File) => {
    setModelUploading(true);
    setModelUploadMsg("");
    try {
      const base = apiBase.replace(/\/+$/, "");
      const res = await fetch(
        `${base}/api/models/upload?filename=${encodeURIComponent(file.name)}`,
        { method: "POST", body: file }
      );
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setModelUploadMsg(data.detail || "Upload failed");
      } else {
        setModelUploadMsg(
          lang === "th" ? `นำเข้า ${data.filename} สำเร็จ` : `Imported ${data.filename}`
        );
        await fetchUploadedModels();
        onImportModel?.({ filename: data.filename, url: data.url, ext: data.ext, scale: importScale });
      }
    } catch {
      setModelUploadMsg(
        lang === "th" ? "ติดต่อ Core Engine ไม่ได้" : "Cannot reach Core Engine"
      );
    } finally {
      setModelUploading(false);
      if (modelFileRef.current) modelFileRef.current.value = "";
    }
  };

  const handleDeleteUploadedModel = async (filename: string) => {
    try {
      const base = apiBase.replace(/\/+$/, "");
      await fetch(`${base}/api/models/${encodeURIComponent(filename)}`, {
        method: "DELETE",
      });
      await fetchUploadedModels();
    } catch {
      /* ignore */
    }
  };

  return (
    <aside className="asset-drawer">
      <div className="pane-titlebar">
        <span>
          {isTh ? `คลังชิ้นส่วน 3D (${totalCount} แบบ)` : `3D Parts Library (${totalCount})`}
        </span>
        <button className="pane-close-btn" onClick={onClose} title="Close">
          ×
        </button>
      </div>

      <div
        style={{
          padding: 6,
          borderBottom: "1px solid var(--border-subtle)",
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <input
          className="eng-input"
          style={{ height: 24, fontSize: 11 }}
          placeholder={isTh ? "ค้นหา สว่าน, อลูมิเนียม, ชิ้นที่สร้างเอง..." : "Search drill, custom parts..."}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
          {PART_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              className={`eng-btn sm ${activeCat === cat.id ? "primary" : ""}`}
              style={{ height: 20, padding: "0 6px", fontSize: 10 }}
              onClick={() => setActiveCat(cat.id)}
            >
              {isTh ? cat.labelTh : cat.labelEn}
            </button>
          ))}
          {customCategories.map((cat) => (
            <button
              key={cat.id}
              className={`eng-btn sm custom-cat-pill ${activeCat === cat.id ? "primary" : ""}`}
              style={{ height: 20, padding: "0 6px", fontSize: 10 }}
              onClick={() => setActiveCat(cat.id)}
            >
              ★ {cat.label}
            </button>
          ))}
        </div>
      </div>
      {/* v2.6 Import 3D Model (.STL / .GLB) */}
      <div
        style={{
          padding: "8px 10px",
          borderBottom: "1px solid var(--border-subtle, #1e293b)",
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <input
            ref={modelFileRef}
            type="file"
            accept=".stl,.glb,.gltf"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleModelUpload(f);
            }}
          />
          <button
            type="button"
            className="eng-btn"
            disabled={modelUploading}
            style={{
              flex: 1,
              fontSize: 12,
              padding: "6px 8px",
              borderColor: "var(--accent, #38bdf8)",
            }}
            onClick={() => modelFileRef.current?.click()}
          >
            {modelUploading
              ? lang === "th"
                ? "กำลังอัปโหลด 3D..."
                : "Uploading 3D..."
              : lang === "th"
              ? "+ นำเข้าไฟล์ 3D (.STL / .GLB)"
              : "+ Import 3D (.STL / .GLB)"}
          </button>
        </div>
                <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, color: "#94a3b8" }}>
            {lang === "th" ? "สเกล:" : "Scale:"}
          </span>
          {[1, 2, 3, 5, 10].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setImportScale(s)}
              style={{
                fontSize: 10,
                padding: "2px 6px",
                borderRadius: 4,
                cursor: "pointer",
                border: importScale === s ? "1px solid #38bdf8" : "1px solid #334155",
                background: importScale === s ? "rgba(56, 189, 248, 0.22)" : "transparent",
                color: importScale === s ? "#e0f2fe" : "#94a3b8",
              }}
            >
              {s}x
            </button>
          ))}
        </div>
        {modelUploadMsg && (
          <div style={{ fontSize: 11, color: "#38bdf8" }}>{modelUploadMsg}</div>
        )}
        {uploadedModels.length > 0 && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 4,
              maxHeight: 120,
              overflowY: "auto",
            }}
          >
            {uploadedModels.map((m) => (
              <div
                key={m.filename}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                  padding: "4px 6px",
                  borderRadius: 5,
                  background: "rgba(56, 189, 248, 0.08)",
                  border: "1px solid rgba(56, 189, 248, 0.25)",
                  fontSize: 11,
                }}
              >
                <span
                  style={{
                    flex: 1,
                    cursor: "pointer",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={m.filename}
                  onClick={() =>
                    onImportModel?.({ filename: m.filename, url: m.url, ext: m.ext, scale: importScale })
                  }
                >
                  📦 {m.filename} ({m.size_kb} KB)
                </span>
                <button
                  type="button"
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "#f87171",
                    cursor: "pointer",
                    fontSize: 11,
                    padding: "0 4px",
                  }}
                  title="Delete"
                  onClick={() => handleDeleteUploadedModel(m.filename)}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="pane-scroll" style={{ padding: 6, display: "flex", flexDirection: "column", gap: 5 }}>
        {/* User-Created Custom Parts (#23, #24...) */}
        {filteredCustom.length > 0 && (
          <>
            <div className="asset-section-hdr mono">
              {isTh
                ? `★ ชิ้นส่วนที่สร้างเอง (${filteredCustom.length})`
                : `★ MY CUSTOM PARTS (${filteredCustom.length})`}
            </div>
            {filteredCustom.map((part) => (
              <div
                key={part.id}
                className="asset-custom-card"
                onClick={() => onAddCustomPart?.(part)}
                title={part.desc || part.name}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis" }}>
                    {part.name}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
                    <span
                      className="mono"
                      style={{
                        fontSize: 8.5,
                        fontWeight: 800,
                        padding: "1px 4px",
                        borderRadius: 2,
                        color: "#fff",
                        background: getCategoryColor(part.category),
                        textTransform: "uppercase",
                      }}
                    >
                      {getCategoryLabel(part)}
                    </span>
                    <button
                      type="button"
                      className="bhv-mini-act"
                      title={isTh ? "แก้ไขชิ้นส่วนนี้" : "Edit custom part"}
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditCustomPart?.(part);
                      }}
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      className="bhv-mini-act danger"
                      title={isTh ? "ลบออกจากคลัง" : "Delete custom part"}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCustomPart?.(part);
                      }}
                    >
                      ×
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 10, color: "var(--text-muted)", lineHeight: 1.35 }}>
                  {part.desc ||
                    `Scale ${part.defaultScale[0]}×${part.defaultScale[1]}×${part.defaultScale[2]} · ${part.behaviors.length} blocks`}
                </div>
              </div>
            ))}
            {filteredBuiltIn.length > 0 && (
              <div className="asset-section-hdr mono" style={{ marginTop: 4 }}>
                {isTh ? "ชิ้นส่วนมาตรฐาน (22)" : "BUILT-IN PARTS (22)"}
              </div>
            )}
          </>
        )}

        {/* Built-In 22 Industrial Parts */}
        {filteredBuiltIn.map((bp) => (
          <button
            key={bp.type}
            className="asset-card"
            onClick={() => onAddPart(bp)}
            title={isTh ? bp.descTh : bp.descEn}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 3,
              padding: "7px 8px",
              textAlign: "left",
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              borderRadius: 2,
              cursor: "pointer",
              color: "var(--text-main)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
              <span style={{ fontSize: 11.5, fontWeight: 700 }}>
                {isTh ? bp.labelTh : bp.labelEn}
              </span>
              <span
                className="mono"
                style={{
                  fontSize: 8.5,
                  fontWeight: 800,
                  padding: "1px 4px",
                  borderRadius: 2,
                  color: "#fff",
                  background: CAT_BADGE_COLOR[bp.category],
                  textTransform: "uppercase",
                }}
              >
                {bp.category}
              </span>
            </div>
            <div style={{ fontSize: 10, color: "var(--text-muted)", lineHeight: 1.35 }}>
              {isTh ? bp.descTh : bp.descEn}
            </div>
          </button>
        ))}

        {filteredCustom.length === 0 && filteredBuiltIn.length === 0 && (
          <div style={{ padding: 14, textAlign: "center", fontSize: 11, color: "var(--text-muted)" }}>
            {isTh ? "ไม่พบชิ้นส่วนที่ค้นหา" : "No matching parts."}
          </div>
        )}
      </div>
    </aside>
  );
}
