use anyhow::{bail, Result};

use crate::protocol::{DiskSummary, HelperJobInput};

pub fn list_disks() -> Result<Vec<DiskSummary>> {
    bail!("Esta plataforma no esta soportada por JaviClone v1.")
}

pub fn create_image(_input: HelperJobInput) -> Result<()> {
    bail!("Esta plataforma no esta soportada por JaviClone v1.")
}

pub fn restore_image(_input: HelperJobInput) -> Result<()> {
    bail!("Esta plataforma no esta soportada por JaviClone v1.")
}

pub fn direct_clone(_input: HelperJobInput) -> Result<()> {
    bail!("Esta plataforma no esta soportada por JaviClone v1.")
}
