import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createJimp } from "@jimp/core";
import png from "@jimp/js-png";
import { methods as resizeMethods } from "@jimp/plugin-resize";

const Jimp = createJimp({ formats: [png], plugins: [resizeMethods] });
// Keep the original, edge-to-edge artwork in the renderer. Native macOS icons
// need breathing room: an 824px face centered on the 1024px icon canvas.
// Always regenerate from the original so repeated runs never add more padding.
const artwork = await Jimp.read(fileURLToPath(new URL("../frontend/src/assets/praxa-app-icon.png", import.meta.url)));
const canvasSize = 1024;
const faceSize = 824;
const inset = (canvasSize - faceSize) / 2;
const icon = new Jimp({ width: canvasSize, height: canvasSize, color: 0x00000000 });
icon.composite(artwork.resize({ w: faceSize, h: faceSize }), inset, inset);
const assetUrl = new URL("../src/app/assets/", import.meta.url);
await writeFile(new URL("praxa-app-icon.png", assetUrl), await icon.getBuffer("image/png"));

// PNG-backed ICNS representations cover standard and Retina Dock/Finder sizes.
const representations = [
  ["icp4", 16], ["icp5", 32], ["icp6", 64], ["ic07", 128],
  ["ic08", 256], ["ic09", 512], ["ic10", 1024],
  ["ic11", 32], ["ic12", 64], ["ic13", 256], ["ic14", 512],
];
const chunks = [];
for (const [type, size] of representations) {
  const image = icon.clone().resize({ w: size, h: size });
  const data = await image.getBuffer("image/png");
  const header = Buffer.alloc(8);
  header.write(type, 0, "ascii");
  header.writeUInt32BE(data.length + header.length, 4);
  chunks.push(header, data);
}
const header = Buffer.alloc(8);
header.write("icns", 0, "ascii");
header.writeUInt32BE(header.length + chunks.reduce((total, chunk) => total + chunk.length, 0), 4);
await writeFile(new URL("praxa-app-icon.icns", assetUrl), Buffer.concat([header, ...chunks]));
