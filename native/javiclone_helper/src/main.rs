mod crypto;
mod manifest;
mod platform;
mod protocol;

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use std::io::Read;
use std::path::PathBuf;

use manifest::inspect_image;
use platform::current;
use protocol::HelperJobInput;

#[derive(Parser)]
#[command(name = "javiclone_helper")]
#[command(about = "Helper nativo de JaviClone", long_about = None)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    ListDisks,
    InspectImage {
        #[arg(long)]
        path: PathBuf,
    },
    CreateImage,
    RestoreImage,
    DirectClone,
}

fn read_job_input() -> Result<HelperJobInput> {
    let mut buffer = String::new();
    std::io::stdin()
        .read_to_string(&mut buffer)
        .context("No se pudo leer JSON desde stdin")?;
    serde_json::from_str(&buffer).context("No se pudo parsear el JSON de entrada")
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.command {
        Commands::ListDisks => {
            println!("{}", serde_json::to_string_pretty(&current::list_disks()?)?);
        }
        Commands::InspectImage { path } => {
            println!("{}", serde_json::to_string_pretty(&inspect_image(&path)?)?);
        }
        Commands::CreateImage => {
            let input = read_job_input()?;
            current::create_image(input)?;
        }
        Commands::RestoreImage => {
            let input = read_job_input()?;
            current::restore_image(input)?;
        }
        Commands::DirectClone => {
            let input = read_job_input()?;
            current::direct_clone(input)?;
        }
    }

    Ok(())
}
