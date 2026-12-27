import { useMemo, useState } from "react";
import {
  PART_CATALOG,
  PART_CATEGORIES,
  type PartBlueprint,
  type PartCategory,
} from "./catalog";
import { getPartThumbnails } from "./geometry";

interface AssetDrawerProps {
  theme: "light" | "dark";
  lang: "en" | "th";
  onAddPart: (bp: PartBlueprint) => void;
  onClose: () => void;
}

export default function AssetDrawer({
  theme,
  lang,
  onAddPart,
  onClose,
}: AssetDrawerProps) {
  const [category, setCategory] = useState<PartCategory | "all">("all");
  const [query, setQuery] = useState("");

  const thumbnails = useMemo(() => getPartThumbnails(theme), [theme]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PART_CATALOG.filter((bp) => {
      if (category !== "all" && bp.category !== category) return false;
      if (!q) return true;
      return (
        bp.label.toLowerCase().includes(q) ||
        bp.labelTh.toLowerCase().includes(q) ||
        bp.type.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  return (
    <aside className="asset-drawer">
      <div className="pane-titlebar">
        <span>{lang === "th" ? "คลังชิ้นส่วน 3D" : "3D Asset Library"}</span>
        <button className="pane-close-btn" onClick={onClose} title="Hide Library">
          ×
        </button>
      </div>

      <div className="asset-search-box">
        <input
          className="eng-input"
          style={{ height: 24, fontSize: 11 }}
          placeholder={lang === "th" ? "ค้นหา มอเตอร์, สายพาน, เซ็นเซอร์..." : "Search parts..."}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="asset-cat-list">
        {PART_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            className={`asset-cat-btn ${category === cat.id ? "active" : ""}`}
            onClick={() => setCategory(cat.id)}
          >
            {lang === "th" ? cat.labelTh : cat.label}
          </button>
        ))}
      </div>

      <div className="pane-scroll asset-grid-wrap">
        <div className="asset-grid">
          {filtered.map((bp) => {
            const imgSrc = thumbnails[bp.type];
            const w = (bp.baseDims[0] * bp.defaultScale[0]).toFixed(1);
            const h = (bp.baseDims[1] * bp.defaultScale[1]).toFixed(1);
            const d = (bp.baseDims[2] * bp.defaultScale[2]).toFixed(1);
            return (
              <button
                key={bp.type}
                className="asset-card"
                onClick={() => onAddPart(bp)}
                title={
                  lang === "th"
                    ? `คลิกเพื่อวาง ${bp.labelTh}`
                    : `Click to add ${bp.label}`
                }
              >
                <div className="asset-thumb">
                  {imgSrc ? (
                    <img src={imgSrc} alt={bp.label} draggable={false} />
                  ) : (
                    <span className="mono" style={{ fontSize: 10, color: "var(--text-muted)" }}>
                      3D
                    </span>
                  )}
                </div>
                <div className="asset-card-name">
                  {lang === "th" ? bp.labelTh : bp.label}
                </div>
                <div className="asset-card-dim mono">
                  {w}×{h}×{d}m
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
