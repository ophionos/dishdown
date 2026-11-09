/**
 * Server-Sent Events for live list updates (DESIGN.md §9: SSE, not
 * WebSockets). The stream sends `event: change` with the new revision after
 * every write, and a comment line every KEEPALIVE_MS, because a proxy
 * (`tailscale serve`, nginx) drops a connection that stays silent too long.
 */
export const KEEPALIVE_MS = 25_000;

export interface ChangeSource {
	readonly revision: number;
	subscribe(fn: (revision: number) => void): () => void;
}

export function changeStream(source: ChangeSource, signal: AbortSignal, keepaliveMs = KEEPALIVE_MS): Response {
	const encoder = new TextEncoder();
	let cleanup = () => {};
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			const send = (text: string) => {
				try {
					controller.enqueue(encoder.encode(text));
				} catch {
					cleanup();
				}
			};
			// The current revision first, so a client that reconnects after a gap
			// can tell whether it missed a change.
			send(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ revision: source.revision })}\n\n`);
			const unsubscribe = source.subscribe((revision) => {
				send(`event: change\ndata: ${JSON.stringify({ revision })}\n\n`);
			});
			const timer = setInterval(() => send(': keepalive\n\n'), keepaliveMs);
			cleanup = () => {
				clearInterval(timer);
				unsubscribe();
				signal.removeEventListener('abort', onAbort);
				try {
					controller.close();
				} catch {
					// Already closed.
				}
			};
			const onAbort = () => cleanup();
			signal.addEventListener('abort', onAbort);
		},
		cancel() {
			cleanup();
		}
	});
	return new Response(body, {
		headers: {
			'content-type': 'text/event-stream; charset=utf-8',
			'cache-control': 'no-store',
			connection: 'keep-alive',
			// nginx would otherwise buffer the stream.
			'x-accel-buffering': 'no'
		}
	});
}
