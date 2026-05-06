import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import type {
  DiskSummary,
  HelperInspectResult,
  HelperProgressEvent,
  HelperResultEvent
} from '@shared/contracts'

type HelperEvent = HelperProgressEvent | HelperResultEvent
type HelperCommand = 'create-image' | 'restore-image' | 'direct-clone'

interface SpawnSpec {
  command: string
  args: string[]
}

interface EventStreamState {
  buffer: string
  finalEvent: HelperResultEvent | null
}

function helperBinaryName(): string {
  return process.platform === 'win32' ? 'javiclone_helper.exe' : 'javiclone_helper'
}

function resolveSpawnSpec(): SpawnSpec {
  const envBin = process.env.JAVICLONE_HELPER_BIN
  if (envBin) {
    return { command: envBin, args: [] }
  }

  if (app.isPackaged) {
    return {
      command: join(process.resourcesPath, 'bin', helperBinaryName()),
      args: []
    }
  }

  const releasePath = join(process.cwd(), 'native', 'javiclone_helper', 'target', 'release', helperBinaryName())
  if (existsSync(releasePath)) {
    return { command: releasePath, args: [] }
  }

  const debugPath = join(process.cwd(), 'native', 'javiclone_helper', 'target', 'debug', helperBinaryName())
  if (existsSync(debugPath)) {
    return { command: debugPath, args: [] }
  }

  return {
    command: 'cargo',
    args: ['run', '--quiet', '--manifest-path', 'native/javiclone_helper/Cargo.toml', '--']
  }
}

async function readJson<T>(commandArgs: string[], input?: unknown): Promise<T> {
  const spec = resolveSpawnSpec()
  const child = spawn(spec.command, [...spec.args, ...commandArgs], {
    cwd: process.cwd(),
    stdio: ['pipe', 'pipe', 'pipe']
  })

  let stdout = ''
  let stderr = ''

  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString()
  })

  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString()
  })

  if (input !== undefined) {
    child.stdin.write(JSON.stringify(input))
  }
  child.stdin.end()

  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => resolve(code ?? 1))
  })

  if (exitCode !== 0) {
    throw new Error(stderr.trim() || 'El helper nativo fallo sin detalle.')
  }

  return JSON.parse(stdout) as T
}

export async function listDisks(): Promise<DiskSummary[]> {
  return readJson<DiskSummary[]>(['list-disks'])
}

export async function inspectImage(path: string): Promise<HelperInspectResult> {
  return readJson<HelperInspectResult>(['inspect-image', '--path', path])
}

function consumeEventChunk(chunk: string, state: EventStreamState, onEvent: (event: HelperEvent) => void): void {
  state.buffer += chunk
  const lines = state.buffer.split(/\r?\n/)
  state.buffer = lines.pop() ?? ''

  for (const line of lines) {
    if (!line.trim()) continue
    const parsed = JSON.parse(line) as HelperEvent
    onEvent(parsed)
    if (parsed.kind === 'result') {
      state.finalEvent = parsed
    }
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function appleScriptString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function buildHelperCommandLine(spec: SpawnSpec, command: HelperCommand): string {
  return [spec.command, ...spec.args, command].map(shellQuote).join(' ')
}

function normalizeMacPrivilegeError(message: string): string {
  if (/User canceled\./i.test(message) || /\(-128\)/.test(message)) {
    return 'Se cancelo la solicitud de permisos de administrador.'
  }

  if (/not authorized/i.test(message) || /administrator privileges/i.test(message)) {
    return 'No se concedieron permisos de administrador para acceder al disco.'
  }

  return message
}

async function runStandardJob(
  command: HelperCommand,
  input: unknown,
  onEvent: (event: HelperEvent) => void
): Promise<HelperResultEvent> {
  const spec = resolveSpawnSpec()
  const child = spawn(spec.command, [...spec.args, command], {
    cwd: process.cwd(),
    stdio: ['pipe', 'pipe', 'pipe']
  })

  let stderr = ''
  const state: EventStreamState = { buffer: '', finalEvent: null }

  child.stdout.on('data', (chunk) => {
    consumeEventChunk(chunk.toString(), state, onEvent)
  })

  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString()
  })

  child.stdin.write(JSON.stringify(input))
  child.stdin.end()

  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => resolve(code ?? 1))
  })

  if (exitCode !== 0 && !state.finalEvent) {
    throw new Error(stderr.trim() || 'La ejecucion del helper termino con error.')
  }

  if (!state.finalEvent) {
    throw new Error('El helper no devolvio resultado final.')
  }

  return state.finalEvent
}

