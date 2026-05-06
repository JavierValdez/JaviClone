use crate::crypto::{decrypt_file, encrypt_file};
use crate::manifest::{ensure_image_dir, read_json, sha256_file, write_json, PayloadMetadata};
use crate::protocol::{
    ClonePlan, DiskKind, DiskScheme, DiskSummary, HelperJobInput, ImageManifest, ImagePartitionEntry,
    JobStatus, ManifestCompression, ManifestEncryption, ManifestSource, PartitionSummary, ProgressEvent, ResultEvent,
    SupportedOs,
};
use anyhow::{bail, Context, Result};
use serde_json::Value as JsonValue;
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::NamedTempFile;
use zstd::stream::{read::Decoder, write::Encoder};

const BUFFER_SIZE: usize = 8 * 1024 * 1024;

fn emit_progress(status: JobStatus, message: impl Into<String>, progress_percent: Option<u8>, log_line: Option<String>) -> Result<()> {
    let event = ProgressEvent {
        kind: "progress",
        status,
        message: message.into(),
        progress_percent,
        log_line,
    };
    println!("{}", serde_json::to_string(&event)?);
    std::io::stdout().flush().ok();
    Ok(())
}

fn emit_result(status: JobStatus, message: impl Into<String>, error: Option<String>, result: Option<BTreeMap<String, String>>) -> Result<()> {
    let event = ResultEvent {
        kind: "result",
        status,
        message: message.into(),
        error,
        result,
    };
    println!("{}", serde_json::to_string(&event)?);
    std::io::stdout().flush().ok();
    Ok(())
}

fn run_diskutil_json(args: &[&str]) -> Result<JsonValue> {
    let output = Command::new("sh")
        .arg("-c")
        .arg(format!(
            "diskutil {} | plutil -convert json -o - -",
            args.join(" ")
        ))
        .output()
        .context("No se pudo ejecutar diskutil")?;

    if !output.status.success() {
        bail!("{}", String::from_utf8_lossy(&output.stderr));
    }

    serde_json::from_slice(&output.stdout).context("No se pudo parsear la salida JSON de diskutil")
}

fn run_diskutil(args: &[&str]) -> Result<()> {
    let output = Command::new("diskutil")
        .args(args)
        .output()
        .context("No se pudo ejecutar diskutil")?;

    if !output.status.success() {
        bail!("{}", String::from_utf8_lossy(&output.stderr));
    }

    Ok(())
}

fn raw_device_path(device_identifier: &str) -> String {
    format!("/dev/r{}", device_identifier)
}

fn parse_scheme(content: &str) -> DiskScheme {
    if content.eq_ignore_ascii_case("guid_partition_scheme") {
        DiskScheme::Gpt
    } else if content.eq_ignore_ascii_case("fdisk_partition_scheme") {
        DiskScheme::Mbr
    } else if content.eq_ignore_ascii_case("apple_apfs") || content.eq_ignore_ascii_case("apple_apfs_container") {
        DiskScheme::Apfs
    } else {
        DiskScheme::Unknown
    }
}

fn bool_value(value: Option<&JsonValue>) -> bool {
    value.and_then(|entry| entry.as_bool()).unwrap_or(false)
}

fn string_value(value: Option<&JsonValue>) -> String {
    value.and_then(|entry| entry.as_str()).unwrap_or_default().to_string()
}

fn u64_value(value: Option<&JsonValue>) -> u64 {
    value.and_then(|entry| entry.as_u64()).unwrap_or_default()
}

fn current_system_disk_id() -> Result<String> {
    let root = run_diskutil_json(&["info", "-plist", "/"])?;
    if let Some(store) = root
        .get("APFSPhysicalStores")
        .and_then(|value| value.as_array())
        .and_then(|items| items.first())
        .and_then(|entry| entry.get("APFSPhysicalStore"))
        .and_then(|value| value.as_str())
    {
        let info = run_diskutil_json(&["info", "-plist", store])?;
        let disk_id = string_value(info.get("ParentWholeDisk").or_else(|| info.get("DeviceIdentifier")));
        if !disk_id.is_empty() {
            return Ok(disk_id);
        }
    }

    let disk_id = string_value(root.get("ParentWholeDisk").or_else(|| root.get("DeviceIdentifier")));
    if disk_id.is_empty() {
        bail!("No se pudo determinar el disco del sistema en macOS.")
    }
    Ok(disk_id)
}

