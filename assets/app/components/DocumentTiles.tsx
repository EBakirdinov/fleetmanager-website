import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { Check, FileText, FileUp, Loader2, Paperclip, Plus, X } from "lucide-react";
import { Cell, Row } from "../lib/cells";
import { useRefData } from "../lib/data";
import {
  apiDeleteAttachment, apiUploadAttachment, attachmentUrl,
  ApiError, type AttachmentItem, type AttachmentScope,
} from "../lib/api";

/**
 * A record's paperwork — one upload tile per kind.
 *
 * Shared by loads, expenses and maintenance visits, because all three are the
 * same problem: a record that needs an open-ended number of files, each of a
 * known kind. Giving every kind its own tile means the slot says what belongs
 * in it and nobody has to classify a file after choosing it; and a tile holds
 * however many files that kind has, because a load collected from two
 * shippers really does have two bills of lading and a tyre bought on the road
 * really does come with a receipt and a warranty card.
 *
 * The kinds come from the caller, which gets them from RefData, so a kind
 * added server-side appears as a tile instead of not at all.
 *
 * ── Two modes, because an add form has no record yet ────────────────────
 *
 * A file is uploaded against a record id, and on an add form that id does not
 * exist until the user presses Create. So this stages its files in the
 * browser there and the page uploads them once the POST comes back with an
 * id; on an edit view every pick uploads immediately, the way the driver and
 * truck document fields do.
 *
 * ── What it deliberately does not do ───────────────────────────────────
 *
 * No size or format checking. The API owns both — see each document
 * controller's EXTENSIONS and MAX_BYTES — and its 400 says exactly what was
 * wrong, which is shown here verbatim. A second copy of the rules would be
 * the one that goes stale.
 */

/** A file chosen on an add form, waiting for the record it belongs to. */
export interface StagedDocument {
  /** Local identity — two files can share a name. */
  uid:  number;
  file: File;
  type: string;
}

/**
 * A hint for the file picker, not a rule — the API enforces the real list.
 * Kept loose on purpose: somebody whose scanner writes .tif should get the
 * server's answer, not a picker that silently cannot see the file.
 */
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.tif,.tiff,application/pdf,image/*";

/**
 * The same division of labour accessorials.ts makes: the API decides what is
 * valid, the caller decides what it is called. An unknown key falls back to a
 * humanized version of itself, so a kind added server-side reads properly.
 */
export function humanizeType(type: string, labels: Record<string, string> = {}): string {
  return labels[type] ?? type.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
}

