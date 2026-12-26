"""Runtime configuration, read from environment variables (or services/api/.env)."""

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", env_prefix="REPOMIND_", extra="ignore")

    # Database. Leave empty to run an embedded PostgreSQL 16 + pgvector (pgserver)
    # under data_dir; set to a postgresql+psycopg:// URL for a managed database.
    database_url: str = ""
    data_dir: Path = ROOT / ".data"

    # GitHub. Unauthenticated requests are limited to 60/hour; a token raises that.
    github_token: str = ""

    # Default repository shown to signed-out visitors.
    demo_repo: str = "shailesh2229/campus-connect"
    demo_branch: str = "main"

    # Retrieval
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    embedding_dim: int = 384
    candidates_per_list: int = 20
    # RRF weight of keyword hits; 0.5 raised MRR 0.587 -> 0.680 on the Campus Connect set (tuned on that set)
    lexical_weight: float = 0.5
    context_passages: int = 6
    # The 3B local model reads fewer, shorter passages: prompt processing dominates its latency.
    local_context_passages: int = 4
    local_passage_chars: int = 1000
    # No first token from the local model within this many seconds -> answer extractively instead.
    local_first_token_s: float = 25.0
    # Run a 1-token generation when the local model has been idle this long, so its weights stay paged in.
    local_keepwarm_s: float = 240.0
    answer_cache: bool = True

    # Generation. Claude is used when Anthropic credentials resolve; the local MLX
    # model runs on Apple Silicon with no key; "extractive" needs neither.
    anthropic_model: str = "claude-opus-5-6"
    anthropic_effort: str = "low"  # low suits short grounded Q&A; raise to medium/high for harder questions
    local_model: str = "mlx-community/Qwen2.5-Coder-3B-Instruct-4bit"
    default_provider: str = "auto"  # auto | anthropic | local | extractive

    # Guardrails
    max_files_per_import: int = 2000
    max_file_bytes: int = 200_000
    max_question_chars: int = 2000
    requests_per_visitor_per_hour: int = 60

    # Configurable provider rates in USD per million tokens (estimates, not bills)
    embed_rate_per_mtok: float = 0.0  # local model
    anthropic_input_rate_per_mtok: float = 4.0
    anthropic_output_rate_per_mtok: float = 20.0

    cors_origins: str = "http://localhost:3100,http://127.0.0.1:3100"


settings = Settings()
