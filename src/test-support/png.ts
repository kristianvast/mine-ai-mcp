import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";

type Image = { readonly png: Uint8Array; readonly width: number; readonly height: number };

export function pixels({ png, width, height }: Image) {
  const buffer = Buffer.from(png);
  assert.equal(buffer.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.deepEqual([buffer.readUInt32BE(16), buffer.readUInt32BE(20)], [width, height]);
  const chunks: Buffer[] = [];
  for (let at = 8; at + 12 <= buffer.length;) {
    const length = buffer.readUInt32BE(at);
    if (buffer.toString("ascii", at + 4, at + 8) === "IDAT") chunks.push(buffer.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const stride = 1 + width * 4;
  const data = inflateSync(Buffer.concat(chunks));
  assert.equal(data.length, height * stride);
  for (let y = 0; y < height; y++) assert.equal(data[y * stride], 0);
  return (x: number, y: number): readonly [number, number, number, number] => {
    const i = y * stride + 1 + x * 4;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
  };
}
