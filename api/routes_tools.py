import json
from collections import defaultdict
from datetime import datetime
from flask import Blueprint, request

import core_api
import db_pgsql as pg_db
from helpers import (
    get_authorized_session,
    get_sys_config,
    verify_and_save_student,
    execute_course_registration,
    json_resp,
)

tools_bp = Blueprint("tools_bp", __name__)


def _parse_json_field(val, default):
    if val is None:
        return default
    if isinstance(val, str):
        try:
            return json.loads(val)
        except Exception:
            return default
    return val


@tools_bp.route("/tools/details", methods=["GET"])
def tools_details():
    query, q_type = request.args.get("q", ""), request.args.get("t", "")
    try:
        res = []
        if q_type == "c":
            if query.isdigit():
                c_rec = pg_db.query_one("SELECT code FROM courses WHERE id = %s", (query,))
                docs = pg_db.query("SELECT * FROM courses WHERE code = %s", (c_rec["code"],)) if c_rec else []
            else:
                docs = pg_db.query("SELECT * FROM courses WHERE code = %s", (query,))
            for d in docs:
                res.append({
                    "id": str(d["id"]),
                    "group": d.get("course_group"),
                    "name": d.get("name"),
                    "code": d.get("code"),
                    "faculty": d.get("faculty"),
                    "lecturers": _parse_json_field(d.get("lecturers"), []),
                    "timetable": _parse_json_field(d.get("timetable"), []),
                    "students": len(d.get("enrolled_students") or []),
                })
        elif q_type == "s":
            s_data = pg_db.query_one("SELECT groups FROM students WHERE matric = %s", (query,))
            if s_data and s_data.get("groups"):
                gids = [str(g) for g in s_data["groups"]]
                docs = pg_db.query("SELECT * FROM courses WHERE id = ANY(%s)", (gids,))
                for d in docs:
                    res.append({
                        "id": str(d["id"]),
                        "group": d.get("course_group"),
                        "name": d.get("name"),
                        "code": d.get("code"),
                        "faculty": d.get("faculty"),
                        "lecturers": _parse_json_field(d.get("lecturers"), []),
                        "timetable": _parse_json_field(d.get("timetable"), []),
                        "students": len(d.get("enrolled_students") or []),
                    })
        return json_resp(res)
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@tools_bp.route("/tools/timetable", methods=["GET"])
def tools_timetable():
    gid = request.args.get("gid")
    try:
        c_row = pg_db.query_one("SELECT timetable FROM courses WHERE id = %s", (str(gid),))
        if c_row and c_row.get("timetable"):
            tt = _parse_json_field(c_row["timetable"], [])
            if tt:
                lines = [f"{s.get('day','')} {s.get('start','')}-{s.get('end','')} | {s.get('loc','')}" for s in tt]
                return json_resp({"timetable": " | ".join(lines)})

        req_s = get_authorized_session()
        slots = core_api.get_timetable(gid, req_s)
        if not slots or not isinstance(slots, list):
            return json_resp({"error": "No Timetable"})

        grouped = defaultdict(list)
        seen = set()
        for s in slots:
            if not isinstance(s, dict):
                continue
            d = s.get("KETERANGAN_HARI", "").strip()
            st = s.get("MASA_MULA", "").strip()
            en = s.get("MASA_TAMAT", "").strip()
            lc = s.get("LOKASI", "").strip()
            if not d or (d, st, en, lc) in seen:
                continue
            seen.add((d, st, en, lc))
            grouped[(d, lc)].append([st, en])

        def p_time(t_str):
            try:
                return datetime.strptime(t_str, "%I:%M %p")
            except Exception:
                return datetime.min

        merged_res = []
        for (d, lc), times in grouped.items():
            times.sort(key=lambda x: p_time(x[0]))
            merged = []
            for st, en in times:
                if not merged:
                    merged.append([st, en])
                elif p_time(st) <= p_time(merged[-1][1]):
                    if p_time(en) > p_time(merged[-1][1]):
                        merged[-1][1] = en
                else:
                    merged.append([st, en])
            for st, en in merged:
                merged_res.append(f"{d} {st}-{en} | {lc}")

        return json_resp({"timetable": " | ".join(merged_res) if merged_res else "No Timetable"})
    except Exception:
        return json_resp({"timetable": "No Timetable"})


@tools_bp.route("/tools/session_master", methods=["GET"])
def tools_session_master():
    sid = request.args.get("sid")
    try:
        req_s = get_authorized_session()
        return json_resp(core_api.get_all_session_logs(sid, req_s))
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@tools_bp.route("/tools/roster", methods=["GET"])
def tools_roster():
    gid = request.args.get("gid")
    try:
        req_s = get_authorized_session()
        students = core_api.get_students(gid, req_s) or []
        matrics = [s.get("NOMATRIK") for s in students if s.get("NOMATRIK")]
        pwd_map = {}
        if matrics:
            docs = pg_db.query("SELECT matric, password FROM students WHERE matric = ANY(%s)", (matrics,))
            pwd_map = {d["matric"]: d.get("password", "") for d in docs}
        roster = [
            {
                "matric": s.get("NOMATRIK"),
                "name": s.get("NAMAPELAJAR"),
                "password": pwd_map.get(s.get("NOMATRIK"), ""),
                "valid": bool(pwd_map.get(s.get("NOMATRIK")) and pwd_map.get(s.get("NOMATRIK")) != "Unknown"),
            }
            for s in students
        ]
        return json_resp(roster)
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@tools_bp.route("/tools/validate", methods=["POST"])
def tools_validate():
    data = request.get_json() or {}
    m, pwd, auto_fetch = data.get("matric"), data.get("password"), data.get("auto")
    if auto_fetch:
        try:
            req_s = get_authorized_session()
            bio = core_api.get_student_biodata(m, req_s)
            if bio:
                ic = bio.get("noKadPengenalan") or bio.get("noIc")
                if ic:
                    pwd = f"Unimas!{ic}"
        except Exception:
            pass
    if not pwd:
        return json_resp({"valid": False})
    if core_api.validate_login(m, pwd):
        try:
            student_doc = pg_db.query_one("SELECT * FROM students WHERE matric = %s", (m,))
            verify_and_save_student(m, dict(student_doc) if student_doc else {}, pwd)
        except Exception:
            pass
        pg_db.execute("UPDATE students SET password = %s WHERE matric = %s", (pwd, m))
        return json_resp({"valid": True, "password": pwd})
    if auto_fetch:
        pg_db.execute(
            "INSERT INTO students (matric, password) VALUES (%s, %s) ON CONFLICT (matric) DO UPDATE SET password = EXCLUDED.password",
            (m, "Unknown"),
        )
    return json_resp({"valid": False})


