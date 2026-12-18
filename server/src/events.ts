export type EventListener = (event: string, data: unknown) => void;

/** In-process pub/sub bridging store/tools changes to SSE clients. */
export class EventBus {
  private readonly listeners = new Set<EventListener>();

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(event: string, data: unknown): void {
    for (const listener of this.listeners) {
      try {
        listener(event, data);
      } catch {
        // a broken client must not break the mutation that produced the event
      }
    }
  }
}
