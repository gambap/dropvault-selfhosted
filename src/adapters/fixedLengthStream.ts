// Portable Web Streams equivalent of Cloudflare Workers' FixedLengthStream.
// Enforces that the exact expected byte count is written through the stream.

export class FixedLengthStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(expectedLength: number) {
    if (!Number.isSafeInteger(expectedLength) || expectedLength < 0) {
      throw new RangeError(`Invalid expectedLength: ${expectedLength}`);
    }

    let bytesWritten = 0;

    super({
      transform(chunk, controller) {
        const view = chunk instanceof Uint8Array
          ? chunk
          : new Uint8Array(chunk as ArrayBufferLike);
        bytesWritten += view.byteLength;
        if (bytesWritten > expectedLength) {
          controller.error(
            new TypeError(`Stream exceeded fixed length of ${expectedLength} bytes (received ${bytesWritten})`)
          );
          return;
        }
        controller.enqueue(view);
      },
      flush(controller) {
        if (bytesWritten !== expectedLength) {
          controller.error(
            new TypeError(`Stream ended early: expected ${expectedLength} bytes, received ${bytesWritten}`)
          );
        }
      },
    });
  }
}
