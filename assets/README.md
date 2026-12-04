# Brand icons

`scripts/generate-brand-icons.ts` is the source of truth for every app icon. It draws the ">_" mark on a gradient and renders the macOS, Linux, Windows, and web exports in `prod/`, `dev/`, and `nightly/`, plus the favicons in `apps/web/public`.

Run `vp run icons:export` from the repository root after changing the mark or the colors.

The `app-icon.icon` folders are Icon Composer projects that mirror the same mark for anyone who wants to design a Liquid Glass icon by hand. The build does not read them.
