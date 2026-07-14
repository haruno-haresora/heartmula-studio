import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import {
  ALLOWED_ORIGINS,
  API_VERSION,
  CAPABILITIES,
  DEFAULT_HOST,
  DEFAULT_PORT,
  HttpError,
  MAX_JSON_BYTES,
  assertPlainObject,
  boundedString,
  contentType,
  isPathInside,
  safeSpaPath,
} from './core.js'
import { WebRuntime } from './operations.js'

const SERVER_DIRECTORY = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_DIST_ROOT = path.resolve(SERVER_DIRECTORY, '..', 'dist')

function securityHeaders() {
  return {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  }
}

function json(response, status, value, method = 'GET', extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(value))
  response.writeHead(status, {
    ...securityHeaders(),
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    ...extraHeaders,
  })
  if (method === 'HEAD') response.end()
  else response.end(body)
}

function methodAllowed(request, allowed) {
  if (!allowed.includes(request.method)) {
    throw new HttpError(405, 'Method not allowed.')
  }
}

export function parseByteRange(value, size) {
  if (!value) return null
  if (typeof value !== 'string' || !/^bytes=\d*-\d*$/.test(value) || value.includes(',')) {
    throw new HttpError(416, 'The requested byte range is invalid.')
  }
  const [startText, endText] = value.slice('bytes='.length).split('-')
  if (!startText && !endText) throw new HttpError(416, 'The requested byte range is invalid.')
  let start
  let end
  if (!startText) {
    const suffix = Number(endText)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) throw new HttpError(416, 'The requested byte range is invalid.')
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(startText)
    end = endText ? Number(endText) : size - 1
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) {
      throw new HttpError(416, 'The requested byte range is outside the audio file.')
    }
    end = Math.min(end, size - 1)
  }
  return { start, end }
}

async function readJson(request) {
  const contentTypeHeader = request.headers['content-type'] || ''
  if (!/^application\/json(?:\s*;|$)/i.test(contentTypeHeader)) {
    throw new HttpError(415, 'POST requests must use application/json.')
  }
  const declaredLength = Number(request.headers['content-length'])
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BYTES) {
    throw new HttpError(413, 'The JSON request body is too large.')
  }
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > MAX_JSON_BYTES) throw new HttpError(413, 'The JSON request body is too large.')
    chunks.push(chunk)
  }
  if (length === 0) throw new HttpError(400, 'A JSON request body is required.')
  try {
    return JSON.parse(Buffer.concat(chunks, length).toString('utf8'))
  } catch {
    throw new HttpError(400, 'The request body is not valid JSON.')
  }
}

function validateHost(request) {
  const host = String(request.headers.host || '').toLowerCase()
  const port = request.socket.localPort
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
    throw new HttpError(403, 'The Host header is not allowed.')
  }
}

function validateOrigin(request, allowedOrigins) {
  const origin = request.headers.origin
  const port = request.socket.localPort
  const productionOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`])
  if (origin !== undefined && !allowedOrigins.has(origin) && !productionOrigins.has(origin)) {
    throw new HttpError(403, 'The request Origin is not allowed.')
  }
  if (request.method === 'POST' && !origin) throw new HttpError(403, 'A local UI Origin header is required.')
  return origin
}

function validateSessionToken(request, expected) {
  const supplied = request.headers['x-heartmula-token']
  if (typeof supplied !== 'string' || supplied.length !== expected.length) {
    throw new HttpError(403, 'The web runtime session token is missing or invalid.')
  }
  const suppliedBytes = Buffer.from(supplied)
  const expectedBytes = Buffer.from(expected)
  if (suppliedBytes.length !== expectedBytes.length || !timingSafeEqual(suppliedBytes, expectedBytes)) {
    throw new HttpError(403, 'The web runtime session token is missing or invalid.')
  }
}

function corsHeaders(origin) {
  return origin
    ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }
    : {}
}

async function serveAudio(request, response, url, runtime, origin) {
  methodAllowed(request, ['GET', 'HEAD'])
  const encodedPath = url.searchParams.get('path') || ''
  const token = url.searchParams.get('token') || ''
  const audio = await runtime.resolveSignedAudio(encodedPath, token)
  let range
  try {
    range = parseByteRange(request.headers.range, audio.stats.size)
  } catch (error) {
    if (error.status === 416) {
      json(response, 416, { error: error.message }, request.method, {
        ...corsHeaders(origin),
        'Content-Range': `bytes */${audio.stats.size}`,
      })
      return
    }
    throw error
  }
  const start = range?.start ?? 0
  const end = range?.end ?? audio.stats.size - 1
  const headers = {
    ...securityHeaders(),
    ...corsHeaders(origin),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
    'Content-Length': Math.max(0, end - start + 1),
    'Content-Type': contentType(audio.path),
    'Cross-Origin-Resource-Policy': 'same-site',
  }
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${audio.stats.size}`
  response.writeHead(range ? 206 : 200, headers)
  if (request.method === 'HEAD') {
    response.end()
    return
  }
  const stream = createReadStream(audio.path, { start, end })
  stream.on('error', () => response.destroy())
  stream.pipe(response)
}

