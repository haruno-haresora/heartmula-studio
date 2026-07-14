import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const backendEntry = resolve(root, 'server', 'index.js')
const viteEntry = resolve(root, 'node_modules', 'vite', 'bin', 'vite.js')

for (const required of [backendEntry, viteEntry]) {
  if (!existsSync(required)) {
    console.error(`Missing required web runtime file: ${required}`)
    console.error('Run npm install before starting the local web app.')
    process.exit(1)
  }
}

const children = [
  spawn(process.execPath, [backendEntry], {
    cwd: root,
    env: { ...process.env, HEARTMULA_WEB_PORT: process.env.HEARTMULA_WEB_PORT || '4174' },
    stdio: 'inherit',
  }),
  spawn(process.execPath, [viteEntry], {
    cwd: root,
    stdio: 'inherit',
  }),
]

let stopping = false

function stop(exitCode = 0) {
  if (stopping) return
  stopping = true
  for (const child of children) {
    if (!child.killed) child.kill()
  }
  setTimeout(() => process.exit(exitCode), 250).unref()
}

for (const child of children) {
  child.on('error', (error) => {
    console.error(error)
    stop(1)
  })
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(`A local web process stopped (${signal || `exit ${code ?? 1}`}).`)
      stop(code ?? 1)
    }
  })
}

process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
