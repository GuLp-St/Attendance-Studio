import json
import traceback
from datetime import datetime, timedelta, timezone, date
from decimal import Decimal
from flask import Response, request
import requests
from pywebpush import webpush, WebPushException

import core_api
import db_pgsql as pg_db

ADMIN_SECRET_KEY = "nexus"
MYT_TZ = timezone(timedelta(hours=8))

VAPID_PUBLIC_KEY = "BGRJsd1U5wtbyyO8MyKeLCowG9U2YJZ8gW9TyLHZxTBpw_EV2VnloxLhemZxnWKI-4f11JeIM8eMUrncrlzC5TU"
VAPID_PRIVATE_KEY = "QtGtGXrdy2k7WqE1WpmNrBS6zV1_g3hQ44YeZGW9cPM"
VAPID_CLAIMS = {"sub": "mailto:admin@attendance-studio.com"}

CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Device-ID",
    "Content-Type": "application/json",
}


def json_serial(obj):
    if isinstance(obj, (datetime, date)):
        return obj.isoformat()
    if isinstance(obj, timedelta):
        return str(obj)
    if isinstance(obj, Decimal):
        return float(obj)
    raise TypeError(f"Type {type(obj)} not serializable")


def json_resp(data, status=200):
    return Response(json.dumps(data, default=json_serial), status=status, headers=CORS_HEADERS)


def get_malaysia_time():
    return datetime.now(MYT_TZ)


def get_sys_config():
    pg_db.ensure_schema()
    conf = pg_db.query_one("SELECT * FROM system_config WHERE id = 'config'") or {}
    return {
        "current_semester": conf.get("current_semester", "") or "",
        "act_start_id": int(conf.get("act_last_scanned_id") or 107000),
        "act_months": int(conf.get("act_time_threshold") or 6),
        "priority_courses": conf.get("priority_courses") or [],
        "system_matric": conf.get("system_matric") or "",
        "system_pwd": conf.get("system_pwd") or "",
    }


def get_authorized_credentials():
    cfg = get_sys_config()
    sys_m = cfg.get("system_matric")
    pwd = cfg.get("system_pwd")

    if not pwd or pwd == "Unknown":
        row = pg_db.query_one(
            "SELECT matric, password FROM students WHERE password IS NOT NULL AND password != 'Unknown' LIMIT 1"
        )
        if row:
            sys_m = row["matric"]
            pwd = row["password"]

    if not sys_m or not pwd:
        raise RuntimeError("CRITICAL: No valid system credentials found in database.")
    return sys_m, pwd


def get_authorized_session():
    sys_m, pwd = get_authorized_credentials()
    s = requests.Session()
    core_api.configure_session(s, sys_m, pwd)
    return s


def get_client_ip():
    fwd = request.headers.getlist("X-Forwarded-For")
    if fwd:
        return fwd[0]
    return request.remote_addr


def log_action(ip, matric, action, details=""):
    try:
        dev_id = request.headers.get("X-Device-ID", "unknown")
        pg_db.execute(
            "INSERT INTO logs (timestamp, log_type, ip, device_id, matric, action, details) VALUES (%s, %s, %s, %s, %s, %s, %s)",
            (get_malaysia_time(), "USER_ACTION", ip, dev_id, matric, action, str(details)),
        )
    except Exception:
        pass


def send_web_push(matric, payload):
    try:
        subs = pg_db.query("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE matric = %s", (matric,))
        for sub in subs:
            try:
                webpush(
                    subscription_info={
                        "endpoint": sub["endpoint"],
                        "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]},
                    },
                    data=json.dumps(payload),
                    vapid_private_key=VAPID_PRIVATE_KEY,
                    vapid_claims=VAPID_CLAIMS,
                )
            except WebPushException as ex:
                if ex.response and ex.response.status_code in (404, 410):
                    pg_db.execute("DELETE FROM push_subscriptions WHERE endpoint = %s", (sub["endpoint"],))
            except Exception:
                pass
    except Exception:
        traceback.print_exc()


