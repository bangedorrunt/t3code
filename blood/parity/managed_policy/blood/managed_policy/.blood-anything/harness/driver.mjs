import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import util from 'node:util'

const realOut = process.stdout.write.bind(process.stdout)
const realErr = process.stderr.write.bind(process.stderr)
const writeResponse = (value) => {
  realOut(JSON.stringify(value))
}
const frame = () => ({ out: '', err: '' })
const installCapture = (buf) => {
  const write = (chunk, encoding, cb) => {
    buf.out += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
    if (typeof encoding === 'function') encoding()
    else if (typeof cb === 'function') cb()
    return true
  }
  const writeErr = (chunk, encoding, cb) => {
    buf.err += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
    if (typeof encoding === 'function') encoding()
    else if (typeof cb === 'function') cb()
    return true
  }
  process.stdout.write = write
  process.stderr.write = writeErr
  const saved = {}
  for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir']) {
    saved[level] = console[level]
    console[level] = (...args) => {
      const line = util.format(...args) + '\n'
      if (level === 'warn' || level === 'error') buf.err += line
      else buf.out += line
    }
  }
  return () => {
    process.stdout.write = realOut
    process.stderr.write = realErr
    for (const level of Object.keys(saved)) console[level] = saved[level]
  }
}

const TYPED_ARRAYS = new Set(['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array'])
const MARKERS = new Set(['$undefined', '$num', '$bigint', '$utf16', '$map', '$set', '$date', '$regexp', '$bytes', '$buffer', '$typed', '$object'])
const looksLikeMarker = (v) => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
  const keys = Object.keys(v)
  return keys.length === 1 && MARKERS.has(keys[0])
}
const enc = (v, stack = []) => {
  if (v === undefined) return { $undefined: true }
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return { $num: 'NaN' }
    if (!Number.isFinite(v)) return { $num: v > 0 ? 'Infinity' : '-Infinity' }
    if (Object.is(v, -0)) return { $num: '-0' }
    return v
  }
  if (typeof v === 'string') {
    if (typeof v.isWellFormed === 'function' && !v.isWellFormed()) {
      return { $utf16: Array.from({ length: v.length }, (_, i) => v.charCodeAt(i)) }
    }
    return v
  }
  if (typeof v === 'bigint') return { $bigint: String(v) }
  if (typeof v === 'function') return { $function: v.name }
  if (typeof v === 'symbol') return { $symbol: String(v.description ?? '') }
  if (v === null || typeof v !== 'object') return v
  if (stack.includes(v)) return { $cycle: true }
  const next = [...stack, v]
  if (Array.isArray(v)) return v.map(x => enc(x, next))
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(v)) return { $buffer: [...v] }
  if (v instanceof Uint8Array) return { $bytes: [...v] }
  if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
    return { $typed: { kind: v.constructor.name, values: [...v].map(x => enc(x, next)) } }
  }
  if (v instanceof Map) return { $map: [...v].map(([k, x]) => [enc(k, next), enc(x, next)]) }
  if (v instanceof Set) return { $set: [...v].map(x => enc(x, next)) }
  if (v instanceof Date) return { $date: Number.isNaN(v.getTime()) ? 'Invalid' : v.toISOString() }
  if (v instanceof RegExp) return { $regexp: { source: v.source, flags: v.flags } }
  if (v instanceof Error) return { $error: v.message }
  const plain = Object.fromEntries(Object.keys(v).map(k => [k, enc(v[k], next)]))
  if (looksLikeMarker(plain)) return { $object: plain }
  return plain
}
const dec = (v) => {
  if (Array.isArray(v)) return v.map(dec)
  if (v === null || typeof v !== 'object') return v
  if (!looksLikeMarker(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)]))
  if ('$object' in v) return Object.fromEntries(Object.entries(v.$object).map(([k, x]) => [k, dec(x)]))
  if ('$undefined' in v) return undefined
  if ('$num' in v) return Number(v.$num)
  if ('$bigint' in v) return BigInt(v.$bigint)
  if ('$utf16' in v) {
    let text = ''
    for (let i = 0; i < v.$utf16.length; i += 8192) {
      text += String.fromCharCode(...v.$utf16.slice(i, i + 8192))
    }
    return text
  }
  if ('$map' in v) return new Map(v.$map.map(([k, x]) => [dec(k), dec(x)]))
  if ('$set' in v) return new Set(v.$set.map(dec))
  if ('$date' in v) return new Date(v.$date)
  if ('$regexp' in v) {
    const r = v.$regexp
    if (typeof r === 'string') {
      const end = r.lastIndexOf('/')
      return new RegExp(r.slice(1, end), r.slice(end + 1))
    }
    return new RegExp(r.source, r.flags)
  }
  if ('$bytes' in v) return Uint8Array.from(v.$bytes)
  if ('$buffer' in v) return Buffer.from(v.$buffer)
  if ('$typed' in v) {
    if (!TYPED_ARRAYS.has(v.$typed.kind) || typeof globalThis[v.$typed.kind] !== 'function') {
      throw new Error(`unsupported typed array kind: ${v.$typed.kind}`)
    }
    return globalThis[v.$typed.kind].from(v.$typed.values.map(dec))
  }
  return v
}
const errorType = (e) => {
  if (!(e instanceof Error)) return 'Error'
  const name = e?.constructor?.name
  return name && name !== 'Error' ? name : (typeof e.name === 'string' && e.name ? e.name : 'Error')
}
const errorMessage = (e) => {
  if (e instanceof Error) return String(e.message)
  return String(e)
}
const resolveFunction = (mod, name) => {
  const parts = String(name).split('.')
  let candidate = mod
  for (const part of parts) {
    if (candidate != null && typeof candidate[part] === 'function') {
      candidate = candidate[part]
      continue
    }
    const d = mod.default
    if (d != null) {
      let cur = d
      let ok = true
      for (const piece of parts) {
        if (cur != null && (typeof cur === 'object' || typeof cur === 'function') && piece in cur) {
          cur = cur[piece]
        } else {
          ok = false
          break
        }
      }
      if (ok) return cur
    }
    candidate = candidate != null ? candidate[part] : undefined
  }
  if (typeof candidate === 'function') return candidate
  throw new TypeError(`function '${name}' not found`)
}
const main = async () => {
  const file = process.argv[2]
  const defaultFn = process.argv[3] ?? ''
  if (!file) {
    writeResponse({ ok: false, error: { type: 'ProtocolError', message: 'missing source file argument' }, stdout: '', stderr: '' })
    return
  }
  const raw = readFileSync(0, 'utf8')
  let request
  try {
    request = JSON.parse(raw)
    if (request === null || typeof request !== 'object' || Array.isArray(request)) throw new Error('request must be a JSON object')
  } catch (error) {
    writeResponse({ ok: false, error: { type: 'ProtocolError', message: String(error.message ?? error) }, stdout: '', stderr: '' })
    return
  }
  const name = typeof request.fn === 'string' && request.fn ? request.fn : defaultFn
  if (!name) {
    writeResponse({ ok: false, error: { type: 'BadRequest', message: 'missing fn' }, stdout: '', stderr: '' })
    return
  }
  if (!Array.isArray(request.args ?? [])) {
    writeResponse({ ok: false, error: { type: 'BadRequest', message: 'args must be an array' }, stdout: '', stderr: '' })
    return
  }
  let args
  try {
    args = (request.args ?? []).map(dec)
  } catch (error) {
    writeResponse({ ok: false, error: { type: 'ProtocolError', message: `invalid argument marker: ${error.message ?? error}` }, stdout: '', stderr: '' })
    return
  }
  const buf = frame()
  const restore = installCapture(buf)
  let ok = true
  let value = null
  let error = null
  try {
    process.env.BLOOD_MODE = 'original'
    const mod = await import(pathToFileURL(path.resolve(file)).href)
    const fn = resolveFunction(mod, name)
    const result = await fn(...args)
    value = enc(result)
  } catch (err) {
    ok = false
    error = { type: errorType(err), message: errorMessage(err) }
  } finally {
    restore()
  }
  const response = ok
    ? { ok: true, value, stdout: buf.out, stderr: buf.err }
    : { ok: false, error, stdout: buf.out, stderr: buf.err }
  writeResponse(response)
}
main().catch((err) => {
  writeResponse({ ok: false, error: { type: errorType(err), message: errorMessage(err) }, stdout: '', stderr: '' })
})
