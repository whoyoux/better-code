#!/usr/bin/env node
// Renders every Better Code app icon from the vector mark below: the macOS, Linux,
// Windows and web exports in assets/, the Icon Composer layers, and the web
// favicons in apps/web/public. Run `vp run icons:export` after changing the mark.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { Command } from "effect/cli";
import sharp from "sharp";

import {
  BRAND_MARK_BLUE,
  BRAND_MARK_PATH,
  BRAND_MARK_STROKE_WIDTH,
  BRAND_MARK_VIEW_BOX,
} from "@better-code/shared/brandMark";
import { encodePngIco, WINDOWS_ICON_SIZES } from "./lib/icon-export.ts";

const mark = (color: string) =>
  `<path d="${BRAND_MARK_PATH}" fill="none" stroke="${color}" stroke-width="${BRAND_MARK_STROKE_WIDTH}" stroke-linecap="round" stroke-linejoin="round"/>`;

interface Palette {
  readonly from: string;
  readonly to: string;
  readonly clouds: string;
}

const PALETTES = {
  prod: { from: "#081C38", to: "#163A73", clouds: "#448CDF" },
  dev: { from: "#0B1736", to: "#222268", clouds: "#6778EE" },
  nightly: { from: "#11132E", to: "#301F65", clouds: "#8068E5" },
} as const satisfies Record<string, Palette>;

const APP_ICON_LETTERS =
  "M15 25h18c10 0 16 5 16 13 0 5-3 9-7 11 6 2 9 6 9 12 0 9-7 15-17 15H15z M25 35v10h8c4 0 6-2 6-5s-2-5-6-5z M25 55v11h9c5 0 7-2 7-6s-2-5-7-5z M58 29c4-3 9-5 15-5 10 0 16 5 16 13 0 5-3 9-8 12 6 2 10 6 10 13 0 9-7 15-18 15-7 0-12-2-17-6l5-8c4 3 8 4 12 4 5 0 8-3 8-7 0-5-4-7-10-7h-5v-8h5c5 0 8-2 8-6 0-3-3-5-7-5-4 0-8 1-11 4l-5-8z";

const iconLetters = (color: string) =>
  `<path d="${APP_ICON_LETTERS}" fill="${color}" fill-rule="evenodd"/>`;

function nightSky(palette: Palette): string {
  return `<defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0.8" y2="1">
      <stop stop-color="${palette.from}"/>
      <stop offset="1" stop-color="${palette.to}"/>
    </linearGradient>
    <linearGradient id="clouds" x1="0" y1="0" x2="1" y2="1">
      <stop stop-color="${palette.clouds}" stop-opacity="0.95"/>
      <stop offset="1" stop-color="${palette.to}"/>
    </linearGradient>
  </defs>
  <rect width="100" height="100" fill="url(#sky)"/>
  <path d="M0 79c11-10 23-10 33-4 9-8 25-6 31 5 12-10 29-8 36 2v18H0z" fill="url(#clouds)"/>
  <path d="M0 92c15-7 29-8 42-1 12-7 26-9 39-4 9-5 15-5 19-4v17H0z" fill="${palette.from}" opacity="0.32"/>
  <path d="M79 9l1.5 4.5L85 15l-4.5 1.5L79 21l-1.5-4.5L73 15l4.5-1.5z" fill="#B5D9FF"/>
  <circle cx="23" cy="14" r="1.5" fill="#C5DCFF" opacity="0.8"/>
  <circle cx="50" cy="11" r="0.9" fill="#C5DCFF" opacity="0.65"/>`;
}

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
  const radius = (options.radius / body) * 100;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <svg x="${options.inset}" y="${options.inset}" width="${body}" height="${body}" viewBox="0 0 100 100">
    <defs><clipPath id="body"><rect width="100" height="100" rx="${radius}"/></clipPath></defs>
    <g clip-path="url(#body)">${nightSky(palette)}</g>
    <g transform="translate(0 1.6)" opacity="0.42">${iconLetters(palette.from)}</g>
    ${iconLetters("#F4F8FF")}
  </svg>
</svg>`;
}

/** The Icon Composer foreground layer: the mark alone on a 128pt canvas. */
function composerLayerSvg(): string {
  return `<svg width="128" height="128" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">
  <svg x="0" y="0" width="128" height="128" viewBox="0 0 100 100">
    ${iconLetters("#F4F8FF")}
  </svg>
</svg>
`;
}

function composerBackgroundSvg(palette: Palette): string {
  return `<svg width="1024" height="1024" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
  ${nightSky(palette)}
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
  yield* fs.writeFileString(
    path.join(root, "assets", "prod", "logo.svg"),
    `<svg width="88" height="47" viewBox="${BRAND_MARK_VIEW_BOX}" xmlns="http://www.w3.org/2000/svg">\n  ${mark(BRAND_MARK_BLUE)}\n</svg>\n`,
  );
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
