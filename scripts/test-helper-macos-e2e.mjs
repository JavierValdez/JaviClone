import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'

const helperPath = process.env.JAVICLONE_HELPER_BIN || join(process.cwd(), 'native', 'javiclone_helper', 'target', 'release', 'javiclone_helper')

if (process.platform !== 'darwin') {
  console.error('Este script solo corre en macOS.')
  process.exit(1)
}

if (!existsSync(helperPath)) {
  console.error(`No se encontro el helper release en ${helperPath}. Ejecuta npm run build primero.`)
  process.exit(1)
}

const tempRoot = mkdtempSync(join(tmpdir(), 'javiclone-e2e-'))
const attachedDiskIds = new Set()

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    ...options
  })
}

function runWithInput(command, args, input) {
  const result = spawnSync(command, args, {
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe']
  })

  if (result.status !== 0) {
    const error = new Error((result.stderr || result.stdout || `El comando ${command} fallo.`).trim())
    error.stdout = result.stdout
    error.stderr = result.stderr
    error.status = result.status
    throw error
  }

  return result
}

function parsePlistToJson(plistText) {
  const result = spawnSync('plutil', ['-convert', 'json', '-o', '-', '-'], {
    input: plistText,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe']
  })

  if (result.status !== 0) {
    throw new Error((result.stderr || 'No se pudo convertir plist a JSON.').trim())
  }

  return JSON.parse(result.stdout)
}

function helperJson(args, input) {
  const result = input === undefined
    ? run(helperPath, args)
    : runWithInput(helperPath, args, JSON.stringify(input))
  const stdout = typeof result === 'string' ? result : result.stdout
  return JSON.parse(stdout)
}

function helperEvents(command, input) {
  const result = runWithInput(helperPath, [command], JSON.stringify(input))
  const lines = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line))

  if (lines.length === 0) {
    throw new Error(`El helper no emitio eventos para ${command}.`)
  }

  const finalEvent = lines.at(-1)
  if (finalEvent.kind !== 'result' || finalEvent.status !== 'completed') {
    throw new Error(`El helper no completo ${command}: ${JSON.stringify(finalEvent)}`)
  }

  return lines
}

function helperFailure(command, input) {
  const result = spawnSync(helperPath, [command], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe']
  })

  if (result.status === 0) {
    throw new Error(`Se esperaba fallo en ${command} y termino bien.`)
  }

  return `${result.stderr}\n${result.stdout}`.trim()
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message)
  }
}

function sha256(filePath) {
  const hash = createHash('sha256')
  hash.update(readFileSync(filePath))
  return hash.digest('hex')
}

function createDiskImage(fileName, volumeName, size = '32m') {
  const imagePath = join(tempRoot, fileName)
  run('hdiutil', ['create', '-size', size, '-fs', 'ExFAT', '-layout', 'GPTSPUD', '-volname', volumeName, imagePath])
  return imagePath
}

function attachDiskImage(imagePath) {
  const output = run('hdiutil', ['attach', '-plist', imagePath])
  const info = parsePlistToJson(output)
  const diskEntry = info['system-entities'].find((entry) => /^\/dev\/disk\d+$/.test(entry['dev-entry']))
  if (!diskEntry) {
    throw new Error(`No se encontro el whole disk para ${imagePath}.`)
  }

  const diskId = diskEntry['dev-entry'].replace('/dev/', '')
  attachedDiskIds.add(diskId)
  return diskId
}

function detachDiskImage(diskId) {
  if (!attachedDiskIds.has(diskId)) {
    return
  }

  try {
    run('hdiutil', ['detach', diskId])
  } catch {
    run('hdiutil', ['detach', '-force', diskId])
  } finally {
    attachedDiskIds.delete(diskId)
  }
}

function getMountPoint(diskId) {
  const disks = helperJson(['list-disks'])
  const disk = disks.find((entry) => entry.id === diskId)
  if (!disk || disk.partitions.length === 0) {
    return null
  }

  const partitionId = disk.partitions[0].devicePath.replace('/dev/', '')
  const info = parsePlistToJson(run('diskutil', ['info', '-plist', partitionId]))
  return info.MountPoint || null
}

function waitForMountPoint(diskId, expectMounted = true, timeoutMs = 10000) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    const mountPoint = getMountPoint(diskId)
    if (expectMounted && mountPoint) {
      return mountPoint
    }
    if (!expectMounted && !mountPoint) {
      return null
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200)
  }

  throw new Error(expectMounted ? `El disco ${diskId} no remonto a tiempo.` : `El disco ${diskId} sigue montado.`)
}

function getTestDisks() {
  return helperJson(['list-disks']).filter((disk) => attachedDiskIds.has(disk.id))
}

