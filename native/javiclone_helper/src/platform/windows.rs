use anyhow::{bail, Context, Result};
use serde_json::Value as JsonValue;
use std::process::Command;

use crate::protocol::{DiskKind, DiskScheme, DiskSummary, HelperJobInput, PartitionSummary, SupportedOs};

fn run_powershell_json(script: &str) -> Result<JsonValue> {
    let output = Command::new("powershell")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script])
        .output()
        .context("No se pudo ejecutar PowerShell para consultar discos")?;

    if !output.status.success() {
        bail!("{}", String::from_utf8_lossy(&output.stderr));
    }

    serde_json::from_slice(&output.stdout).context("No se pudo parsear la salida JSON de PowerShell")
}

fn string_value(value: Option<&JsonValue>) -> String {
    value.and_then(|entry| entry.as_str()).unwrap_or_default().to_string()
}

fn bool_value(value: Option<&JsonValue>) -> bool {
    value.and_then(|entry| entry.as_bool()).unwrap_or(false)
}

fn u64_value(value: Option<&JsonValue>) -> u64 {
    value.and_then(|entry| entry.as_u64()).unwrap_or_default()
}

fn scheme_from_partition_style(style: &str) -> DiskScheme {
    match style.to_ascii_uppercase().as_str() {
        "GPT" => DiskScheme::Gpt,
        "MBR" => DiskScheme::Mbr,
        _ => DiskScheme::Unknown,
    }
}

pub fn list_disks() -> Result<Vec<DiskSummary>> {
    let script = r#"
      $systemDrive = ($env:SystemDrive -replace ':','')
      $systemPartition = Get-Partition -DriveLetter $systemDrive -ErrorAction SilentlyContinue
      $systemDisk = if ($systemPartition) { $systemPartition.DiskNumber } else { -1 }
      $disks = Get-Disk | ForEach-Object {
        $disk = $_
        $partitions = Get-Partition -DiskNumber $disk.Number -ErrorAction SilentlyContinue | ForEach-Object {
          $partition = $_
          $volume = Get-Volume -Partition $partition -ErrorAction SilentlyContinue
          [PSCustomObject]@{
            index = [uint32]$partition.PartitionNumber
            devicePath = "\\.\PhysicalDrive$($disk.Number)"
            name = if ($volume) { $volume.FileSystemLabel } else { "" }
            type = if ($partition.GptType) { $partition.GptType } elseif ($partition.MbrType) { $partition.MbrType.ToString() } else { "" }
            fileSystem = if ($volume) { $volume.FileSystem } else { "" }
            sizeBytes = [uint64]$partition.Size
            offsetBytes = [uint64]$partition.Offset
            isBootable = [bool]$partition.IsBoot
            isSupported = $true
          }
        }

        [PSCustomObject]@{
          id = "disk$($disk.Number)"
          devicePath = "\\.\PhysicalDrive$($disk.Number)"
          rawDevicePath = "\\.\PhysicalDrive$($disk.Number)"
          model = if ($disk.FriendlyName) { $disk.FriendlyName } else { "Disk $($disk.Number)" }
          serial = if ($disk.SerialNumber) { $disk.SerialNumber } else { "" }
          sizeBytes = [uint64]$disk.Size
          system = "windows"
          scheme = $disk.PartitionStyle.ToString().ToLowerInvariant()
          kind = if ($disk.IsSystem -or $disk.PartitionStyle -in @('GPT','MBR')) { "basic" } else { "unknown" }
          isSystemDisk = [bool]($disk.Number -eq $systemDisk -or $disk.IsSystem)
          isBootDisk = [bool]$disk.IsBoot
          isRemovable = [bool]($disk.BusType -in @('USB','SD','MMC'))
          isWritable = -not [bool]$disk.IsReadOnly
          isBitLockerProtected = $false
          warnings = @()
          partitions = @($partitions)
        }
      }
      $disks | ConvertTo-Json -Depth 6
    "#;

    let value = run_powershell_json(script)?;
    let items = match value {
        JsonValue::Array(items) => items,
        single => vec![single],
    };

    let disks = items
        .iter()
        .map(|disk| DiskSummary {
            id: string_value(disk.get("id")),
            device_path: string_value(disk.get("devicePath")),
            raw_device_path: Some(string_value(disk.get("rawDevicePath"))),
            model: string_value(disk.get("model")),
            serial: string_value(disk.get("serial")),
            size_bytes: u64_value(disk.get("sizeBytes")),
            system: SupportedOs::Windows,
            scheme: scheme_from_partition_style(&string_value(disk.get("scheme"))),
            kind: match string_value(disk.get("kind")).as_str() {
                "basic" => DiskKind::Basic,
                "dynamic" => DiskKind::Dynamic,
                "storage-space" => DiskKind::StorageSpace,
                _ => DiskKind::Unknown,
            },
            is_system_disk: bool_value(disk.get("isSystemDisk")),
            is_boot_disk: bool_value(disk.get("isBootDisk")),
            is_removable: bool_value(disk.get("isRemovable")),
            is_writable: bool_value(disk.get("isWritable")),
            is_bit_locker_protected: bool_value(disk.get("isBitLockerProtected")),
            warnings: vec![],
            partitions: disk
                .get("partitions")
                .and_then(|value| value.as_array())
                .map(|parts| {
                    parts
                        .iter()
                        .map(|part| PartitionSummary {
                            index: u64_value(part.get("index")) as u32,
                            device_path: string_value(part.get("devicePath")),
                            name: string_value(part.get("name")),
                            r#type: string_value(part.get("type")),
                            file_system: string_value(part.get("fileSystem")),
                            size_bytes: u64_value(part.get("sizeBytes")),
                            offset_bytes: u64_value(part.get("offsetBytes")),
                            is_bootable: bool_value(part.get("isBootable")),
                            is_supported: bool_value(part.get("isSupported")),
                        })
                        .collect()
                })
                .unwrap_or_default(),
        })
        .collect();

    Ok(disks)
}

pub fn create_image(_input: HelperJobInput) -> Result<()> {
    bail!("La captura Windows con VSS y bitmap aun no esta implementada en este build.")
}

pub fn restore_image(_input: HelperJobInput) -> Result<()> {
    bail!("La restauracion Windows con recreacion GPT/MBR y bcdboot aun no esta implementada en este build.")
}

pub fn direct_clone(_input: HelperJobInput) -> Result<()> {
    bail!("La clonacion directa Windows del disco anfitrion aun no esta implementada en este build.")
}
