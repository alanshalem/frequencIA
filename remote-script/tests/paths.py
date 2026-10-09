from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
PROTOCOL_DIR = REPO_ROOT / "protocol"
COMMAND_SCHEMAS_DIR = str(PROTOCOL_DIR / "schemas" / "commands")
COMMAND_FIXTURES_DIR = PROTOCOL_DIR / "fixtures" / "commands"
