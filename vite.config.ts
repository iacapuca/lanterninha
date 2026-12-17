import { defineConfig, type Plugin } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { cloudflare } from '@cloudflare/vite-plugin'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import tsconfigPaths from 'vite-tsconfig-paths'

// MapLibre's worker is imported with `?url`, so it's copied as is, still naming
// a source map that isn't copied with it. Wrangler reads that comment in the
// server build's copy and refuses to deploy when the file is missing.
const dropCopiedSourceMapComments: Plugin = {
  name: 'drop-copied-source-map-comments',
  generateBundle(_options, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type !== 'asset' || !file.fileName.endsWith('.mjs')) continue
      const code = typeof file.source === 'string' ? file.source : new TextDecoder().decode(file.source)
      file.source = code.replace(/\n\/\/# sourceMappingURL=\S+\s*$/, '\n')
    }
  },
}

// Deployment target: Cloudflare Workers. The SSR environment runs inside
// workerd in dev and build, so local behaviour matches production.
// The application model (routes, loaders, server functions) does not depend
// on this: to target Node/Vercel/Netlify instead, swap `cloudflare()` for
// `nitro()` from 'nitro/vite' (or the Netlify plugin) — no app code changes.
export default defineConfig({
  plugins: [
    tsconfigPaths(),
    dropCopiedSourceMapComments,
    cloudflare({ viteEnvironment: { name: 'ssr' } }),
    tanstackStart(),
    viteReact(),
    tailwindcss(),
  ],
})