def create_notification(matric, n_type, title, status, details, mode):
    try:
        user_doc = pg_db.query_one(
            "SELECT notif_enabled, notif_push_enabled, notif_autojobs, notif_daily, notif_class_awareness FROM students WHERE matric = %s",
            (matric,),
        )
        if user_doc:
            if not user_doc.get("notif_enabled", False):
                return
            if mode == "daily":
                should_send = user_doc.get("notif_daily", False)
            elif mode == "awareness":
                should_send = user_doc.get("notif_class_awareness", False)
            else:
                should_send = user_doc.get("notif_autojobs", False)
            if not should_send:
                return

        pg_db.execute(
            "INSERT INTO notifications (timestamp, matric, type, title, status, details, mode) VALUES (%s, %s, %s, %s, %s, %s, %s)",
            (get_malaysia_time(), matric, n_type, title, status, details, mode),
        )

        if user_doc and user_doc.get("notif_push_enabled", False):
            payload = {"title": f"[{status}] {title}" if status else title, "body": details}
            try:
                c_res = pg_db.query_one("SELECT COUNT(*) as c FROM notifications WHERE matric = %s", (matric,))
                if c_res:
                    payload["badgeCount"] = c_res.get("c", 1)
            except Exception:
                pass
            send_web_push(matric, payload)
    except Exception:
        pass


def save_sync_log(log_type_key, status, messages, items_count):
    try:
        type_map = {
            "CLASS": ("SYNC", "CLASS"),
            "STUDENT": ("SYNC", "STUDENT"),
            "ACTIVITY": ("SYNC", "ACTIVITY"),
        }
        db_log_type, db_category = type_map.get(log_type_key, ("SYNC", log_type_key))
        pg_db.execute(
            "INSERT INTO logs (timestamp, log_type, category, status, log_text, items_found) VALUES (%s, %s, %s, %s, %s, %s)",
            (get_malaysia_time(), db_log_type, db_category, status, "\n".join(messages), items_count),
        )
        pg_db.execute(
            """
            DELETE FROM logs WHERE id IN (
                SELECT id FROM logs WHERE log_type = %s AND category = %s
                ORDER BY timestamp DESC OFFSET 10
            )
            """,
            (db_log_type, db_category),
        )
    except Exception:
        pass


def save_job_log(category, status, items_processed, log_text=""):
    try:
        pg_db.execute(
            "INSERT INTO logs (timestamp, log_type, category, status, items_processed, log_text) VALUES (%s, %s, %s, %s, %s, %s)",
            (get_malaysia_time(), "JOB", category, status, items_processed, log_text),
        )
        pg_db.execute(
            """
            DELETE FROM logs WHERE id IN (
                SELECT id FROM logs WHERE log_type = 'JOB' AND category = %s
                ORDER BY timestamp DESC OFFSET 10
            )
            """,
            (category,),
        )
    except Exception:
        pass


def resolve_student_password(matric, req_session=None):
    """Returns stored password from students or archive, or derives default Unimas!{IC} on demand."""
    doc = pg_db.query_one("SELECT password FROM students WHERE matric = %s", (matric,))
    pwd = doc.get("password") if doc else None
    if pwd and pwd != "Unknown":
        return pwd
    arch = pg_db.query_one("SELECT password, biodata FROM student_archive WHERE matric = %s", (matric,))
    if arch:
        if arch.get("password") and arch["password"] != "Unknown":
            return arch["password"]
        bio_cached = arch.get("biodata")
        if isinstance(bio_cached, str):
            try:
                bio_cached = json.loads(bio_cached)
            except Exception:
                bio_cached = None
        if isinstance(bio_cached, dict):
            ic = bio_cached.get("noKadPengenalan") or bio_cached.get("noIc")
            if ic:
                return f"Unimas!{ic}"
    try:
        s = req_session or get_authorized_session()
        bio = core_api.get_student_biodata(matric, s)
        if bio:
            ic = bio.get("noKadPengenalan") or bio.get("noIc")
            if ic:
                return f"Unimas!{ic}"
    except Exception:
        pass
    return None


