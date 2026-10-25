use std::{env, error::Error, process::ExitCode};

use amagi_db_migration::{Migrator, postgres_connect_options};
use clap::Parser;
use sea_orm_cli::MigrateSubcommands;
use sea_orm_migration::{cli, sea_orm::Database};

#[derive(Parser)]
#[command(version)]
struct Cli {
    #[arg(short, long, global = true, help = "Show debug messages")]
    verbose: bool,

    #[arg(
        short = 's',
        long,
        global = true,
        env = "DATABASE_SCHEMA",
        default_value = "public"
    )]
    database_schema: String,

    #[arg(
        short = 'u',
        long,
        global = true,
        env = "DATABASE_URL",
        hide_env_values = true
    )]
    database_url: Option<String>,

    #[command(subcommand)]
    command: Option<MigrateSubcommands>,
}

#[tokio::main]
async fn main() -> ExitCode {
    dotenvy::dotenv().ok();
    match run(Cli::parse()).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

async fn run(args: Cli) -> Result<(), Box<dyn Error>> {
    if matches!(
        args.command,
        Some(MigrateSubcommands::Init | MigrateSubcommands::Generate { .. })
    ) {
        cli::run_cli(Migrator::default()).await;
        return Ok(());
    }

    let (url, migration_password, application_password) = match args.database_url {
        Some(url) => (url, None, None),
        None => (
            env::var("AMAGI_DATABASE__MIGRATION_URL")
                .map_err(|_| "Set DATABASE_URL or AMAGI_DATABASE__MIGRATION_URL")?,
            env::var("AMAGI_DATABASE__MIGRATION_PASSWORD").ok(),
            env::var("AMAGI_DATABASE__PASSWORD").ok(),
        ),
    };
    let migrator = if let Some(password) = &application_password {
        if args.database_schema != "public" {
            return Err("Amagi application roles require the public schema".into());
        }
        if migration_password.as_ref() == Some(password) {
            return Err("Use different database administrator and API passwords".into());
        }
        Migrator::with_application_password(password)?
    } else {
        Migrator::default()
    };

    let mut options = postgres_connect_options(&url, migration_password.as_deref());
    options.set_schema_search_path(args.database_schema);
    if migration_password.is_some() || application_password.is_some() {
        options.sqlx_logging(false);
    }
    let db = Database::connect(options)
        .await
        .map_err(|_| "Could not connect to the migration database")?;

    match args.command {
        command @ (Some(MigrateSubcommands::Up { .. }) | None) => {
            tracing_subscriber::fmt()
                .with_env_filter(if args.verbose {
                    "debug"
                } else {
                    "sea_orm_migration=info"
                })
                .without_time()
                .with_target(false)
                .init();
            let steps = match command {
                Some(MigrateSubcommands::Up { num }) => num,
                _ => None,
            };
            migrator.apply_pending(&db, steps).await?;
        }
        Some(command) => cli::run_migrate(migrator, &db, Some(command), args.verbose).await?,
    }
    Ok(())
}
