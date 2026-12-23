import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function localAudioFixture() {
  const rate = 16000;
  const seconds = 24;
  const bytes = rate * seconds * 2;
  const wav = Buffer.alloc(44 + bytes);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + bytes, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(bytes, 40);
  for (let frame = 0; frame < rate * seconds; frame++) {
    const t = frame / rate;
    const envelope = Math.min(1, t * 10, (seconds - t) * 10);
    wav.writeInt16LE(
      Math.round(Math.sin(t * Math.PI * 2 * 440) * 600 * envelope),
      44 + frame * 2,
    );
  }
  return { name: "DMusic local test.wav", mimeType: "audio/wav", buffer: wav };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const {name, buffer} = localAudioFixture();
  await mkdir("test-results", { recursive: true });
  const path = resolve("test-results", name);
  await writeFile(path, buffer);
  console.log(path);
}