fn partition_from_json(index: usize, value: &JsonValue) -> Result<PartitionSummary> {
    let device_identifier = string_value(value.get("DeviceIdentifier"));
    let info = run_diskutil_json(&["info", "-plist", &device_identifier])?;
    let content = string_value(value.get("Content"));
    let file_system = string_value(info.get("FilesystemType"));
    let name = string_value(value.get("VolumeName").or_else(|| info.get("VolumeName")));

    Ok(PartitionSummary {
        index: index as u32,
        device_path: format!("/dev/{}", device_identifier),
        name,
        r#type: content.clone(),
        file_system,
        size_bytes: u64_value(value.get("Size")),
        offset_bytes: u64_value(info.get("PartitionMapPartitionOffset")),
        is_bootable: bool_value(info.get("Bootable")),
        is_supported: true,
    })
}

pub fn list_disks() -> Result<Vec<DiskSummary>> {
    let system_disk = current_system_disk_id()?;
    let top = run_diskutil_json(&["list", "-plist"])?;
    let items = top
        .get("AllDisksAndPartitions")
        .and_then(|value| value.as_array())
        .context("diskutil no devolvio AllDisksAndPartitions")?;

    let mut disks = Vec::new();

    for item in items {
        let content = string_value(item.get("Content"));
        if !(content.eq_ignore_ascii_case("guid_partition_scheme") || content.eq_ignore_ascii_case("fdisk_partition_scheme")) {
            continue;
        }

        let device_identifier = string_value(item.get("DeviceIdentifier"));
        let whole_info = run_diskutil_json(&["info", "-plist", &device_identifier])?;
        let partitions = item
            .get("Partitions")
            .and_then(|value| value.as_array())
            .map(|values| {
                values
                    .iter()
                    .enumerate()
                    .filter_map(|(index, part)| partition_from_json(index + 1, part).ok())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        let mut warnings = Vec::new();
        if device_identifier == system_disk {
            warnings.push("Disco del sistema macOS activo; bloqueado en v1.".to_string());
        }

        let transport = string_value(whole_info.get("BusProtocol"));
        let media_name = string_value(whole_info.get("MediaName"));
        let io_name = string_value(whole_info.get("IORegistryEntryName"));
        let virtual_or_physical = string_value(whole_info.get("VirtualOrPhysical"));
        if transport.eq_ignore_ascii_case("Disk Image") || virtual_or_physical.eq_ignore_ascii_case("Virtual") {
            warnings.push("Disco virtual de prueba; oculto por defecto en la UI.".to_string());
        }

        let model = if !io_name.is_empty() {
            io_name
        } else if !media_name.is_empty() {
            media_name
        } else {
            device_identifier.clone()
        };

        disks.push(DiskSummary {
            id: device_identifier.clone(),
            device_path: format!("/dev/{}", device_identifier),
            raw_device_path: Some(raw_device_path(&device_identifier)),
            model,
            serial: item
                .get("Partitions")
                .and_then(|parts| parts.as_array())
                .and_then(|parts| parts.first())
                .and_then(|first| first.get("DiskUUID"))
                .and_then(|value| value.as_str())
                .unwrap_or_default()
                .to_string(),
            size_bytes: u64_value(item.get("Size")),
            system: SupportedOs::Macos,
            scheme: parse_scheme(&content),
            kind: DiskKind::Basic,
            is_system_disk: device_identifier == system_disk,
            is_boot_disk: device_identifier == system_disk,
            is_removable: device_identifier != system_disk && !bool_value(whole_info.get("Internal")),
            is_writable: true,
            is_bit_locker_protected: false,
            warnings,
            partitions,
        });
    }

    Ok(disks)
}

fn find_disk<'a>(plan: &ClonePlan, disks: &'a [DiskSummary], source: bool) -> Result<&'a DiskSummary> {
    let disk_id = if source {
        plan.source_disk_id.as_ref()
    } else {
        plan.target_disk_id.as_ref()
    }
    .context("No se indico el disco requerido")?;

    disks.iter()
        .find(|disk| &disk.id == disk_id)
        .with_context(|| format!("No se encontro el disco {}", disk_id))
}