def verify_and_save_student(m, data, pwd):
    """Lazily verifies credentials and caches academic profile into PostgreSQL."""
    if not pwd or pwd == "Unknown":
        pg_db.execute("UPDATE students SET password = 'Unknown', last_verified = %s WHERE matric = %s", (get_malaysia_time(), m))
        return False, f"{m}: Cached as Unverified"

    bio = core_api.spc_fetch(f"api/v1/biodata/personal-v2/{m}", m, pwd)
    if not bio:
        pg_db.execute("UPDATE students SET password = 'Unknown', last_verified = %s WHERE matric = %s", (get_malaysia_time(), m))
        return False, f"{m}: Invalid Data/Credential"

    prog = bio.get("namaProgram", "Unknown")
    summary = core_api.spc_fetch(f"api/v1/result/summary/{m}", m, pwd)
    cgpa = 0.0
    if isinstance(summary, list) and summary:
        try:
            cgpa = float(summary[0].get("cgpa") or 0.0)
        except Exception:
            pass
    else:
        transcript = core_api.spc_fetch(f"api/v1/result/transcript/{m}", m, pwd)
        if isinstance(transcript, list) and transcript and "cgpa" in transcript[0]:
            try:
                cgpa = float(transcript[0]["cgpa"])
            except Exception:
                pass

    is_timetableable = core_api.validate_login(m, pwd)
    faculty = bio.get("fakulti") or bio.get("namaFakulti") or bio.get("Fakulti") or data.get("faculty") or "Unknown Faculty"
    intake = bio.get("sesiPelan") or bio.get("Sesi Pelan") or data.get("intake") or "Unknown Intake"
    name = bio.get("namaPelajar") or bio.get("nama") or data.get("name", "Unknown")

    pg_db.execute(
        """
        INSERT INTO students (matric, name, cgpa, program, password, faculty, intake_year, timetable_ready, last_verified)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (matric) DO UPDATE SET
            name = EXCLUDED.name, cgpa = EXCLUDED.cgpa, program = EXCLUDED.program,
            password = EXCLUDED.password, faculty = EXCLUDED.faculty,
            intake_year = EXCLUDED.intake_year, timetable_ready = EXCLUDED.timetable_ready, last_verified = EXCLUDED.last_verified
        """,
        (m, name, cgpa, prog, pwd, faculty, intake, is_timetableable, get_malaysia_time()),
    )
    return True, f"{m}: Valid - CGPA {cgpa} - TT: {is_timetableable}"


def execute_course_registration(matric, pwd, code, gid, sem, group_name="G01"):
    """Registers a course with automatic P -> T fallback; returns (status_code, resp_text, is_success)."""
    status_c, resp_c = core_api.register_course(matric, pwd, code, gid, sem, group_name, "P")
    resp_str = str(resp_c).lower()

    def _ok(text):
        return (
            "berjaya" in text
            or "success" in text
            or '"error":false' in text.replace(" ", "")
            or "sudah berdaftar" in text
            or "already registered" in text
        )

    is_success = status_c == 200 and _ok(resp_str)
    if not is_success and ("error\":true" in resp_str.replace(" ", "") or "taraf" in resp_str or "syarat" in resp_str):
        status_c, resp_c = core_api.register_course(matric, pwd, code, gid, sem, group_name, "T")
        resp_str = str(resp_c).lower()
        is_success = status_c == 200 and _ok(resp_str)
    return status_c, resp_c, is_success


def normalize_archive_tuple(bio, password="Unknown", cgpa=0.0):
    """Maps UNIMAS courseregcloud biodata dict to student_archive row tuple."""
    if not isinstance(bio, dict):
        return None
    matric = str(bio.get("noMatrik") or bio.get("matric") or "").strip()
    if not matric:
        return None
    name = (bio.get("namaPelajar") or bio.get("NAMAPELAJAR") or bio.get("nama") or f"Student {matric}").strip()
    faculty = (
        bio.get("namaFakultiBi")
        or bio.get("namaFakulti")
        or bio.get("fakulti")
        or bio.get("namaSingkatanFakultiBi")
        or "Unknown Faculty"
    )
    program = bio.get("namaProgramBi") or bio.get("namaProgram") or "Unknown Program"
    intake = bio.get("tahunMasuk") or bio.get("sesiPelan") or bio.get("pelanPembelajaran") or ""
    status = bio.get("statusPelajarBi") or bio.get("statusPelajar") or str(bio.get("kodStatusPelajar") or "")
    return (matric, name, faculty, program, str(intake), str(status), password or "Unknown", float(cgpa or 0.0), json.dumps(bio))