async function serveSpa(request, response, url, rawPathname, distRoot) {
  methodAllowed(request, ['GET', 'HEAD'])
  let canonicalRoot
  try {
    canonicalRoot = await fs.realpath(distRoot)
  } catch {
    throw new HttpError(503, 'The production web app has not been built yet.')
  }
  const decodedSegments = rawPathname.split('/').map((segment) => {
    try {
      return decodeURIComponent(segment)
    } catch {
      throw new HttpError(400, 'The requested URL contains invalid escaping.')
    }
  })
  if (decodedSegments.some((segment) => segment.startsWith('.'))) throw new HttpError(404, 'Not found.')
  let candidate = safeSpaPath(canonicalRoot, rawPathname)
  let stats = await fs.stat(candidate).catch(() => null)
  if (!stats?.isFile()) {
    if (path.extname(rawPathname)) throw new HttpError(404, 'Not found.')
    candidate = path.join(canonicalRoot, 'index.html')
    stats = await fs.stat(candidate).catch(() => null)
  }
  if (!stats?.isFile()) throw new HttpError(404, 'Not found.')
  const canonicalFile = await fs.realpath(candidate)
  if (!isPathInside(canonicalRoot, canonicalFile)) throw new HttpError(404, 'Not found.')
  const headers = {
    ...securityHeaders(),
    'Cache-Control': path.basename(canonicalFile) === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
    'Content-Length': stats.size,
    'Content-Security-Policy': "default-src 'self'; base-uri 'self'; connect-src 'self'; font-src 'self' data:; form-action 'none'; frame-ancestors 'none'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'",
    'Content-Type': contentType(canonicalFile),
  }
  response.writeHead(200, headers)
  if (request.method === 'HEAD') response.end()
  else createReadStream(canonicalFile).on('error', () => response.destroy()).pipe(response)
}