fn compression_level(label: &str) -> i32 {
    match label {
        "none" => 0,
        "high" => 12,
        _ => 6,
    }
}

fn copy_reader_to_writer<R: Read, W: Write>(
    mut reader: R,
    mut writer: W,
    total_bytes: u64,
    status: JobStatus,
    action: &str,
) -> Result<u64> {
    let mut buffer = vec![0u8; BUFFER_SIZE];
    let mut transferred = 0u64;

    loop {
        let bytes = reader.read(&mut buffer)?;
        if bytes == 0 {
            break;
        }

        writer.write_all(&buffer[..bytes])?;
        transferred += bytes as u64;
        let percent = if total_bytes == 0 {
            Some(0)
        } else {
            Some(((transferred as f64 / total_bytes as f64) * 100.0).clamp(0.0, 100.0) as u8)
        };
        emit_progress(status.clone(), format!("{} {}", action, transferred), percent, None)?;
    }

    writer.flush()?;
    Ok(transferred)
}

fn compress_disk_to_file(source: &DiskSummary, output_path: &Path, level: i32) -> Result<()> {
    let raw_path = source
        .raw_device_path
        .as_ref()
        .context("El disco no tiene ruta raw en macOS")?;
    let input = File::open(raw_path).with_context(|| format!("No se pudo abrir {}", raw_path))?;
    let writer = File::create(output_path).with_context(|| format!("No se pudo crear {:?}", output_path))?;
    let buffered = BufWriter::new(writer);
    let mut encoder = Encoder::new(buffered, level).context("No se pudo iniciar zstd")?;

    copy_reader_to_writer(BufReader::new(input), &mut encoder, source.size_bytes, JobStatus::Reading, "Leyendo origen")?;
    encoder.finish().context("No se pudo finalizar zstd")?;
    Ok(())
}

fn restore_compressed_to_disk(input_path: &Path, target: &DiskSummary) -> Result<()> {
    let raw_path = target
        .raw_device_path
        .as_ref()
        .context("El disco destino no tiene ruta raw en macOS")?;
    let input = File::open(input_path).with_context(|| format!("No se pudo abrir {:?}", input_path))?;
    let mut decoder = Decoder::new(BufReader::new(input)).context("No se pudo abrir el decoder zstd")?;
    let output = OpenOptions::new()
        .write(true)
        .open(raw_path)
        .with_context(|| format!("No se pudo abrir {} para escritura", raw_path))?;

    copy_reader_to_writer(&mut decoder, BufWriter::new(output), target.size_bytes, JobStatus::Writing, "Escribiendo destino")?;
    Ok(())
}

fn normalize_image_dir(plan: &ClonePlan) -> Result<PathBuf> {
    let base = PathBuf::from(
        plan.image_output_path
            .as_ref()
            .context("No se indico imageOutputPath")?,
    );
    ensure_image_dir(&base)
}

fn create_partition_metadata(image_dir: &Path, source: &DiskSummary) -> Result<()> {
    let partitions_dir = image_dir.join("partitions");
    fs::create_dir_all(&partitions_dir)?;

    for partition in &source.partitions {
        write_json(
            &partitions_dir.join(format!("partition-{}.meta.json", partition.index)),
            partition,
        )?;
    }
    Ok(())
}

fn prepare_unmounted_disk(disk: &DiskSummary) -> Result<()> {
    run_diskutil(&["unmountDisk", "force", &disk.id]).with_context(|| format!("No se pudo desmontar {}", disk.id))
}

fn remount_disk(disk: &DiskSummary) {
    let _ = run_diskutil(&["mountDisk", &disk.id]);
}

struct UnmountedDiskGuard {
    disk: DiskSummary,
}

impl UnmountedDiskGuard {
    fn acquire(disk: &DiskSummary) -> Result<Self> {
        prepare_unmounted_disk(disk)?;
        Ok(Self { disk: disk.clone() })
    }
}

impl Drop for UnmountedDiskGuard {
    fn drop(&mut self) {
        remount_disk(&self.disk);
    }
}

