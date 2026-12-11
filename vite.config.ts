import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import electron from 'vite-plugin-electron'
import path from 'path'
import net from 'node:net'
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
    vue(),
    electron([
      {
        entry: 'electron/main.ts',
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
        entry: 'electron/preload.ts',
        vite: {
          build: {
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
  server: {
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
