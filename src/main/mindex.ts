import { app } from 'electron'
import { spawn } from 'child_process'
import { readFileSync } from 'fs'
import { connect, type Socket } from 'net'
import { join } from 'path'

// Client for mindex's local API: JSON-RPC 2.0, one message per line, over a
// socket only this user can reach. Mindex owns library data (bookmarks, tags,
// what is hidden); minlay asks for it here and never opens mindex's database.
//
// If mindex is not running it is started with --background, which gives it no
// window. Whether to use any of this is the caller's decision (the
// "Integrate with Mindex" preference); this file only knows how.

const PROTOCOL_VERSION = 1
const CONNECT_TIMEOUT_MS = 500
const LAUNCH_WAIT_MS = 10_000
const REQUEST_TIMEOUT_MS = 5_000
/** After a failed attempt, how long before mindex is tried (and started) again. */
const RETRY_AFTER_MS = 30_000

interface Discovery {
  protocol: number
  socket: string
  exec: string[]
}

interface Pending {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}

let socket: Socket | null = null
let connecting: Promise<boolean> | null = null
let lastFailure = 0
let nextId = 1
const pending = new Map<number, Pending>()
let onNotification: (method: string, params: Record<string, unknown>) => void = () => {}
let onDisconnected: () => void = () => {}

export function setMindexListeners(listeners: {
  notification(method: string, params: Record<string, unknown>): void
  disconnected(): void
}): void {
  onNotification = listeners.notification
  onDisconnected = listeners.disconnected
}

/** Written by mindex each time it starts. Missing means mindex is not installed. */
function readDiscovery(): Discovery | null {
  try {
    const path = join(app.getPath('appData'), 'min-shared', 'mindex.json')
    const data = JSON.parse(readFileSync(path, 'utf8')) as Partial<Discovery>
    if (data.protocol !== PROTOCOL_VERSION || typeof data.socket !== 'string') return null
    if (!Array.isArray(data.exec) || data.exec.length === 0) return null
    return data as Discovery
  } catch {
    return null
  }
}

export function isMindexAvailable(): boolean {
  return readDiscovery() !== null
}

export function isMindexConnected(): boolean {
  return socket !== null
}

function open(path: string): Promise<Socket | null> {
  return new Promise((resolve) => {
    const candidate = connect(path)
    const timer = setTimeout(() => {
      candidate.destroy()
      resolve(null)
    }, CONNECT_TIMEOUT_MS)
    candidate.once('connect', () => {
      clearTimeout(timer)
      resolve(candidate)
    })
    candidate.once('error', () => {
      clearTimeout(timer)
      resolve(null)
    })
  })
}

function attach(connected: Socket): void {
  socket = connected
  connected.setEncoding('utf8')
  let buffer = ''
  connected.on('data', (chunk: string) => {
    buffer += chunk
    let newline: number
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line) handleLine(line)
    }
  })
  connected.on('error', () => {})
  connected.on('close', () => {
    if (socket !== connected) return
    socket = null
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer)
      entry.reject(new Error('Mindex disconnected'))
      pending.delete(id)
    }
    onDisconnected()
  })
}

function handleLine(line: string): void {
  let message: {
    id?: number
    method?: string
    params?: Record<string, unknown>
    result?: unknown
    error?: { message?: string }
  }
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  if (typeof message.method === 'string') {
    onNotification(message.method, message.params ?? {})
    return
  }
  const entry = message.id !== undefined ? pending.get(message.id) : undefined
  if (!entry) return
  pending.delete(message.id!)
  clearTimeout(entry.timer)
  if (message.error) entry.reject(new Error(message.error.message ?? 'Mindex error'))
  else entry.resolve(message.result)
}

async function establish(): Promise<boolean> {
  const discovery = readDiscovery()
  if (!discovery) return false

  let connected = await open(discovery.socket)
  if (!connected) {
    // Not running: start it with no window and wait for the socket to appear.
    try {
      const [command, ...args] = discovery.exec
      spawn(command, [...args, '--background'], { detached: true, stdio: 'ignore' }).unref()
    } catch (err) {
      console.error('mindex: could not start mindex', err)
      return false
    }
    const deadline = Date.now() + LAUNCH_WAIT_MS
    while (!connected && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 250))
      connected = await open(discovery.socket)
    }
    if (!connected) return false
  }

  attach(connected)
  try {
    const hello = await mindexRequest<{ protocol: number }>('hello', { client: 'minlay' })
    if (hello.protocol !== PROTOCOL_VERSION) throw new Error('Protocol mismatch')
    return true
  } catch (err) {
    console.error('mindex: handshake failed', err)
    disconnectMindex()
    return false
  }
}

/**
 * Makes sure there is a live connection, starting mindex if it has to.
 * Resolves false when mindex is not installed or could not be reached.
 */
export function connectMindex(): Promise<boolean> {
  if (socket) return Promise.resolve(true)
  if (connecting) return connecting
  if (Date.now() - lastFailure < RETRY_AFTER_MS) return Promise.resolve(false)
  connecting = establish().then((ok) => {
    connecting = null
    lastFailure = ok ? 0 : Date.now()
    return ok
  })
  return connecting
}

export function disconnectMindex(): void {
  const current = socket
  socket = null
  current?.destroy()
}

/** Rejects when not connected, on an error reply, or after a timeout. */
export function mindexRequest<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const target = socket
  if (!target) return Promise.reject(new Error('Mindex is not connected'))
  return new Promise<T>((resolve, reject) => {
    const id = nextId++
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`Mindex did not answer ${method}`))
    }, REQUEST_TIMEOUT_MS)
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
    target.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
}
