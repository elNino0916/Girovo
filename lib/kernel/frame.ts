// The wall around a module (docs/modules.md, "The wall").
//
// A module's worker does not start in the page. The page puts up a frame
// for it that is sealed twice, by the engine and not by script:
//
//   sandbox="allow-scripts"   the frame is an origin of its own that is no
//                             origin at all. Nothing of Girovo's is in its
//                             reach: no storage, no cookie, no bridge to the
//                             shell, and no address of Girovo's answers it.
//   a content security policy with no address in it: script, workers and
//                             requests only from blob: addresses the module
//                             makes itself. No fetch, no socket, no import
//                             leads anywhere else, whatever the script does.
//
// The kernel's worker half is started inside that frame from its text, and
// every worker it starts in turn is under the same policy. The page talks to
// the worker over a message port handed through the frame, so the frame
// itself carries nothing but the start and a crash.
//
// The script lockdown in worker.ts stays underneath: it gives a library a
// plain refusal to read where the policy alone would give a network error.

import type { WorkerLike } from './host.ts';
import type { FromWorker, ToWorker } from './protocol.ts';

/** What the frame, and so every worker in it, may load: its own blob: and data: bytes, and WebAssembly. */
export const FRAME_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob: 'wasm-unsafe-eval'",
  'worker-src blob:',
  'child-src blob:',
  'connect-src blob: data:',
  'img-src blob: data:',
  'font-src blob: data:',
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

/**
 * The frame's whole document. Its script waits for the kernel's text and a
 * port, starts the worker from the text and hands the port on. It reads
 * nothing else and passes nothing else.
 */
const FRAME = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${FRAME_POLICY}"><script>
addEventListener('message', function start(event) {
  if (event.source !== parent || !event.data || typeof event.data.kernel !== 'string' || !event.ports[0]) return;
  removeEventListener('message', start);
  var told = function (message) { parent.postMessage({ girovoFrame: 'error', message: String(message) }, '*'); };
  try {
    var worker = new Worker(URL.createObjectURL(new Blob([event.data.kernel], { type: 'text/javascript' })), { name: String(event.data.name) });
    worker.onerror = function (e) { told(e.message || 'the worker stopped'); };
    worker.postMessage({ t: 'port' }, [event.ports[0]]);
  } catch (e) { told(e && e.message || e); }
});
parent.postMessage({ girovoFrame: 'ready' }, '*');
</script>`;

const kernels = new Map<string, Promise<string>>();
/** The kernel's worker half as text, fetched once: the frame starts it from a blob, since no address reaches into the frame. */
function kernelText(url: string): Promise<string> {
  let text = kernels.get(url);
  if (!text) {
    text = fetch(url).then((answer) => {
      if (!answer.ok) throw new Error(`the kernel's worker script is not there (${answer.status})`);
      return answer.text();
    });
    // A failed fetch is tried again at the next start.
    text.catch(() => kernels.delete(url));
    kernels.set(url, text);
  }
  return text;
}

/** A module's worker behind the wall. To the host it is a worker like any other. */
export class SealedWorker implements WorkerLike {
  onmessage: ((event: { data: FromWorker }) => void) | null = null;
  onerror: ((event: { message?: string }) => void) | null = null;
  private readonly frame: HTMLIFrameElement;
  private readonly port: MessagePort;
  private readonly heard: (event: MessageEvent) => void;
  private gone = false;

  constructor(kernelUrl: string, name: string) {
    const channel = new MessageChannel();
    this.port = channel.port1;
    this.port.onmessage = (event) => this.onmessage?.(event as { data: FromWorker });
    const frame = document.createElement('iframe');
    this.frame = frame;
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.title = '';
    frame.style.display = 'none';
    frame.srcdoc = FRAME;
    let handed = false;
    this.heard = (event) => {
      // The frame has no origin to tell it by: only its own window is taken for it.
      if (event.source !== frame.contentWindow || this.gone) return;
      const said = event.data as { girovoFrame?: string; message?: unknown } | null;
      if (said?.girovoFrame === 'error') this.onerror?.({ message: typeof said.message === 'string' ? said.message.slice(0, 500) : undefined });
      else if (said?.girovoFrame === 'ready' && !handed) {
        handed = true;
        kernelText(kernelUrl).then(
          (kernel) => !this.gone && frame.contentWindow?.postMessage({ kernel, name }, '*', [channel.port2]),
          (err) => this.onerror?.({ message: err instanceof Error ? err.message : 'the kernel could not be read' }),
        );
      }
    };
    window.addEventListener('message', this.heard);
    document.body.append(frame);
  }

  postMessage(message: ToWorker, transfer: Transferable[] = []): void {
    this.port.postMessage(message, transfer);
  }

  terminate(): void {
    this.gone = true;
    window.removeEventListener('message', this.heard);
    this.port.close();
    // Taking the frame away ends every worker in it.
    this.frame.remove();
  }
}
