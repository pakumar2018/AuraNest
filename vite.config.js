import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
// PREVIEW=1 builds one self-contained HTML file (fonts inlined) for sharing the look-and-feel preview.
export default defineConfig({ plugins: process.env.PREVIEW ? [viteSingleFile()] : [] });
