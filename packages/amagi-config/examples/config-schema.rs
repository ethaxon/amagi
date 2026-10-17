use amagi_config::ApiServerConfig;

fn main() {
    println!("{}", ApiServerConfig::config_schema_pretty_json());
}
