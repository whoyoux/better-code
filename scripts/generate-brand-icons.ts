#!/usr/bin/env node
// Renders every Better Code app icon from the vector mark below: the macOS, Linux,
// Windows and web exports in assets/, the Icon Composer layers, and the web
// favicons in apps/web/public. Run `vp run icons:generate` after changing the mark.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { Command } from "effect/cli";
import sharp from "sharp";

import { encodePngIco, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";

/** The "B" mark on a 100×100 grid; draw it with fill-rule="evenodd" so the bowls stay open. */
export const MARK_PATH = "M16 14H56C71 14 80 22 80 34C80 42 76 47 70 50C79 53 84 60 84 70C84 81 75 86 60 86H16ZM33 28V44H54C60 44 63 41 63 36C63 31 60 28 54 28ZM33 57V72H56C63 72 67 69 67 64.5C67 60 63 57 56 57Z";

interface Palette {
  readonly from: string;
  readonly to: string;
}

const PALETTES = {
  prod: { from: "#6D5DFC", to: "#18B9C4" },
  dev: { from: "#F97316", to: "#F43F5E" },
  nightly: { from: "#1E293B", to: "#6366F1" },
} as const satisfies Record<string, Palette>;

type Brand = keyof typeof PALETTES;

const FILE_PREFIX: Record<Brand, string> = {
  prod: "better-black",
  dev: "blueprint",
  nightly: "nightly",
};

const MAC_PREFIX: Record<Brand, string> = {
  prod: "black",
  dev: "blueprint",
  nightly: "nightly",
};

/** A square icon. `inset` leaves a transparent margin (macOS safe area); `radius` rounds the body. */
function iconSvg(palette: Palette, options: { inset: number; radius: number }): string {
  const size = 1024;
  const body = size - options.inset * 2;
  const markSize = body * 0.56;
  const markOffset = options.inset + (body - markSize) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${palette.from}"/>
      <stop offset="1" stop-color="${palette.to}"/>
    </linearGradient>
  </defs>
  <rect x="${options.inset}" y="${options.inset}" width="${body}" height="${body}" rx="${options.radius}" fill="url(#bg)"/>
  <svg x="${markOffset}" y="${markOffset}" width="${markSize}" height="${markSize}" viewBox="0 0 100 100">
    <path d="${MARK_PATH}" fill="#FFFFFF" fill-rule="evenodd"/>
  </svg>
</svg>`;
}

/** The Icon Composer foreground layer: the mark alone on a 128pt canvas. */
function composerLayerSvg(): string {
  return `<svg width="128" height="128" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">
  <svg x="34" y="34" width="60" height="60" viewBox="0 0 100 100">
    <path d="${MARK_PATH}" fill="#FFFFFF" fill-rule="evenodd"/>
  </svg>
</svg>
`;
}

function composerBackgroundSvg(palette: Palette): string {
  return `<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${palette.from}"/>
      <stop offset="1" stop-color="${palette.to}"/>
    </linearGradient>
  </defs>
  <rect width="1024" height="1024" fill="url(#bg)"/>
</svg>
`;
}

const render = (svg: string, size: number) =>
  Effect.promise(() =>
    sharp(Buffer.from(svg), { density: 72 * (size / 1024) * 4 })
      .resize(size, size)
      .png()
      .toBuffer(),
  );

const generateBrand = Effect.fn("generateBrand")(function* (root: string, brand: Brand) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const palette = PALETTES[brand];
  const dir = path.join(root, "assets", brand);
  const prefix = FILE_PREFIX[brand];

  const fullBleed = iconSvg(palette, { inset: 0, radius: 0 });
  const rounded = iconSvg(palette, { inset: 0, radius: 225 });
  // macOS before Tahoe: an 824px body inset 100px, with the squircle-like radius Apple uses.
  const mac = iconSvg(palette, { inset: 100, radius: 185 });

  const write = (name: string, data: Uint8Array | string) =>
    fs.writeFile(
      path.join(dir, name),
      typeof data === "string" ? new TextEncoder().encode(data) : data,
    );

  yield* write(`${MAC_PREFIX[brand]}-macos-1024.png`, yield* render(mac, 1024));
  yield* write(`${MAC_PREFIX[brand]}-universal-1024.png`, yield* render(rounded, 1024));
  yield* write(`${MAC_PREFIX[brand]}-ios-1024.png`, yield* render(fullBleed, 1024));

  const web = {
    [`${prefix}-web-apple-touch-180.png`]: 180,
    [`${prefix}-web-favicon-16x16.png`]: 16,
    [`${prefix}-web-favicon-32x32.png`]: 32,
    [`${prefix}-web-icon-192x192.png`]: 192,
    [`${prefix}-web-icon-512x512.png`]: 512,
  };
  for (const [name, size] of Object.entries(web)) {
    yield* write(name, yield* render(rounded, size));
  }

  const icoImages = [];
  for (const size of WINDOWS_ICON_SIZES) {
    icoImages.push({ size, contents: yield* render(rounded, size) });
  }
  yield* write(`${prefix}-windows.ico`, encodePngIco(icoImages));
  const faviconImages = [];
  for (const size of [16, 32, 48]) {
    faviconImages.push({ size, contents: yield* render(rounded, size) });
  }
  yield* write(`${prefix}-web-favicon.ico`, encodePngIco(faviconImages));

  const assetsDir = path.join(dir, "app-icon.icon", "Assets");
  yield* fs.makeDirectory(assetsDir, { recursive: true });
  yield* fs.writeFileString(path.join(assetsDir, "text.svg"), composerLayerSvg());
  yield* fs.writeFileString(path.join(assetsDir, "background.svg"), composerBackgroundSvg(palette));
});

export const generateBrandIcons = Effect.fn("generateBrandIcons")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dirname, "..");
  for (const brand of Object.keys(PALETTES) as Array<Brand>) {
    yield* generateBrand(root, brand);
  }
  // The browser favicon and splash use the development icons, as export-brand-icons.ts did.
  const publicDir = path.join(root, "apps", "web", "public");
  const devDir = path.join(root, "assets", "dev");
  const copies: Record<string, string> = {
    "apple-touch-icon.png": "blueprint-web-apple-touch-180.png",
    "favicon-16x16.png": "blueprint-web-favicon-16x16.png",
    "favicon-32x32.png": "blueprint-web-favicon-32x32.png",
    "favicon.ico": "blueprint-web-favicon.ico",
    "icon-192x192.png": "blueprint-web-icon-192x192.png",
    "icon-512x512.png": "blueprint-web-icon-512x512.png",
  };
  for (const [target, source] of Object.entries(copies)) {
    yield* fs.copyFile(path.join(devDir, source), path.join(publicDir, target));
  }
});

const command = Command.make("generate-brand-icons", {}, () => generateBrandIcons());

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