function buildInput(plan, rawOverrides = {}) {
  const disks = getTestDisks().map((disk) => ({
    ...disk,
    rawDevicePath: rawOverrides[disk.id] || disk.rawDevicePath
  }))
  return { plan, disks }
}

function expectStatuses(events, requiredStatuses, label) {
  const statuses = new Set(events.map((event) => event.status))
  for (const status of requiredStatuses) {
    assert(statuses.has(status), `${label} no emitio el estado ${status}.`)
  }
}

function writeSourcePayload(mountPoint, suffix) {
  writeFileSync(join(mountPoint, 'notes.txt'), `JaviClone integration ${suffix}\n`, 'utf8')
  writeFileSync(join(mountPoint, 'payload.bin'), randomBytes(4 * 1024 * 1024))
  run('sync', [])
  return {
    payloadHash: sha256(join(mountPoint, 'payload.bin')),
    notesHash: sha256(join(mountPoint, 'notes.txt'))
  }
}

function assertVolumeHashes(mountPoint, expected, label) {
  const actualPayload = sha256(join(mountPoint, 'payload.bin'))
  const actualNotes = sha256(join(mountPoint, 'notes.txt'))
  assert(actualPayload === expected.payloadHash, `${label}: payload.bin no coincide.`)
  assert(actualNotes === expected.notesHash, `${label}: notes.txt no coincide.`)
}

function logStep(message) {
  console.log(`- ${message}`)
}

