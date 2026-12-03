import type { BrandingFontId } from "@peppol/lib/branding";

/**
 * Loads a branding font's stylesheet on demand. Each import is written out in full
 * so the bundler gives every font its own chunk: a page downloads only the font it
 * uses, and of that only the character sets its text needs. The fonts are served
 * from our own origin.
 */
const loaders: Record<BrandingFontId, () => Promise<unknown>> = {
  inter: () => import("@fontsource-variable/inter/wght.css"),
  roboto: () => import("@fontsource-variable/roboto/wght.css"),
  "open-sans": () => import("@fontsource-variable/open-sans/wght.css"),
  "source-sans-3": () => import("@fontsource-variable/source-sans-3/wght.css"),
  montserrat: () => import("@fontsource-variable/montserrat/wght.css"),
  "dm-sans": () => import("@fontsource-variable/dm-sans/wght.css"),
  nunito: () => import("@fontsource-variable/nunito/wght.css"),
  "work-sans": () => import("@fontsource-variable/work-sans/wght.css"),
  manrope: () => import("@fontsource-variable/manrope/wght.css"),
  "plus-jakarta-sans": () => import("@fontsource-variable/plus-jakarta-sans/wght.css"),
  figtree: () => import("@fontsource-variable/figtree/wght.css"),
  lora: () => import("@fontsource-variable/lora/wght.css"),
  "source-serif-4": () => import("@fontsource-variable/source-serif-4/wght.css"),
  merriweather: () => import("@fontsource-variable/merriweather/wght.css"),
};

const loaded = new Map<BrandingFontId, Promise<unknown>>();

/** Loads the font once; later calls for the same font reuse the first load. */
export function loadBrandingFont(id: BrandingFontId): Promise<unknown> {
  let load = loaded.get(id);
  if (!load) {
    load = loaders[id]().catch((error) => {
      // Text keeps the fallback fonts; a later call tries again.
      loaded.delete(id);
      console.error(`Failed to load the branding font ${id}:`, error);
    });
    loaded.set(id, load);
  }
  return load;
}
