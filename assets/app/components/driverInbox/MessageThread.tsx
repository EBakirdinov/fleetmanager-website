import { useEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import type { DriverMessageItem } from "../../lib/api";
import { stamp } from "../../lib/driverReports";

/**
 * A conversation between a driver and the office, newest at the bottom.
 *
 * Shared by the Driver Portal and the office inbox: `mine` says which side
 * the viewer is on, so their own messages sit on the right.
 */
export default function MessageThread({ messages, mine, onSend, placeholder = "Write a message", className = "", onComposing }: {
  messages: DriverMessageItem[];
  mine: (m: DriverMessageItem) => boolean;
  onSend: (body: string) => Promise<void>;
  placeholder?: string;
  className?: string;
  /** The Driver Portal: thumb-sized controls, and word of when the driver is typing. */
  onComposing?: (typing: boolean) => void;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages.length]);

  async function send() {
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSend(body);
      setDraft("");
    } catch {
      setError("Message not sent. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`flex flex-col gap-3 ${className}`}>
      <div className="flex-1 space-y-2 overflow-y-auto">
        {messages.length === 0 && (
          <p className="text-xs text-muted-foreground text-center py-6">No messages yet.</p>
        )}
        {messages.map(m => {
          const own = mine(m);
          return (
            <div key={m.id} className={`flex flex-col ${own ? "items-end" : "items-start"}`}>
              <div
                className={`max-w-[85%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap break-words ${
                  own ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"
                }`}
              >
                {m.body}
              </div>
              <span className={`${onComposing ? "text-xs" : "text-[10px]"} text-muted-foreground mt-0.5`}>
                {own ? "" : `${m.author_name} · `}{stamp(m.created_at)}
              </span>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {error && <p className="text-xs text-red-500">{error}</p>}
      <div className="flex items-end gap-2">
        <textarea
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); }
          }}
          onFocus={() => onComposing?.(true)}
          onBlur={() => onComposing?.(false)}
          readOnly={busy}
          rows={2}
          maxLength={2000}
          placeholder={placeholder}
          className="flex-1 bg-card border border-border rounded-md px-3 py-2 text-sm resize-none"
        />
        <button
          type="button"
          // Keeps the keyboard up; losing focus would move this button mid-tap.
          onMouseDown={e => e.preventDefault()}
          onClick={() => void send()}
          disabled={busy || !draft.trim()}
          aria-label={busy ? "Sending" : "Send"}
          className={`${onComposing ? "h-11 min-w-11" : "h-10 min-w-10"} px-2.5 text-xs font-medium flex items-center justify-center rounded-md bg-primary text-primary-foreground disabled:opacity-50`}
        >
          {busy ? "Sending…" : <Send size={16} />}
        </button>
      </div>
    </div>
  );
}
