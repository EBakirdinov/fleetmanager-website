import { useCallback, useEffect, useRef, useState } from "react";
import { apiDriverInboxSend, apiDriverInboxThread, type DriverMessageItem } from "../../lib/api";
import { notifyDriverInboxChanged } from "./events";
import MessageThread from "./MessageThread";

interface OfficeThreadProps {
  driverId: number;
  loadId: number | null;
  className?: string;
  /** Called after the thread is (re)read, so a caller can refresh its unread counts. */
  onRead?: () => void;
}

/**
 * The office's side of one conversation with a driver. Opening it marks the
 * driver's messages read; a slow poll shows new ones while it stays open.
 *
 * Keyed by the conversation, so a draft or a send still in flight stays with
 * the thread it was written in when the caller switches to another one.
 */
export default function OfficeThread(props: OfficeThreadProps) {
  return <Conversation key={`${props.driverId}-${props.loadId ?? "general"}`} {...props} />;
}

function Conversation({ driverId, loadId, className = "", onRead }: OfficeThreadProps) {
  const [messages, setMessages] = useState<DriverMessageItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** Newest message already announced, so an idle poll announces nothing. */
  const seenRef = useRef<number | null>(null);

  const refresh = useCallback(() => {
    apiDriverInboxThread(driverId, loadId)
      .then(r => {
        setMessages(r.messages);
        setError(null);
        onRead?.();
        const newest = r.messages[r.messages.length - 1]?.id ?? 0;
        if (seenRef.current !== newest) {
          seenRef.current = newest;
          notifyDriverInboxChanged();
        }
      })
      .catch(() => setError("This conversation could not be loaded."));
  // onRead is a notification, not an input; leaving it out keeps the poll steady.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driverId, loadId]);

  useEffect(() => {
    refresh();
    const t = window.setInterval(refresh, 20000);
    return () => window.clearInterval(t);
  }, [refresh]);

  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      {error && <p className="text-xs font-mono text-red-400">{error}</p>}
      <MessageThread
        className="flex-1 min-h-0"
        messages={messages}
        mine={m => !m.from_driver}
        placeholder="Message the driver (sent by email and in the portal)"
        onSend={async body => {
          const m = await apiDriverInboxSend(driverId, body, loadId);
          // A poll may have brought it in already.
          setMessages(prev => (prev.some(x => x.id === m.id) ? prev : [...prev, m]));
          notifyDriverInboxChanged();
        }}
      />
    </div>
  );
}