export function createRequestHandler({
  runtime,
  distRoot = DEFAULT_DIST_ROOT,
  allowedOrigins = ALLOWED_ORIGINS,
  sessionToken = randomBytes(32).toString('base64url'),
} = {}) {
  if (!runtime) throw new Error('A WebRuntime is required.')
  return async (request, response) => {
    let origin
    try {
      validateHost(request)
      origin = validateOrigin(request, allowedOrigins)
      if (request.method === 'OPTIONS') {
        if (!origin) throw new HttpError(403, 'A local UI Origin header is required.')
        response.writeHead(204, {
          ...securityHeaders(),
          ...corsHeaders(origin),
          'Access-Control-Allow-Headers': 'Content-Type, X-HeartMuLa-Token',
          'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
          'Access-Control-Max-Age': '600',
        })
        response.end()
        return
      }
      const url = new URL(request.url || '/', `http://${request.headers.host}`)
      const rawPathname = (request.url || '/').split(/[?#]/, 1)[0]
      const route = url.pathname
      if (route === '/api/health') {
        methodAllowed(request, ['GET', 'HEAD'])
        const spa = await fs.access(path.join(distRoot, 'index.html')).then(() => true, () => false)
        const capabilities = { ...CAPABILITIES, pickers: runtime.pickersAvailable === true, spa }
        json(response, 200, { ok: true, name: 'HeartMuLa Web Runtime', version: API_VERSION, target: 'web', sessionToken, capabilities }, request.method, corsHeaders(origin))
        return
      }
      if (route.startsWith('/api/') && route !== '/api/audio') validateSessionToken(request, sessionToken)
      if (route === '/api/capabilities') {
        methodAllowed(request, ['GET', 'HEAD'])
        const spa = await fs.access(path.join(distRoot, 'index.html')).then(() => true, () => false)
        json(response, 200, { ...CAPABILITIES, pickers: runtime.pickersAvailable === true, spa }, request.method, corsHeaders(origin))
        return
      }
      if (route === '/api/audio') {
        await serveAudio(request, response, url, runtime, origin)
        return
      }
      if (route === '/api/environments') {
        methodAllowed(request, ['GET', 'HEAD'])
        json(response, 200, await runtime.probeEnvironments(), request.method, corsHeaders(origin))
        return
      }
      if (route.startsWith('/api/')) {
        methodAllowed(request, ['POST'])
        const body = assertPlainObject(await readJson(request))
        let result
        if (route === '/api/probe/repository') {
          result = await runtime.probeRepository(body.repositoryPath)
        } else if (route === '/api/probe/environment') {
          result = await runtime.probeEnvironment(body.setup)
        } else if (route === '/api/setup') {
          result = await runtime.runSetup(body)
        } else if (route === '/api/generate') {
          result = await runtime.generate(body)
        } else if (route === '/api/picker/directory') {
          boundedString(body.title ?? '', 'Picker title', { max: 120 })
          result = await runtime.pickDirectory()
        } else if (route === '/api/picker/python') {
          boundedString(body.title ?? '', 'Picker title', { max: 120 })
          result = await runtime.pickPython()
        } else if (route === '/api/audio/url') {
          result = await runtime.audioUrlForPath(body.path, body.galleryPath)
        } else if (route === '/api/gallery/scan') {
          result = await runtime.scanGallery(body)
        } else {
          throw new HttpError(404, 'API route not found.')
        }
        json(response, 200, result, request.method, corsHeaders(origin))
        return
      }
      await serveSpa(request, response, url, rawPathname, distRoot)
    } catch (error) {
      if (response.headersSent) {
        response.destroy()
        return
      }
      const status = error instanceof HttpError ? error.status : 500
      const message = status === 500 ? 'The web runtime encountered an unexpected error.' : error.message
      json(response, status, { error: message }, request.method, corsHeaders(origin))
      if (status === 500) console.error(error)
    }
  }
}

export async function createRuntimeServer(options = {}) {
  const runtime = options.runtime ?? await new WebRuntime({ appData: options.appData }).initialize()
  const handler = createRequestHandler({
    runtime,
    distRoot: options.distRoot,
    allowedOrigins: options.allowedOrigins,
    sessionToken: options.sessionToken,
  })
  return { runtime, server: http.createServer(handler) }
}

export async function startServer({ host = DEFAULT_HOST, port = DEFAULT_PORT, ...options } = {}) {
  if (host !== DEFAULT_HOST) throw new Error('HeartMuLa Web Runtime may only bind to 127.0.0.1.')
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('The server port is invalid.')
  const instance = await createRuntimeServer(options)
  await new Promise((resolve, reject) => {
    instance.server.once('error', reject)
    instance.server.listen(port, host, resolve)
  })
  return instance
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rawPort = process.env.HEARTMULA_WEB_PORT || String(DEFAULT_PORT)
  const port = Number(rawPort)
  const instance = await startServer({ port })
  console.log(`HeartMuLa Web Runtime listening at http://${DEFAULT_HOST}:${port}`)
  const shutdown = () => instance.server.close(() => process.exit(0))
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}