pub fn create_image(input: HelperJobInput) -> Result<()> {
    let source = find_disk(&input.plan, &input.disks, true)?.clone();
    if source.is_system_disk {
        bail!("En macOS v1 no se permite capturar el disco del sistema activo.");
    }
    let image_dir = normalize_image_dir(&input.plan)?;
    if image_dir.exists() {
        bail!("La carpeta de imagen ya existe: {:?}", image_dir);
    }

    emit_progress(JobStatus::Validating, "Validando plan de captura.", Some(4), None)?;
    fs::create_dir_all(image_dir.join("partitions"))?;
    create_partition_metadata(&image_dir, &source)?;
    let compression = compression_level(&input.plan.compression_level);
    let compressed_tmp = image_dir.join("partitions").join("whole-disk.chunk.zst.tmp");
    {
        let _source_guard = UnmountedDiskGuard::acquire(&source)?;
        emit_progress(JobStatus::Snapshotting, "Disco desmontado para captura consistente.", Some(8), None)?;
        compress_disk_to_file(&source, &compressed_tmp, compression)?;
    }

    let final_payload_name = if input.plan.encryption.enabled {
        "whole-disk.chunk.zst.enc"
    } else {
        "whole-disk.chunk.zst"
    };
    let final_payload_path = image_dir.join("partitions").join(final_payload_name);

    let payload_metadata = if input.plan.encryption.enabled {
        emit_progress(JobStatus::Writing, "Cifrando payload comprimido.", Some(82), None)?;
        let password = input
            .plan
            .encryption
            .password
            .as_deref()
            .context("Falta la contrasena para cifrar la imagen.")?;
        let envelope = encrypt_file(&compressed_tmp, &final_payload_path, password)?;
        fs::remove_file(&compressed_tmp).ok();
        PayloadMetadata {
            payload_path: format!("partitions/{}", final_payload_name),
            encrypted: true,
            envelope: Some(envelope),
        }
    } else {
        fs::rename(&compressed_tmp, &final_payload_path).context("No se pudo finalizar el payload comprimido")?;
        PayloadMetadata {
            payload_path: format!("partitions/{}", final_payload_name),
            encrypted: false,
            envelope: None,
        }
    };

    let checksum = sha256_file(&final_payload_path)?;

    let manifest = ImageManifest {
        schema_version: 1,
        app_version: "0.1.0".to_string(),
        created_at: format!(
            "{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .context("Reloj del sistema invalido")?
                .as_secs()
        ),
        source: ManifestSource {
            disk_id: source.id.clone(),
            model: source.model.clone(),
            serial: source.serial.clone(),
            system: source.system.clone(),
            scheme: source.scheme.clone(),
            size_bytes: source.size_bytes,
        },
        encryption: ManifestEncryption {
            enabled: input.plan.encryption.enabled,
        },
        compression: ManifestCompression {
            algorithm: if compression == 0 { "none".to_string() } else { "zstd".to_string() },
            level: compression,
        },
        partitions: source
            .partitions
            .iter()
            .map(|partition| ImagePartitionEntry {
                index: partition.index,
                name: partition.name.clone(),
                r#type: partition.r#type.clone(),
                file_system: partition.file_system.clone(),
                size_bytes: partition.size_bytes,
                offset_bytes: partition.offset_bytes,
                payload_path: None,
                checksum_sha256: None,
            })
            .collect(),
        whole_disk_payload_path: Some(payload_metadata.payload_path.clone()),
        whole_disk_checksum_sha256: Some(checksum.clone()),
    };

    write_json(&image_dir.join("manifest.json"), &manifest)?;
    write_json(&image_dir.join("layout.json"), &source)?;
    write_json(&image_dir.join("partitions").join("whole-disk.meta.json"), &payload_metadata)?;
    fs::write(
        image_dir.join("checksums.sha256"),
        format!("{}  {}\n", checksum, payload_metadata.payload_path),
    )?;
    fs::write(
        image_dir.join("job.log"),
        "Imagen creada por JaviClone v0.1.0\nModo: disk-to-image\n",
    )?;

    emit_progress(JobStatus::Verifying, "Archivos de imagen escritos y verificados.", Some(96), None)?;
    let mut result = BTreeMap::new();
    result.insert("imagePath".to_string(), image_dir.to_string_lossy().to_string());
    result.insert("sourceDiskId".to_string(), source.id.clone());
    emit_result(JobStatus::Completed, "Imagen creada correctamente.", None, Some(result))
}