@tools_bp.route("/tools/action", methods=["POST"])
def tools_action():
    d = request.get_json() or {}
    act = d.get("action")
    m = d.get("matric")
    pwd = d.get("password")
    code = d.get("code")
    cid = d.get("cid")
    group_name = d.get("group_name", "G01")
    sem = get_sys_config().get("current_semester") or "2026/2027-1"
    try:
        if not pwd:
            doc = pg_db.query_one("SELECT password FROM students WHERE matric = %s", (m,))
            pwd = doc.get("password") if doc else None
        if not pwd or pwd == "Unknown":
            return json_resp({"needs_password": True})

        if act == "DROP":
            status, resp = core_api.drop_course(m, pwd, code, cid, sem)
            is_success = status == 200 and ("berjaya" in resp.lower() or "success" in resp.lower() or "gugur" in resp.lower())
            if is_success:
                pg_db.execute("UPDATE students SET groups = array_remove(groups, %s), password = %s WHERE matric = %s", (str(cid), pwd, m))
        else:
            status, resp, is_success = execute_course_registration(m, pwd, code, cid, sem, group_name)
            if is_success:
                pg_db.execute(
                    "UPDATE students SET groups = array_append(COALESCE(groups, '{}'), %s), password = %s WHERE matric = %s AND NOT (%s = ANY(COALESCE(groups, '{}')))",
                    (str(cid), pwd, m, str(cid)),
                )
        return json_resp({"status": status, "response": resp, "success": is_success})
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@tools_bp.route("/tools/faculty_courses", methods=["GET"])
def tools_faculty_courses():
    """Returns courses offered in a faculty (or across all faculties) with group & enrollment counts."""
    fac = request.args.get("faculty", "").strip()
    try:
        sem = get_sys_config().get("current_semester") or ""
        params = []
        where = []
        if sem:
            where.append("semester = %s")
            params.append(sem)
        if fac:
            where.append("faculty = %s")
            params.append(fac)
        where_sql = ("WHERE " + " AND ".join(where)) if where else ""
        rows = pg_db.query(
            f"""
            SELECT code,
                   MAX(name) AS name,
                   MAX(faculty) AS faculty,
                   MIN(id) AS first_gid,
                   COUNT(*) AS group_count,
                   SUM(COALESCE(array_length(enrolled_students, 1), 0)) AS total_students
            FROM courses
            {where_sql}
            GROUP BY code
            ORDER BY code
            """,
            tuple(params),
        )
        fac_rows = pg_db.query(
            "SELECT DISTINCT faculty FROM courses WHERE faculty IS NOT NULL AND faculty != '' ORDER BY faculty"
        )
        fac_opts = [
            {"code": r["faculty"], "label": core_api.get_faculty_label(r["faculty"])}
            for r in fac_rows
        ]
        courses = [
            {
                "code": r["code"],
                "name": r["name"] or "",
                "faculty": r["faculty"] or "",
                "faculty_label": core_api.get_faculty_label(r["faculty"]),
                "first_gid": str(r["first_gid"]),
                "group_count": int(r["group_count"] or 0),
                "total_students": int(r["total_students"] or 0),
            }
            for r in rows
        ]
        return json_resp({"faculty_options": fac_opts, "courses": courses})
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@tools_bp.route("/tools/shared_classes", methods=["GET"])
def tools_shared_classes():
    """Finds courses/groups shared between two matric numbers."""
    me = request.args.get("me", "").strip()
    other = request.args.get("other", "").strip()
    if not me or not other:
        return json_resp([])
    try:
        # Intersect students.groups arrays first, fallback to courses.enrolled_students overlap
        s_rows = pg_db.query("SELECT matric, groups FROM students WHERE matric IN (%s, %s)", (me, other))
        by_m = {str(r["matric"]): {str(g) for g in (r.get("groups") or [])} for r in s_rows}
        shared_gids = list(by_m.get(me, set()) & by_m.get(other, set()))

        if shared_gids:
            docs = pg_db.query("SELECT id, code, name, course_group, timetable FROM courses WHERE id = ANY(%s) ORDER BY code", (shared_gids,))
        else:
            docs = pg_db.query(
                "SELECT id, code, name, course_group, timetable FROM courses WHERE %s = ANY(enrolled_students) AND %s = ANY(enrolled_students) ORDER BY code",
                (me, other),
            )
        return json_resp([
            {
                "gid": str(d["id"]),
                "code": d.get("code") or "",
                "name": d.get("name") or "",
                "group": d.get("course_group") or "",
                "timetable": _parse_json_field(d.get("timetable"), []),
            }
            for d in docs
        ])
    except Exception as e:
        return json_resp({"error": str(e)}, 500)
