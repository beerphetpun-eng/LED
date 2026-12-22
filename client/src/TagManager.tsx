import { useState } from "react";
import { Plus, Tags, Trash2, LoaderCircle } from "lucide-react";
import type { Tag } from "./catalog-types";

export function TagManager({
  tags,
  ready,
  loadError,
  onReload,
  onCreate,
  onDelete,
}: {
  tags: Tag[];
  ready: boolean;
  loadError: string;
  onReload: () => Promise<void>;
  onCreate: (name: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [name, setName] = useState(""),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [confirm, setConfirm] = useState<string | null>(null);
  async function run(key: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(key);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  return (
    <main className="tags-page">
      <div className="section-head">
        <div>
          <h1>
            <Tags size={24} /> แท็กทรัพย์
          </h1>
          <p className="muted">
            สร้างป้ายข้อความสำหรับติดทรัพย์ เลือกได้หนึ่งแท็กต่อทรัพย์
          </p>
        </div>
      </div>
      {loadError && (
        <div className="tag-error" role="alert">
          {loadError}
          <button
            disabled={!!busy}
            onClick={() => void run("reload", onReload)}
          >
            ลองใหม่
          </button>
        </div>
      )}
      <form
        className="tag-create"
        onSubmit={(event) => {
          event.preventDefault();
          void run("create", async () => {
            await onCreate(name);
            setName("");
          });
        }}
      >
        <label>
          ชื่อแท็ก
          <input
            aria-label="ชื่อแท็กใหม่"
            value={name}
            maxLength={80}
            placeholder="เช่น ไม่มีทางออก หรือ น่าสนใจ"
            disabled={!ready || !!busy}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button className="primary" disabled={!ready || !!busy || !name.trim()}>
          {busy === "create" ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <Plus size={16} />
          )}
          เพิ่มแท็ก
        </button>
      </form>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <p className="muted">
        {tags.length} แท็ก · ติดหรือถอดได้จาก PROPERTY DETAILS
      </p>
      <div className="tag-list">
        {tags.map((tag) => (
          <article key={tag.id}>
            <div className="tag-list-name">
              <span className="tag-chip">{tag.name}</span>
              <small className="muted">ใช้กับ {tag.count} ทรัพย์</small>
            </div>
            {confirm === tag.id ? (
              <div className="tag-delete-confirm">
                <p>
                  ลบ “{tag.name}”
                  {tag.count > 0 ? ` และถอดออกจาก ${tag.count} ทรัพย์` : ""}?
                </p>
                <div>
                  <button
                    disabled={!!busy}
                    onClick={() =>
                      void run(tag.id, async () => {
                        await onDelete(tag.id);
                        setConfirm(null);
                      })
                    }
                  >
                    ยืนยันลบ
                  </button>
                  <button disabled={!!busy} onClick={() => setConfirm(null)}>
                    ยกเลิก
                  </button>
                </div>
              </div>
            ) : (
              <button
                aria-label={`ลบแท็ก ${tag.name}`}
                disabled={!!busy}
                onClick={() => setConfirm(tag.id)}
              >
                <Trash2 size={16} />
                ลบ
              </button>
            )}
          </article>
        ))}
        {ready && !tags.length && (
          <div className="empty">ยังไม่มีแท็ก เพิ่มชื่อแท็กแรกด้านบนได้เลย</div>
        )}
      </div>
    </main>
  );
}
