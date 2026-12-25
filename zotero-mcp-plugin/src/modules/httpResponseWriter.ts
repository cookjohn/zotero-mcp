/**
 * Write an HTTP response to a socket output stream without losing bytes.
 *
 * `transport.openOutputStream(0, 0, 0)` returns the writing end of a bounded,
 * non-blocking pipe. A single synchronous write that does not fit is cut
 * short: nsIConverterOutputStream.writeString() then returns false instead of
 * throwing, so responses of roughly 1 MB and more reached the client with
 * fewer bytes than their Content-Length announced.
 *
 * nsIAsyncStreamCopier waits for the pipe to drain and continues, so the
 * promise only resolves once every byte has been handed over.
 */

declare const Cc: any;
declare const Ci: any;
declare const Components: any;

/** A client that stops reading must not keep its connection open forever. */
const STALLED_CLIENT_TIMEOUT_SECONDS = 60;

export async function writeHttpResponse(
  output: any,
  headers: string,
  body: string,
  transport?: any,
): Promise<void> {
  const bytes = new TextEncoder().encode(headers + body);

  try {
    // Only armed for the write phase: a long-running tool call legitimately
    // leaves the socket idle before the response starts.
    transport?.setTimeout?.(
      Ci.nsISocketTransport.TIMEOUT_READ_WRITE,
      STALLED_CLIENT_TIMEOUT_SECONDS,
    );
  } catch {
    // Best effort; the copy below still works without the guard.
  }

  const source = Cc["@mozilla.org/io/arraybuffer-input-stream;1"].createInstance(
    Ci.nsIArrayBufferInputStream,
  );
  source.setData(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const copier = Cc["@mozilla.org/network/async-stream-copier;1"].createInstance(
    Ci.nsIAsyncStreamCopier,
  );
  // source and sink are both segment-buffered; close both when done.
  copier.init(source, output, null, true, true, 0, true, true);

  await new Promise<void>((resolve, reject) => {
    copier.asyncCopy(
      {
        onStartRequest() {},
        onStopRequest(_request: any, status: number) {
          if (Components.isSuccessCode(status)) {
            resolve();
          } else {
            reject(
              new Error(`Response write failed (0x${(status >>> 0).toString(16)})`),
            );
          }
        },
      },
      null,
    );
  });
}
