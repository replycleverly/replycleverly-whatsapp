# ---------------------------------------------------------------------------
# app.py
# ---------------------------------------------------------------------------
# Flask application entry point.
#
# Responsibilities:
#   - Load environment variables (.env for local dev, system vars in production)
#   - Create the Flask app instance
#   - Register all Blueprints (routes are defined in routes/)
#
# Adding a new group of endpoints:
#   1. Create routes/<name>.py with a Blueprint
#   2. Import and register it here with app.register_blueprint()
# ---------------------------------------------------------------------------

import logging
import os

from dotenv import load_dotenv
from flask import Flask, redirect, Response

from routes.health import health_bp
from routes.webhook import webhook_bp

# Load .env for local development; a no-op in production where vars are injected
# by the runtime environment (Docker, cloud run, etc.).
load_dotenv()


def _use_cloud_logging() -> bool:
    """Use GCP Cloud Logging only on managed GCP runtimes (e.g. Cloud Run)."""
    if os.environ.get("K_SERVICE"):
        return True
    return os.environ.get("ENABLE_CLOUD_LOGGING", "").lower() == "true"


def _configure_local_logging() -> None:
    """Colored stderr logging for local development only."""
    import colorlog

    handler = colorlog.StreamHandler()
    handler.setFormatter(colorlog.ColoredFormatter(
        "%(log_color)s%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        datefmt="%H:%M:%S",
        log_colors={
            "DEBUG":    "cyan",
            "INFO":     "green",
            "WARNING":  "yellow",
            "ERROR":    "red",
            "CRITICAL": "bold_red",
        },
    ))

    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(logging.INFO)


def _configure_logging() -> None:
    if _use_cloud_logging():
        try:
            import google.cloud.logging

            google.cloud.logging.Client().setup_logging()
            return
        except Exception:
            logging.basicConfig(
                level=logging.INFO,
                format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
            )
            logging.getLogger(__name__).warning(
                "Cloud Logging setup failed; falling back to stderr"
            )
            return

    _configure_local_logging()


_configure_logging()


def create_app() -> Flask:
    """
    Application factory.

    Using a factory function (rather than a module-level app instance) makes the
    app easier to test — each test can call create_app() to get a fresh instance
    without shared state leaking between test cases.

    Returns:
        Configured Flask application instance.
    """
    app = Flask(__name__)

    # Register blueprints
    # webhook_bp handles POST /api/webhook/knowledge-upload
    # Auth (x-webhook-key) is enforced inside the blueprint via before_request.
    @app.route("/")
    def root():
        return redirect("https://www.replycleverly.com/", 308)

    @app.route("/favicon.ico")
    def favicon():
        return redirect("https://www.replycleverly.com/favicon.ico", 308)

    @app.get("/robots.txt")
    def robots():
        return Response("User-agent: *\nDisallow: /", mimetype="text/plain")
    app.register_blueprint(health_bp)
    app.register_blueprint(webhook_bp)

    return app


# ---------------------------------------------------------------------------
# Entry point (local development only)
# ---------------------------------------------------------------------------

# The app is created once at module level so `flask run` and gunicorn/uvicorn
# can import it as `app` without going through the factory manually.
app = create_app()

if __name__ == "__main__":
    # FLASK_DEBUG=true enables hot-reload and the interactive debugger locally.
    # Never run with debug=True in production;
    debug = os.environ.get("FLASK_DEBUG", "false").lower() == "true"
    app.run(debug=debug)
