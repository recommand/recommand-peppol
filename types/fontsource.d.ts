// The branding fonts are loaded as stylesheets (components/branding-fonts.ts). Only
// their side effect matters: they register the font. The packages' own declarations
// need a compiler option the repository does not use, so their weight stylesheets
// are declared here instead.
declare module "@fontsource-variable/*/wght.css";
