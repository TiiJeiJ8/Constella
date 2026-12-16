import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import electron from 'vite-plugin-electron'
import path from 'path'
import net from 'node:net'
import fs from 'node:fs'
import pkg from './package.json'

// Windows can reserve a whole port range (including 5173) without a listener.
// Vite retries occupied ports, but EACCES from a reserved port stops startup.
async function availableDevPort(): Promise<number> {
  function probe(port: number): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = net.createServer()
      server.once('error', reject)
      server.listen(port, '0.0.0.0', () => {
        const address = server.address()
        const selected = typeof address === 'object' && address ? address.port : port
        server.close(error => error ? reject(error) : resolve(selected))
      })
    })
  }
  try {
    return await probe(5173)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EACCES' && code !== 'EADDRINUSE') throw error
    const selected = await probe(0)
    console.info(`[vite] Port 5173 is unavailable (${code}); using port ${selected}.`)
    return selected
  }
}

// https://vite.dev/config/
export default defineConfig(async ({ command }) => ({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version)
  },
  plugins: [
    {
      name: 'startup-build-report',
      writeBundle(_options: unknown, bundle: import('rollup').OutputBundle) {
        const entry = Object.values(bundle).find(chunk => chunk.type === 'chunk' && chunk.isEntry)
        const js = new Set<string>(), css = new Set<string>()
        const visit = (name: string) => {
          if (js.has(name)) return
          const chunk = bundle[name]
          if (!chunk || chunk.type !== 'chunk') return
          js.add(name)
          for (const file of (chunk as typeof chunk & { viteMetadata?: { importedCss: Set<string> } }).viteMetadata?.importedCss || []) css.add(file)
          chunk.imports.forEach(visit)
        }
        if (entry) visit(entry.fileName)
        const bytes = (names: Set<string>) => [...names].reduce((sum, name) => sum + fs.statSync(path.resolve('dist', name)).size, 0)
        fs.mkdirSync('.cache/startup-optimization', { recursive: true })
        fs.writeFileSync('.cache/startup-optimization/frontend-entry.json', JSON.stringify({ js: [...js], css: [...css], jsBytes: bytes(js), cssBytes: bytes(css) }, null, 2))
      }
    },
    {
      name: 'katex-woff2-only',
      enforce: 'pre' as const,
      transform(code: string, id: string) {
        const file = id.split('?')[0]!.replaceAll('\\', '/')
        if (!file.includes('/node_modules/katex/dist/') || !file.endsWith('.css') || id.includes('?raw')) return
        return code.replace(/src\s*:\s*([^}]+)(?=})/g, (all: string, sources: string) => {
          const woff2 = /url\([^)]*\.woff2\)\s*format\(['"]woff2['"]\)/.exec(sources)?.[0]
          return woff2 ? `src:${woff2}` : all
        })
      }
    },
    vue(),
    electron([
      {
        entry: 'electron/main.ts',
        onstart: ({ startup }) => startup(['.']),
        vite: {
          build: {
            outDir: 'dist-electron',
            rollupOptions: {
              external: ['electron']
            }
          }
        }
      },
      {
        onstart: ({ startup }) => startup(['.']),
        vite: {
          build: {
            lib: { entry: 'electron/preload.ts', formats: ['cjs'], fileName: () => 'preload.js' },
            outDir: 'dist-electron',
            rollupOptions: {
              external: ['electron']
            }
          }
        }
      }
    ])
  ],
  base: './',
  optimizeDeps: { entries: ['index.html'] },
  server: {
    watch: {
      ignored: ['**/.cache/**', '**/release/**', '**/dist-electron/**', '**/.npm-cache/**', '**/.electron-server-runtime*/**', '**/.electron-node-runtime*/**']
    },
    port: command === 'serve' ? await availableDevPort() : 5173,
    strictPort: false
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@muyajs/core': path.resolve(__dirname, 'vendor/muya/src/index.ts')
    }
  }
}))