try {
  logStep(`Directorio temporal: ${tempRoot}`)

  const sourceImage = createDiskImage('source.dmg', 'JC_SRC')
  const restoreTargetImage = createDiskImage('restore-target.dmg', 'JC_RESTORE')
  const cloneTargetImage = createDiskImage('clone-target.dmg', 'JC_CLONE')
  const encryptedTargetImage = createDiskImage('encrypted-target.dmg', 'JC_ENC')
  const failureTargetImage = createDiskImage('failure-target.dmg', 'JC_FAIL')
  const smallTargetImage = createDiskImage('small-target.dmg', 'JC_SMALL', '24m')

  const sourceDiskId = attachDiskImage(sourceImage)
  const restoreTargetDiskId = attachDiskImage(restoreTargetImage)
  const cloneTargetDiskId = attachDiskImage(cloneTargetImage)
  const encryptedTargetDiskId = attachDiskImage(encryptedTargetImage)
  const failureTargetDiskId = attachDiskImage(failureTargetImage)
  const smallTargetDiskId = attachDiskImage(smallTargetImage)

  logStep(`Discos virtuales montados: ${[...attachedDiskIds].join(', ')}`)

  const sourceMountPoint = waitForMountPoint(sourceDiskId)
  const originalHashes = writeSourcePayload(sourceMountPoint, 'plain')

  const listedDisks = helperJson(['list-disks'])
  assert(listedDisks.some((disk) => disk.id === sourceDiskId), 'list-disks no devolvio el disco origen virtual.')
  assert(listedDisks.some((disk) => disk.id === restoreTargetDiskId), 'list-disks no devolvio el disco destino virtual.')
  logStep('list-disks detecta los discos virtuales.')

  const plainImagePath = join(tempRoot, 'plain-backup.javiclone')
  const plainCreateEvents = helperEvents(
    'create-image',
    buildInput(
      {
        flow: 'disk-to-image',
        sourceDiskId,
        imageOutputPath: plainImagePath,
        expandTarget: false,
        compressionLevel: 'normal',
        encryption: { enabled: false }
      },
      { [sourceDiskId]: sourceImage }
    )
  )
  expectStatuses(plainCreateEvents, ['validating', 'snapshotting', 'reading', 'verifying', 'completed'], 'disk-to-image')
  waitForMountPoint(sourceDiskId)
  assert(existsSync(join(plainImagePath, 'manifest.json')), 'No se genero manifest.json en la imagen plana.')
  assert(existsSync(join(plainImagePath, 'partitions', 'whole-disk.chunk.zst')), 'No se genero el payload comprimido.')
  logStep('disk-to-image sin cifrado completo.')

  const inspectedImage = helperJson(['inspect-image', '--path', plainImagePath])
  assert(inspectedImage.manifest.encryption.enabled === false, 'inspect-image reporto cifrado inesperado.')
  assert(inspectedImage.manifest.wholeDiskPayloadPath === 'partitions/whole-disk.chunk.zst', 'inspect-image devolvio payload inesperado.')
  logStep('inspect-image valida el manifiesto generado.')

  const plainRestoreEvents = helperEvents(
    'restore-image',
    buildInput(
      {
        flow: 'image-to-disk',
        imagePath: plainImagePath,
        targetDiskId: restoreTargetDiskId,
        expandTarget: false,
        compressionLevel: 'normal',
        encryption: { enabled: false }
      },
      { [restoreTargetDiskId]: restoreTargetImage }
    )
  )
  expectStatuses(plainRestoreEvents, ['validating', 'writing', 'completed'], 'image-to-disk')
  const restoredMountPoint = waitForMountPoint(restoreTargetDiskId)
  assertVolumeHashes(restoredMountPoint, originalHashes, 'image-to-disk')
  logStep('image-to-disk restaura el contenido correctamente.')

  const updatedHashes = writeSourcePayload(waitForMountPoint(sourceDiskId), 'direct-clone')
  const directCloneEvents = helperEvents(
    'direct-clone',
    buildInput(
      {
        flow: 'disk-to-disk',
        sourceDiskId,
        targetDiskId: cloneTargetDiskId,
        expandTarget: false,
        compressionLevel: 'normal',
        encryption: { enabled: false }
      },
      {
        [sourceDiskId]: sourceImage,
        [cloneTargetDiskId]: cloneTargetImage
      }
    )
  )
  expectStatuses(directCloneEvents, ['validating', 'writing', 'completed'], 'direct-clone')
  const cloneMountPoint = waitForMountPoint(cloneTargetDiskId)
  assertVolumeHashes(cloneMountPoint, updatedHashes, 'direct-clone')
  logStep('disk-to-disk clona el contenido actualizado.')

  const encryptedImagePath = join(tempRoot, 'encrypted-backup.javiclone')
  const password = 'javiclone-secret'
  const encryptedCreateEvents = helperEvents(
    'create-image',
    buildInput(
      {
        flow: 'disk-to-image',
        sourceDiskId,
        imageOutputPath: encryptedImagePath,
        expandTarget: false,
        compressionLevel: 'high',
        encryption: { enabled: true, password }
      },
      { [sourceDiskId]: sourceImage }
    )
  )
  expectStatuses(encryptedCreateEvents, ['validating', 'snapshotting', 'reading', 'writing', 'verifying', 'completed'], 'disk-to-image cifrado')
  const encryptedInspect = helperJson(['inspect-image', '--path', encryptedImagePath])
  assert(encryptedInspect.manifest.encryption.enabled === true, 'La imagen cifrada no marco encryption.enabled.')
  assert(existsSync(join(encryptedImagePath, 'partitions', 'whole-disk.chunk.zst.enc')), 'No se genero payload cifrado.')
  logStep('disk-to-image con cifrado completo.')

  const encryptedRestoreEvents = helperEvents(
    'restore-image',
    buildInput(
      {
        flow: 'image-to-disk',
        imagePath: encryptedImagePath,
        targetDiskId: encryptedTargetDiskId,
        expandTarget: false,
        compressionLevel: 'normal',
        encryption: { enabled: true, password }
      },
      { [encryptedTargetDiskId]: encryptedTargetImage }
    )
  )
  expectStatuses(encryptedRestoreEvents, ['validating', 'reading', 'writing', 'completed'], 'image-to-disk cifrado')
  const encryptedMountPoint = waitForMountPoint(encryptedTargetDiskId)
  assertVolumeHashes(encryptedMountPoint, updatedHashes, 'image-to-disk cifrado')
  logStep('La restauracion cifrada devuelve los mismos datos.')

  const smallTargetFailure = helperFailure(
    'restore-image',
    buildInput(
      {
        flow: 'image-to-disk',
        imagePath: plainImagePath,
        targetDiskId: smallTargetDiskId,
        expandTarget: false,
        compressionLevel: 'normal',
        encryption: { enabled: false }
      },
      { [smallTargetDiskId]: smallTargetImage }
    )
  )
  assert(/menor que el disco capturado/i.test(smallTargetFailure), 'No fallo correctamente al restaurar sobre un disco menor.')
  waitForMountPoint(smallTargetDiskId)
  logStep('Se bloquea la restauracion sobre discos menores.')

  const forcedFailure = helperFailure(
    'restore-image',
    buildInput(
      {
        flow: 'image-to-disk',
        imagePath: plainImagePath,
        targetDiskId: failureTargetDiskId,
        expandTarget: false,
        compressionLevel: 'normal',
        encryption: { enabled: false }
      },
      { [failureTargetDiskId]: join(tempRoot, 'missing-target-device.dmg') }
    )
  )
  assert(/No se pudo abrir .*missing-target-device\.dmg/i.test(forcedFailure), 'El fallo controlado no devolvio el error esperado.')
  waitForMountPoint(failureTargetDiskId)
  logStep('El helper remonta el disco destino si falla despues de desmontar.')

  console.log('\nTodas las pruebas de helper macOS pasaron.')
} finally {
  for (const diskId of [...attachedDiskIds]) {
    try {
      detachDiskImage(diskId)
    } catch (error) {
      console.error(`No se pudo desmontar ${diskId}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  rmSync(tempRoot, { recursive: true, force: true })
}