def save_student_archive(bio_list):
    """Upserts a list of normalized archive tuples into student_archive."""
    rows = [r for r in bio_list if r]
    if not rows:
        return 0
    pg_db.ensure_schema()
    pg_db.execute_batch(
        """
        INSERT INTO student_archive (matric, name, faculty, program, intake_year, status, password, cgpa, biodata, last_updated)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, NOW())
        ON CONFLICT (matric) DO UPDATE SET
            name = CASE WHEN EXCLUDED.name != '' THEN EXCLUDED.name ELSE student_archive.name END,
            faculty = COALESCE(NULLIF(EXCLUDED.faculty, 'Unknown Faculty'), student_archive.faculty),
            program = COALESCE(NULLIF(EXCLUDED.program, 'Unknown Program'), student_archive.program),
            intake_year = COALESCE(NULLIF(EXCLUDED.intake_year, ''), student_archive.intake_year),
            status = COALESCE(NULLIF(EXCLUDED.status, ''), student_archive.status),
            biodata = CASE WHEN EXCLUDED.biodata::text != '{}' THEN EXCLUDED.biodata ELSE student_archive.biodata END,
            last_updated = NOW()
        """,
        rows,
    )
    return len(rows)


def snapshot_students_to_archive(matric_list=None):
    """Preserves active students in student_archive before semester resets or unenroll cleanup."""
    try:
        pg_db.ensure_schema()
        if matric_list:
            pg_db.execute(
                """
                INSERT INTO student_archive (matric, name, faculty, program, intake_year, status, password, cgpa, last_updated)
                SELECT matric, name, faculty, program, intake_year, 'Archived', COALESCE(password, 'Unknown'), COALESCE(cgpa, 0), NOW()
                FROM students WHERE matric = ANY(%s)
                ON CONFLICT (matric) DO UPDATE SET
                    name = COALESCE(EXCLUDED.name, student_archive.name),
                    faculty = COALESCE(EXCLUDED.faculty, student_archive.faculty),
                    program = COALESCE(EXCLUDED.program, student_archive.program),
                    intake_year = COALESCE(EXCLUDED.intake_year, student_archive.intake_year),
                    password = CASE WHEN EXCLUDED.password != 'Unknown' THEN EXCLUDED.password ELSE student_archive.password END,
                    cgpa = GREATEST(EXCLUDED.cgpa, COALESCE(student_archive.cgpa, 0)),
                    last_updated = NOW()
                """,
                (list(matric_list),),
            )
        else:
            pg_db.execute(
                """
                INSERT INTO student_archive (matric, name, faculty, program, intake_year, status, password, cgpa, last_updated)
                SELECT matric, name, faculty, program, intake_year, 'Archived', COALESCE(password, 'Unknown'), COALESCE(cgpa, 0), NOW()
                FROM students
                ON CONFLICT (matric) DO UPDATE SET
                    name = COALESCE(EXCLUDED.name, student_archive.name),
                    faculty = COALESCE(EXCLUDED.faculty, student_archive.faculty),
                    program = COALESCE(EXCLUDED.program, student_archive.program),
                    intake_year = COALESCE(EXCLUDED.intake_year, student_archive.intake_year),
                    password = CASE WHEN EXCLUDED.password != 'Unknown' THEN EXCLUDED.password ELSE student_archive.password END,
                    cgpa = GREATEST(EXCLUDED.cgpa, COALESCE(student_archive.cgpa, 0)),
                    last_updated = NOW()
                """
            )
    except Exception:
        pass
