import os
import sys
import traceback

sys.path.append(os.path.dirname(os.path.abspath(__file__)))

from flask import Flask, Response, request
from werkzeug.exceptions import HTTPException

import db_pgsql as pg_db
from helpers import CORS_HEADERS, get_client_ip, json_resp
from routes_student import student_bp
from routes_tools import tools_bp
from routes_admin import admin_bp

app = Flask(__name__)
app.url_map.strict_slashes = False


@app.before_request
def guard_request():
    if request.method == "OPTIONS":
        return Response("", status=204, headers=CORS_HEADERS)
    ip = get_client_ip()
    try:
        if pg_db.query_one("SELECT 1 FROM banned_ips WHERE ip = %s", (ip,)):
            return json_resp({"error": "Access Denied"}, 403)
    except Exception:
        pass
    return None


@app.errorhandler(Exception)
def handle_exception(e):
    if isinstance(e, HTTPException):
        return e.get_response()
    traceback.print_exc()
    return json_resp({"error": "Internal Server Error", "details": str(e)}, 500)


# Register all blueprints under both /api/* (Vercel) and /* (direct local Flask)
for bp in (student_bp, tools_bp, admin_bp):
    app.register_blueprint(bp, url_prefix="/api")
    app.register_blueprint(bp, url_prefix="/", name=f"{bp.name}_root")


if __name__ == "__main__":
    app.run()