async function runPrivilegedMacJob(
  command: HelperCommand,
  input: unknown,
  onEvent: (event: HelperEvent) => void
): Promise<HelperResultEvent> {
  const spec = resolveSpawnSpec()
  const tempRoot = mkdtempSync(join(tmpdir(), 'javiclone-helper-'))
  const inputPath = join(tempRoot, 'input.json')
  const stdoutPath = join(tempRoot, 'stdout.jsonl')
  const stderrPath = join(tempRoot, 'stderr.log')
  const runnerPath = join(tempRoot, 'runner.sh')

  writeFileSync(inputPath, JSON.stringify(input))
  writeFileSync(stdoutPath, '')
  writeFileSync(stderrPath, '')
  writeFileSync(
    runnerPath,
    `#!/bin/sh
set -eu
cd ${shellQuote(process.cwd())}
${buildHelperCommandLine(spec, command)} < ${shellQuote(inputPath)} > ${shellQuote(stdoutPath)} 2> ${shellQuote(stderrPath)}
`
  )
  chmodSync(runnerPath, 0o700)

  const appleScript = `do shell script "/bin/sh " & quoted form of ${appleScriptString(runnerPath)} with administrator privileges`
  const child = spawn('osascript', ['-e', appleScript], {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let osascriptStdout = ''
  let osascriptStderr = ''
  let consumedBytes = 0
  const state: EventStreamState = { buffer: '', finalEvent: null }

  const flushOutput = () => {
    if (!existsSync(stdoutPath)) return
    const nextBuffer = readFileSync(stdoutPath)
    if (nextBuffer.length <= consumedBytes) {
      return
    }

    const nextChunk = nextBuffer.subarray(consumedBytes).toString('utf8')
    consumedBytes = nextBuffer.length
    consumeEventChunk(nextChunk, state, onEvent)
  }

  const intervalId = setInterval(() => {
    try {
      flushOutput()
    } catch {
      // El helper puede seguir escribiendo mientras leemos; el siguiente ciclo reintenta.
    }
  }, 250)

  child.stdout.on('data', (chunk) => {
    osascriptStdout += chunk.toString()
  })

  child.stderr.on('data', (chunk) => {
    osascriptStderr += chunk.toString()
  })

  try {
    const exitCode = await new Promise<number>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code) => resolve(code ?? 1))
    })

    flushOutput()

    if (exitCode !== 0 && !state.finalEvent) {
      const helperStderr = existsSync(stderrPath) ? readFileSync(stderrPath, 'utf8').trim() : ''
      const failureMessage = normalizeMacPrivilegeError(
        helperStderr || osascriptStderr.trim() || osascriptStdout.trim() || 'La ejecucion privilegiada del helper fallo.'
      )
      throw new Error(failureMessage)
    }

    if (!state.finalEvent) {
      throw new Error('El helper no devolvio resultado final.')
    }

    return state.finalEvent
  } finally {
    clearInterval(intervalId)
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

export async function runJob(command: HelperCommand, input: unknown, onEvent: (event: HelperEvent) => void): Promise<HelperResultEvent> {
  if (process.platform === 'darwin') {
    return runPrivilegedMacJob(command, input, onEvent)
  }

  return runStandardJob(command, input, onEvent)
}
