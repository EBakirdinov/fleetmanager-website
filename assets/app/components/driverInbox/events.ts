/**
 * "The office's driver inbox moved": a thread was read, a message sent or a
 * report answered. The sidebar badge and the conversation list listen, so
 * they follow at once instead of waiting for their next poll.
 */
const EVENT = "driver-inbox:changed";

export function notifyDriverInboxChanged(): void {
  window.dispatchEvent(new Event(EVENT));
}

/** Returns the unsubscribe, ready to hand back from an effect. */
export function onDriverInboxChanged(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