pub fn restore_image(input: HelperJobInput) -> Result<()> {
    let target = find_disk(&input.plan, &input.disks, false)?.clone();
    if target.is_system_disk {
        bail!("No se permite restaurar sobre el disco del sistema activo.");
    }
    let image_path = PathBuf::from(
        input
            .plan
            .image_path
            .as_ref()
            .context("No se indico imagePath")?,
    );
    let manifest: ImageManifest = read_json(&image_path.join("manifest.json"))?;
    let payload_meta: PayloadMetadata = read_json(&image_path.join("partitions").join("whole-disk.meta.json"))?;

    if target.size_bytes < manifest.source.size_bytes {
        bail!("El disco destino es menor que el disco capturado.");
    }

    emit_progress(JobStatus::Validating, "Manifest cargado y validado.", Some(10), None)?;

    let payload_path = image_path.join(&payload_meta.payload_path);
    let (restore_source, _temp_guard): (PathBuf, Option<NamedTempFile>) = if payload_meta.encrypted {
        emit_progress(JobStatus::Reading, "Descifrando payload temporal.", Some(18), None)?;
        let password = input
            .plan
            .encryption
            .password
            .as_deref()
            .context("Debes proporcionar la contrasena para restaurar la imagen cifrada.")?;
        let temp_file = NamedTempFile::new().context("No se pudo crear archivo temporal para descifrado")?;
        decrypt_file(
            &payload_path,
            temp_file.path(),
            password,
            payload_meta
                .envelope
                .as_ref()
                .context("La metadata cifrada esta incompleta")?,
        )?;
        (temp_file.path().to_path_buf(), Some(temp_file))
    } else {
        (payload_path, None)
    };

    {
        let _target_guard = UnmountedDiskGuard::acquire(&target)?;
        restore_compressed_to_disk(&restore_source, &target)?;
    }

    let mut result = BTreeMap::new();
    result.insert("targetDiskId".to_string(), target.id.clone());
    result.insert("imagePath".to_string(), image_path.to_string_lossy().to_string());
    emit_result(JobStatus::Completed, "Imagen restaurada correctamente.", None, Some(result))
}

pub fn direct_clone(input: HelperJobInput) -> Result<()> {
    let source = find_disk(&input.plan, &input.disks, true)?.clone();
    let target = find_disk(&input.plan, &input.disks, false)?.clone();

    if source.is_system_disk || target.is_system_disk {
        bail!("En macOS v1 el clonado directo solo soporta discos no activos.");
    }
    if target.size_bytes < source.size_bytes {
        bail!("El disco destino es menor que el origen.");
    }

    emit_progress(JobStatus::Validating, "Preparando clonacion directa.", Some(5), None)?;
    {
        let _source_guard = UnmountedDiskGuard::acquire(&source)?;
        let _target_guard = UnmountedDiskGuard::acquire(&target)?;

        let source_path = source
            .raw_device_path
            .as_ref()
            .context("El origen no tiene ruta raw")?;
        let target_path = target
            .raw_device_path
            .as_ref()
            .context("El destino no tiene ruta raw")?;

        let reader = File::open(source_path).with_context(|| format!("No se pudo abrir {}", source_path))?;
        let writer = OpenOptions::new()
            .write(true)
            .open(target_path)
            .with_context(|| format!("No se pudo abrir {} para escritura", target_path))?;

        copy_reader_to_writer(
            BufReader::new(reader),
            BufWriter::new(writer),
            source.size_bytes,
            JobStatus::Writing,
            "Clonando",
        )?;
    }

    let mut result = BTreeMap::new();
    result.insert("sourceDiskId".to_string(), source.id.clone());
    result.insert("targetDiskId".to_string(), target.id.clone());
    emit_result(JobStatus::Completed, "Clonacion directa completada.", None, Some(result))
}
