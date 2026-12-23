import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'

import { repositoryRoot, scratchPath, taskpaneOutput } from './scripts/scratch.mjs'

function developmentTls(env) {
  const cert = env.WORD_GPT_DEV_TLS_CERT_FILE
  const key = env.WORD_GPT_DEV_TLS_KEY_FILE
  if (Boolean(cert) !== Boolean(key)) throw new Error('Set both development TLS file paths.')
  return cert && key ? { cert: readFileSync(cert), key: readFileSync(key), minVersion: 'TLSv1.2' } : undefined
}

export default defineConfig(({ command, mode }) => {
  if (command === 'build' && existsSync(new URL('./public/team-prompts.json', import.meta.url)))
    throw new Error('Keep team-prompts.json outside public/ and deploy it separately on the private site.')
  const env = loadEnv(mode, repositoryRoot, 'WORD_GPT_')
  const port = env.WORD_GPT_TASKPANE_PORT ?? '3000'
  if (command === 'serve' && (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535))
    throw new Error('WORD_GPT_TASKPANE_PORT must be an integer from 1 to 65535.')
  // Office manifests use a fixed origin: fail instead of silently changing ports.
  const loopback = {
    host: '127.0.0.1',
    port: Number(port),
    strictPort: true,
    https: command === 'serve' ? developmentTls(env) : undefined,
  }
  return {
    root: fileURLToPath(new URL('./apps/taskpane', import.meta.url)),
    publicDir: fileURLToPath(new URL('./public', import.meta.url)),
    envDir: repositoryRoot,
    cacheDir: process.env.WORD_GPT_SCRATCH ? scratchPath('cache', 'taskpane-vite') : undefined,
    plugins: [vue()],
    resolve: {
      alias: [{ find: '@', replacement: fileURLToPath(new URL('./apps/taskpane/src', import.meta.url)) }],
    },
    server: loopback,
    preview: loopback,
    build: { target: 'es2022', outDir: taskpaneOutput(), emptyOutDir: true },
  }
})