/** "240 KB" — the figure somebody recognises from their own machine. */
export function sizeLabel(bytes?: number | null): string | null {
  if (!bytes) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${Math.round(bytes / 1024)} KB`;

  return `${(bytes / 1048576).toFixed(1)} MB`;
}

// ─── Tiles ───────────────────────────────────────────────────────────────────

type Props = {
  scope: AttachmentScope;
  /** The kinds to show a tile for, in order. From RefData. */
  types: string[];
  /** Display names per kind; anything missing is humanized. */
  labels?: Record<string, string>;
  /** What the kind is actually for, shown under its label. */
  hints?: Record<string, string>;
  /** False hides the pickers — an upload button nobody can use is a 403 invitation. */
  editable: boolean;
  /** Tiles per row. Four suits a full-width form section, two a drawer. */
  cols?: 1 | 2 | 3 | 4;
} & (
  | {
      /** Add form: files are held here until the record exists. */
      mode: "staged";
      staged: StagedDocument[];
      onStagedChange: (next: StagedDocument[]) => void;
    }
  | {
      /** Edit view: every change goes straight to the API. */
      mode: "live";
      parentId: number | string;
      documents: AttachmentItem[];
      /** Refetch the parent — this does not hold its own copy. */
      onChanged: () => void;
    }
);

export default function DocumentTiles(props: Props) {
  const { scope, types, labels = {}, hints = {}, editable, cols = 4 } = props;
  const { data: ref } = useRefData();

  /** Which tile or row is waiting on the network. */
  const [busy,  setBusy]  = useState<string | number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const message = (e: unknown, fallback: string): string =>
    e instanceof ApiError ? e.message : fallback;

  async function onPick(type: string, file: File) {
    setError(null);

    if (props.mode === "staged") {
      // Date.now() is unique enough for a key within one page visit — two
      // picks cannot land in the same millisecond through a file dialog.
      props.onStagedChange([...props.staged, { uid: Date.now(), file, type }]);

      return;
    }

    setBusy(type);
    try {
      await apiUploadAttachment(scope, props.parentId, file, type);
      props.onChanged();
    } catch (err) {
      setError(message(err, `Could not attach "${file.name}".`));
    } finally {
      setBusy(null);
    }
  }

  async function onRemove(docId: number) {
    if (props.mode !== "live") return;
    setBusy(docId);
    setError(null);
    try {
      await apiDeleteAttachment(scope, props.parentId, docId);
      props.onChanged();
    } catch (err) {
      setError(message(err, "Could not remove this document."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {error && (
        <div className="border border-red-500/30 bg-red-500/10 rounded px-3 py-2 text-xs font-mono text-red-400 mb-3">
          {error}
        </div>
      )}

      <Row cols={cols}>
        {types.map(type => (
          <DocSlot
            key={type}
            label={humanizeType(type, labels)}
            hint={hints[type]}
            editable={editable}
            busy={busy === type}
            onPick={file => onPick(type, file)}
            files={props.mode === "staged"
              ? props.staged
                  .filter(d => d.type === type)
                  .map(d => ({
                    key:  d.uid,
                    name: d.file.name,
                    size: sizeLabel(d.file.size),
                    note: "Uploads on save",
                    onRemove: () => props.onStagedChange(props.staged.filter(x => x.uid !== d.uid)),
                  }))
              : props.documents
                  .filter(d => d.type === type)
                  .map(d => ({
                    key:  d.id,
                    name: d.original_name,
                    size: sizeLabel(d.size_bytes),
                    href: attachmentUrl(ref?.imagesHost, scope, d),
                    busy: busy === d.id,
                    onRemove: () => onRemove(d.id),
                  }))}
          />
        ))}
      </Row>
    </>
  );
}

interface SlotFile {
  key:   number;
  name:  string;
  size?: string | null;
  note?: string | null;
  href?: string | null;
  busy?: boolean;
  onRemove: () => void;
}

/**
 * One kind of document: a picker, and what has been filed under it.
 *
 * boxed={false} because the tile is its own surface — the Cell docblock names
 * upload tiles as the case for it, and a bordered shell around a bordered
 * button draws a box around a box.
 */
function DocSlot({ label, hint, files, editable, busy = false, onPick }: {
  label: string;
  hint?: string;
  files: SlotFile[];
  editable: boolean;
  busy?: boolean;
  onPick: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement | null>(null);
  const filled = files.length > 0;

  function onChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) onPick(file);
  }

  return (
    <Cell label={label} hint={hint} as="div" boxed={false}>
      {editable && (
        <button
          type="button"
          onClick={() => !busy && input.current?.click()}
          disabled={busy}
          title={filled ? "Attach another" : "Attach"}
          className={`w-full h-10 rounded border text-[11px] font-mono flex items-center justify-center gap-1.5 transition-colors
            ${busy ? "opacity-60 cursor-wait" : "cursor-pointer"}
            ${filled
              ? "border-primary/40 bg-primary/10 text-primary hover:border-primary/60"
              : "border-dashed border-border bg-muted/40 text-muted-foreground hover:border-primary/60 hover:bg-muted/60"}`}
        >
          {busy
            ? <><Loader2 size={12} className="animate-spin" /> Attaching…</>
            : filled
              ? <><Plus size={12} /> Add another</>
              : <><FileUp size={12} /> Attach</>}
        </button>
      )}

      {/* At rest for a caller who cannot upload, the tile is the list alone —
          an upload button they cannot use is an invitation to a 403. */}
      {!editable && !filled && (
        <div className="h-10 rounded border border-dashed border-border flex items-center justify-center">
          <span className="text-[11px] font-mono text-muted-foreground/50">None</span>
        </div>
      )}

      {files.map(file => (
        <div key={file.key} className={`flex items-center gap-1.5 mt-1.5 ${file.busy ? "opacity-60" : ""}`}>
          {file.href
            ? <Check size={11} className="text-primary flex-shrink-0" />
            : <FileText size={11} className="text-muted-foreground/70 flex-shrink-0" />}

          <div className="min-w-0 flex-1">
            {file.href ? (
              <a
                href={file.href}
                target="_blank"
                rel="noopener noreferrer"
                className="block text-[11px] font-mono text-primary hover:underline truncate"
                title={file.name}
              >
                {file.name}
              </a>
            ) : (
              <span className="block text-[11px] font-mono text-foreground truncate" title={file.name}>
                {file.name}
              </span>
            )}
            <span className="text-[10px] font-mono text-muted-foreground/60">
              {[file.size, file.note].filter(Boolean).join(" · ")}
            </span>
          </div>

          {file.busy && <Loader2 size={11} className="animate-spin text-muted-foreground flex-shrink-0" />}

          {editable && !file.busy && (
            <button
              type="button"
              onClick={file.onRemove}
              title="Remove"
              className="text-muted-foreground/60 hover:text-red-400 transition-colors flex-shrink-0"
            >
              <X size={12} />
            </button>
          )}
        </div>
      ))}

      <input ref={input} type="file" accept={ACCEPT} className="hidden" onChange={onChange} />
    </Cell>
  );
}

// ─── List-row paperclip ──────────────────────────────────────────────────────

/** A document plus the scope that says where its file lives. */
export interface ScopedAttachment {
  scope: AttachmentScope;
  doc:   AttachmentItem;
}

/**
 * The Docs cell of a list row, made to open what it counts.
 *
 * One file opens straight away in a new tab; several open a small list to
 * pick from — either way nobody has to open the record to read its invoice.
 * Clicks stop here, so a row that opens a drawer on click does not also open
 * it underneath the file. The list is portalled for the same reason
 * ActionsMenu's is: the tables scroll sideways, and overflow clips anything
 * absolutely positioned inside them.
 */
export function AttachmentsCell({ files, labels = {} }: {
  files: ScopedAttachment[];
  /** Display names per document kind; anything missing is humanized. */
  labels?: Record<string, string>;
}) {
  const { data: ref } = useRefData();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const links = files.map(f => ({ ...f, href: attachmentUrl(ref?.imagesHost, f.scope, f.doc) }));

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    // Same zoom correction as ActionsMenu: <html> carries CSS zoom, and the
    // fixed-position portal is scaled by it a second time.
    const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    const rect = buttonRef.current.getBoundingClientRect();
    setPos({ top: (rect.bottom + 4) / zoom, left: rect.left / zoom });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    function onDoc(e: MouseEvent) {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target) || listRef.current?.contains(target)) return;
      close();
    }
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") close(); }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  if (!files.length) return <span className="text-[11px] text-muted-foreground/40">—</span>;

  const clip = (
    <>
      <Paperclip size={12} />
      {files.length > 1 && <span className="text-[11px] font-mono">{files.length}</span>}
    </>
  );
  const clipCls = "inline-flex items-center gap-1 px-1 -mx-1 rounded text-emerald-400 hover:text-emerald-300 hover:bg-muted transition-colors";

  // Events from the portal still bubble through React's tree, so stopping
  // them on this wrapper keeps the list's clicks off the row too.
  return (
    <span onClick={e => e.stopPropagation()}>
      {links.length === 1 && links[0].href ? (
        <a href={links[0].href} target="_blank" rel="noopener noreferrer" title={`Open ${links[0].doc.original_name}`} className={clipCls}>
          {clip}
        </a>
      ) : (
        <button ref={buttonRef} type="button" onClick={() => setOpen(o => !o)} title="View documents" className={clipCls}>
          {clip}
        </button>
      )}

      {open && pos && createPortal(
        <div
          ref={listRef}
          role="menu"
          style={{ position: "fixed", top: pos.top, left: pos.left, minWidth: 220, maxWidth: 320 }}
          className="bg-card border border-border rounded-md shadow-lg z-50 py-1"
        >
          {links.map(({ scope, doc, href }) => (
            <a
              key={`${scope}-${doc.id}`}
              role="menuitem"
              href={href ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              className={`flex items-start gap-2 px-3 py-1.5 transition-colors ${href ? "hover:bg-white/[0.04]" : "pointer-events-none opacity-50"}`}
            >
              <FileText size={11} className="text-muted-foreground mt-0.5 flex-shrink-0" />
              <span className="min-w-0">
                <span className="block text-xs font-mono text-primary truncate" title={doc.original_name}>{doc.original_name}</span>
                <span className="block text-[10px] font-mono text-muted-foreground/70">
                  {[humanizeType(doc.type, labels), sizeLabel(doc.size_bytes)].filter(Boolean).join(" · ")}
                </span>
              </span>
            </a>
          ))}
        </div>,
        document.body
      )}
    </span>
  );
}
