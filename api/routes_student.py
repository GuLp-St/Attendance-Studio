import json
import time
import traceback
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta
from flask import Blueprint, request

import core_api
import db_pgsql as pg_db
from helpers import (
    MYT_TZ,
    get_malaysia_time,
    get_sys_config,
    get_authorized_session,
    get_client_ip,
    log_action,
    resolve_student_password,
    verify_and_save_student,
    normalize_archive_tuple,
    save_student_archive,
    json_resp,
    VAPID_PUBLIC_KEY,
)

student_bp = Blueprint("student_bp", __name__)

_STAFF_CACHE = {"ts": 0, "rows": []}


def _parse_json_field(val, default):
    if val is None:
        return default
    if isinstance(val, str):
        try:
            return json.loads(val)
        except Exception:
            return default
    return val


@student_bp.route("/directory", methods=["GET"])
def directory():
    dir_type = request.args.get("type", "student")
    try:
        if dir_type == "student":
            students = pg_db.query("SELECT matric as m, name as n, 's' as t FROM students ORDER BY matric")
            courses = pg_db.query(
                "SELECT MIN(id) as m, CONCAT(code, ' ', name) as n, 'c' as t FROM courses GROUP BY code, name ORDER BY m"
            )
            return json_resp(list(students) + list(courses))

        orgs = pg_db.query("SELECT id as m, name as n, activities FROM organizers ORDER BY id")
        results = []
        for org in orgs:
            acts = _parse_json_field(org.get("activities"), [])
            act_names = [a["name"] if isinstance(a, dict) and "name" in a else str(a) for a in acts if a]
            results.append({"m": org["m"], "n": org["n"], "a": " | ".join(act_names)})
        return json_resp(results)
    except Exception as e:
        traceback.print_exc()
        return json_resp([{"error": str(e)}])


@student_bp.route("/directory_dump", methods=["GET"])
def directory_dump():
    try:
        rows = pg_db.query(
            "SELECT matric as m, name as n, faculty as f, program as p, intake_year as i, cgpa as c, password as pw FROM students ORDER BY matric"
        )
        return json_resp(list(rows))
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/search", methods=["GET"])
def search():
    query = request.args.get("q", "").strip()
    if len(query) < 2:
        return json_resp([])
    try:
        q = f"%{query}%"
        docs = pg_db.query(
            "SELECT matric as m, name as n, 's' as t FROM students WHERE matric ILIKE %s OR name ILIKE %s LIMIT 10",
            (q, q),
        )
        courses = pg_db.query(
            "SELECT MIN(id) as m, CONCAT(code, ' ', name) as n, 'c' as t FROM courses WHERE code ILIKE %s OR name ILIKE %s GROUP BY code, name LIMIT 10",
            (q, q),
        )
        return json_resp(list(docs) + list(courses))
    except Exception:
        return json_resp([])


@student_bp.route("/dashboard", methods=["GET"])
def dashboard():
    matric = request.args.get("matric", "").strip()
    if not matric:
        return json_resp({"error": "Missing matric"}, 400)
    log_action(get_client_ip(), matric, "VIEW_DASHBOARD")

    try:
        pg_db.ensure_schema()
        doc = pg_db.query_one("SELECT * FROM students WHERE matric = %s", (matric,))
        req_session = None

        # On-demand lookup if student isn't in PostgreSQL yet
        if not doc:
            try:
                req_session = get_authorized_session()
                bio = core_api.get_student_biodata(matric, req_session)
                if bio:
                    name = bio.get("namaPelajar") or bio.get("NAMAPELAJAR") or bio.get("nama") or f"Student {matric}"
                    faculty = bio.get("namaFakulti") or bio.get("fakulti") or "Unknown Faculty"
                    program = bio.get("namaProgram") or "Unknown Program"
                    intake = bio.get("sesiPelan") or bio.get("Sesi Pelan") or "Unknown"
                    pg_db.execute(
                        "INSERT INTO students (matric, name, faculty, program, intake_year, password) VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING",
                        (matric, name, faculty, program, intake, "Unknown"),
                    )
                    doc = pg_db.query_one("SELECT * FROM students WHERE matric = %s", (matric,))
            except Exception:
                pass

        if not doc:
            return json_resp({"error": "User not found in system directory"}, 404)

        user_data = dict(doc)
        group_ids = [str(g) for g in (user_data.get("groups") or [])]
        following_ids = user_data.get("following") or []

        active_autoscan = {}
        try:
            for j in pg_db.query("SELECT gid, mode FROM autoscan_jobs WHERE matric = %s AND status = 'pending'", (matric,)):
                active_autoscan[str(j["gid"])] = j.get("mode", "crowd")
        except Exception:
            pass

        active_auto_register = []
        try:
            for j in pg_db.query(
                "SELECT a.gid, c.code, c.name, c.course_group FROM auto_register_jobs a LEFT JOIN courses c ON a.gid = c.id WHERE a.matric = %s",
                (matric,),
            ):
                active_auto_register.append({
                    "gid": str(j["gid"]),
                    "code": j.get("code") or "Unknown",
                    "name": j.get("name") or "",
                    "group": j.get("course_group") or "",
                })
        except Exception:
            pass

        courses_out = []
        raw_timetable = []
        missing_gids = []
        missing_tt_courses = []  # Courses in DB that have no cached timetable yet

        if group_ids:
            db_courses = pg_db.query(
                "SELECT id, code, name, semester, course_group, faculty, lecturers, timetable FROM courses WHERE id = ANY(%s)",
                (group_ids,),
            )
            course_map = {str(c["id"]): dict(c) for c in db_courses}

            for gid in group_ids:
                c = course_map.get(gid)
                if c and c.get("code"):
                    lecturers = _parse_json_field(c.get("lecturers"), [])
                    tt_slots = _parse_json_field(c.get("timetable"), [])
                    courses_out.append({
                        "id": gid,
                        "gid": gid,
                        "code": c["code"],
                        "name": c.get("name") or "",
                        "group": c.get("course_group") or "",
                        "semester": c.get("semester") or "",
                        "faculty": c.get("faculty") or "",
                        "lecturers": lecturers,
                        "autoscan_active": gid in active_autoscan,
                        "autoscan_mode": active_autoscan.get(gid),
                    })
                    if tt_slots:
                        for slot in tt_slots:
                            if isinstance(slot, dict) and slot.get("day"):
                                raw_timetable.append({
                                    "day": slot["day"],
                                    "start": slot.get("start", ""),
                                    "end": slot.get("end", ""),
                                    "loc": slot.get("loc", ""),
                                    "code": c["code"],
                                    "name": c.get("name") or "",
                                    "group": c.get("course_group") or "",
                                    "gid": gid,
                                    "lecturers": lecturers,
                                })
                    else:
                        missing_tt_courses.append({
                            "gid": gid,
                            "code": c["code"],
                            "name": c.get("name") or "",
                            "group": c.get("course_group") or "",
                            "lecturers": lecturers,
                        })
                else:
                    missing_gids.append(gid)

        # Upstream fallback for courses missing metadata OR missing cached timetable
        if missing_gids or missing_tt_courses:
            req_session = req_session or get_authorized_session()
            tt_cache_updates = []

            def fetch_missing_meta(gid):
                info = core_api.get_group_info(gid, req_session)
                tt = core_api.get_timetable(gid, req_session, retries=1) if info else []
                return "meta", gid, info, tt

            def fetch_missing_tt(c_obj):
                tt = core_api.get_timetable(c_obj["gid"], req_session, retries=1)
                return "tt", c_obj["gid"], c_obj, tt

            tasks = []
            with ThreadPoolExecutor(max_workers=8) as ex:
                for g in missing_gids:
                    tasks.append(ex.submit(fetch_missing_meta, g))
                for c_obj in missing_tt_courses:
                    tasks.append(ex.submit(fetch_missing_tt, c_obj))

                for f in as_completed(tasks):
                    kind, gid, obj, tt = f.result()
                    if not obj:
                        continue
                    if kind == "meta":
                        courses_out.append({
                            "id": gid,
                            "gid": gid,
                            "code": obj["code"],
                            "name": obj.get("name") or "",
                            "group": obj.get("group") or "",
                            "semester": obj.get("semester") or "",
                            "lecturers": [],
                            "autoscan_active": gid in active_autoscan,
                            "autoscan_mode": active_autoscan.get(gid),
                        })
                    code = obj.get("code", "")
                    name = obj.get("name", "")
                    group = obj.get("group", "")
                    lecturers = obj.get("lecturers", [])
                    per_course_raw = []
                    for s in (tt or []):
                        if isinstance(s, dict) and s.get("KETERANGAN_HARI"):
                            slot_dict = {
                                "day": s.get("KETERANGAN_HARI", "").upper(),
                                "start": s.get("MASA_MULA", ""),
                                "end": s.get("MASA_TAMAT", ""),
                                "loc": s.get("LOKASI", ""),
                                "code": code,
                                "name": name,
                                "group": group,
                                "gid": gid,
                                "lecturers": lecturers,
                            }
                            raw_timetable.append(slot_dict)
                            per_course_raw.append({
                                "day": slot_dict["day"],
                                "start": slot_dict["start"],
                                "end": slot_dict["end"],
                                "loc": slot_dict["loc"],
                                "code": code,
                            })
                    if per_course_raw:
                        consolidated_for_db = [
                            {"day": x["day"], "start": x["start"], "end": x["end"], "loc": x["loc"]}
                            for x in core_api.consolidate_timetable(per_course_raw)
                        ]
                        tt_cache_updates.append((json.dumps(consolidated_for_db), str(gid)))

            if tt_cache_updates:
                try:
                    pg_db.execute_batch("UPDATE courses SET timetable = %s::jsonb WHERE id = %s", tt_cache_updates)
                except Exception:
                    pass

        courses_out.sort(key=lambda x: x.get("code") or "")
        return json_resp({
            "name": user_data["name"],
            "faculty": user_data.get("faculty"),
            "program": user_data.get("program"),
            "courses": courses_out,
            "timetable": core_api.consolidate_timetable(raw_timetable),
            "following": following_ids,
            "auto_register": active_auto_register,
        })
    except Exception as e:
        traceback.print_exc()
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/course_details", methods=["GET"])
def course_details():
    matric, gid = request.args.get("matric"), request.args.get("gid")
    try:
        req_session = get_authorized_session()
        c_row = pg_db.query_one("SELECT code FROM courses WHERE id = %s", (str(gid),))
        course_code = c_row["code"] if c_row and c_row.get("code") else None
        if not course_code:
            info = core_api.get_group_info(gid, req_session)
            if not info:
                return json_resp({"error": "Course info unavailable"}, 404)
            course_code = info["code"]

        with ThreadPoolExecutor(max_workers=2) as ex:
            f_m = ex.submit(core_api.get_sessions, gid, req_session)
            f_h = ex.submit(core_api.get_student_history, matric, course_code, gid, req_session)
            ml = f_m.result() or []
            hl = f_h.result() or []

        ml.sort(key=lambda x: x["eventDate"], reverse=True)
        h_map = {h["jadualKehadiran"]["id"]: h for h in hl if "jadualKehadiran" in h and "id" in h["jadualKehadiran"]}

        c_sess = []
        for s in ml:
            st, lid = "Absent", None
            if s["id"] in h_map:
                ld = h_map[s["id"]]
                sc = ld.get("status")
                st = "Present (Scan)" if sc == "P" else "Present (Manual)" if sc == "M" else "Exempted" if sc == "L" else sc
                lid = ld.get("id")
            try:
                date_str = datetime.fromtimestamp(int(s["eventDate"]) / 1000, tz=MYT_TZ).strftime("%Y-%m-%d")
            except Exception:
                date_str = str(s["eventDate"])

            c_sess.append({
                "id": s["id"],
                "date": date_str,
                "start": s["startTime"],
                "end": s.get("endTime", ""),
                "location": s.get("venue") or s.get("location") or "Unknown Venue",
                "name": s.get("topic") or s.get("description") or "",
                "status": st,
                "log_id": lid,
            })
        return json_resp(c_sess)
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/course_timetable", methods=["GET"])
def course_timetable():
    gid = request.args.get("gid")
    try:
        c_row = pg_db.query_one("SELECT code, name, course_group, timetable, lecturers FROM courses WHERE id = %s", (str(gid),))
        if c_row and c_row.get("timetable"):
            tt = _parse_json_field(c_row["timetable"], [])
            if tt:
                lecturers = _parse_json_field(c_row.get("lecturers"), [])
                enriched = [
                    {**slot, "code": c_row["code"], "name": c_row["name"], "group": c_row["course_group"], "gid": str(gid), "lecturers": lecturers}
                    for slot in tt
                ]
                return json_resp(core_api.consolidate_timetable(enriched))

        req_session = get_authorized_session()
        info = core_api.get_group_info(gid, req_session)
        if not info:
            return json_resp({"error": "Info Fail"}, 404)
        slots = core_api.get_timetable(gid, req_session, retries=1)
        raw_slots = []
        for s in (slots or []):
            if isinstance(s, dict):
                raw_slots.append({
                    "day": s.get("KETERANGAN_HARI"),
                    "start": s.get("MASA_MULA"),
                    "end": s.get("MASA_TAMAT"),
                    "loc": s.get("LOKASI"),
                    "code": info["code"],
                    "name": info["name"],
                    "group": info["group"],
                    "gid": str(gid),
                })
        return json_resp(core_api.consolidate_timetable(raw_slots))
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/class_live_stats", methods=["GET"])
def class_live_stats():
    gids_param = request.args.get("gids", "").strip()
    single_gid = request.args.get("gid", "").strip()
    explicit_sid = request.args.get("sid", "").strip()
    gid_list = [g.strip() for g in gids_param.split(",") if g.strip()] if gids_param else ([single_gid] if single_gid else [])
    if not gid_list:
        return json_resp({"error": "Missing gid or gids"}, 400)
    try:
        req_session = get_authorized_session()
        now_my = get_malaysia_time()
        today_str = now_my.strftime("%Y-%m-%d")

        course_rows = pg_db.query("SELECT id, enrolled_students FROM courses WHERE id = ANY(%s)", (gid_list,))
        enrolled_map = {str(r["id"]): len(r.get("enrolled_students") or []) for r in course_rows}

        def fetch_gid_stats(gid):
            total = enrolled_map.get(gid, 0)
            target_sid = explicit_sid if (explicit_sid and len(gid_list) == 1) else None
            if not target_sid:
                sessions = core_api.get_sessions(gid, req_session) or []
                today_sessions = []
                for s in sessions:
                    try:
                        dt = datetime.fromtimestamp(int(s["eventDate"]) / 1000, tz=MYT_TZ)
                        if dt.strftime("%Y-%m-%d") == today_str:
                            today_sessions.append(s)
                    except Exception:
                        pass
                if today_sessions:
                    today_sessions.sort(key=lambda x: int(x.get("id") or 0), reverse=True)
                    target_sid = str(today_sessions[0]["id"])

            def get_total():
                if total > 0:
                    return total
                return len(core_api.get_students(gid, req_session) or [])

            if not target_sid:
                return gid, {
                    "gid": gid,
                    "session_id": None,
                    "has_session": False,
                    "present": 0,
                    "scanned": 0,
                    "total": get_total(),
                    "qr_active": False,
                    "updated_at": now_my.isoformat(),
                }

            with ThreadPoolExecutor(max_workers=3) as inner_ex:
                f_logs = inner_ex.submit(core_api.get_all_session_logs, target_sid, req_session)
                f_qr = inner_ex.submit(core_api.is_qr_active, target_sid, req_session)
                f_tot = inner_ex.submit(get_total)
                logs = f_logs.result() or []
                qr_active = bool(f_qr.result())
                t_count = f_tot.result()

            present = sum(1 for l in logs if l.get("status") in ("P", "M", "L"))
            scanned = sum(1 for l in logs if l.get("status") == "P")
            return gid, {
                "gid": gid,
                "session_id": target_sid,
                "has_session": True,
                "present": present,
                "scanned": scanned,
                "total": max(t_count, present),
                "qr_active": qr_active,
                "updated_at": now_my.isoformat(),
            }

        stats_map = {}
        with ThreadPoolExecutor(max_workers=min(8, max(1, len(gid_list)))) as ex:
            for f in as_completed([ex.submit(fetch_gid_stats, g) for g in gid_list]):
                g, res = f.result()
                stats_map[g] = res

        if single_gid and not gids_param:
            return json_resp(stats_map.get(single_gid, {}))
        return json_resp(stats_map)
    except Exception as e:
        traceback.print_exc()
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/target_details", methods=["GET"])
def target_details():
    matric, sid, stype = request.args.get("matric"), request.args.get("sid"), request.args.get("type")
    log_action(get_client_ip(), matric, "TARGET_SEARCH", f"{stype}:{sid}")
    try:
        req_session = get_authorized_session()
        if stype == "class":
            log = core_api.get_log(sid, matric, req_session)
            st, lid = "Absent", None
            if log:
                sc = log.get("status")
                st = "Present (Scan)" if sc == "P" else "Present (Manual)" if sc == "M" else "Exempted" if sc == "L" else sc
                lid = log.get("id")
            return json_resp({"type": "class", "id": sid, "name": f"Class {sid}", "status": st, "log_id": lid, "require_checkout": False})
        if stype == "activity":
            det = core_api.get_activity_details(sid, req_session)
            if not det:
                return json_resp({"error": "Invalid ID"}, 404)
            log = core_api.get_activity_log(sid, matric, req_session)
            st, lid, cco = "Absent", None, False
            if log:
                lid = log.get("id")
                ci, co = log.get("checkInTime"), log.get("checkOutTime")
                if det.get("requireCheckout", False):
                    if ci and not co:
                        st, cco = "Checked In (Need Out)", True
                    elif ci and co:
                        st = "Completed"
                    else:
                        st = "Present"
                else:
                    st = "Present"
            return json_resp({
                "type": "activity",
                "id": str(det["id"]),
                "name": det.get("name"),
                "date": det.get("eventDate"),
                "start": det.get("startTime"),
                "end": det.get("endTime"),
                "status": st,
                "log_id": lid,
                "require_checkout": det.get("requireCheckout", False),
                "can_checkout": cco,
            })
        return json_resp({})
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/action", methods=["POST"])
def action():
    d = request.get_json() or {}
    log_action(get_client_ip(), d.get("matric"), d.get("type"), f"ID:{d.get('sid')}")
    msg = "Error"
    try:
        req_session = get_authorized_session()
        atype = d.get("type")
        if atype == "scan":
            msg = core_api.scan_qr(d["sid"], d["matric"], req_session)
        elif atype == "manual":
            msg = core_api.manual_attendance(d["sid"], d["matric"], "M", req_session)
        elif atype == "exempt":
            msg = core_api.manual_attendance(d["sid"], d["matric"], "L", req_session, d.get("remark", ""))
        elif atype == "delete":
            msg = core_api.delete_attendance(d["lid"], req_session)
        elif atype == "act_scan_in":
            msg = core_api.scan_activity_qr(d["sid"], d["matric"], "i")
        elif atype == "act_scan_out":
            msg = core_api.scan_activity_qr(d["sid"], d["matric"], "o")
        elif atype == "act_manual_in":
            msg = core_api.manual_activity(d["sid"], d["matric"], "CI", req_session)
        elif atype == "act_manual_out":
            msg = core_api.manual_activity(d["sid"], d["matric"], "CO", req_session)
        elif atype == "act_delete":
            msg = core_api.delete_activity_log(d["lid"], req_session)
        elif atype == "autoscan":
            pg_db.execute(
                "INSERT INTO autoscan_jobs (matric, gid, createdAt, status, mode, job_type) VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (matric, gid) DO UPDATE SET status = EXCLUDED.status, mode = EXCLUDED.mode, job_type = EXCLUDED.job_type",
                (d.get("matric"), str(d.get("gid")), get_malaysia_time(), "pending", d.get("mode", "crowd"), d.get("job_type", "class")),
            )
            msg = "Autoscan Activated."
        elif atype == "cancel_autoscan":
            pg_db.execute("DELETE FROM autoscan_jobs WHERE matric = %s AND gid = %s", (d.get("matric"), str(d.get("gid"))))
            msg = "Autoscan Deactivated."
        elif atype == "follow_org":
            pg_db.execute(
                "UPDATE students SET following = array_append(COALESCE(following, '{}'), %s) WHERE matric = %s AND NOT (%s = ANY(COALESCE(following, '{}')))",
                (d["sid"], d["matric"], d["sid"]),
            )
            msg = "Followed"
        elif atype == "unfollow_org":
            pg_db.execute("UPDATE students SET following = array_remove(following, %s) WHERE matric = %s", (d["sid"], d["matric"]))
            msg = "Unfollowed"
        elif atype == "start_auto_register":
            pg_db.execute(
                "INSERT INTO auto_register_jobs (matric, gid, createdAt, status) VALUES (%s, %s, %s, %s) ON CONFLICT (matric, gid) DO UPDATE SET status = EXCLUDED.status",
                (d.get("matric"), str(d.get("gid")), get_malaysia_time(), "pending"),
            )
            msg = "Auto Register Activated."
        elif atype == "stop_auto_register":
            pg_db.execute("DELETE FROM auto_register_jobs WHERE matric = %s AND gid = %s", (d.get("matric"), str(d.get("gid"))))
            msg = "Auto Register Deactivated."
        elif atype == "clear_all_notifications":
            pg_db.execute("DELETE FROM notifications WHERE matric = %s", (d.get("matric"),))
            msg = "Notifications Cleared."
    except Exception as e:
        msg = str(e)
    return json_resp({"msg": msg})


@student_bp.route("/settings", methods=["GET", "POST"])
def settings():
    if request.method == "GET":
        matric = request.args.get("matric")
        try:
            doc = pg_db.query_one(
                "SELECT notif_enabled, notif_push_enabled, notif_autojobs, notif_daily, notif_class_awareness, notif_awareness_time FROM students WHERE matric = %s",
                (matric,),
            )
            if not doc:
                return json_resp({"error": "User missing"}, 404)
            return json_resp({"settings": dict(doc), "vapidPublic": VAPID_PUBLIC_KEY})
        except Exception as e:
            return json_resp({"error": str(e)}, 500)

    d = request.get_json() or {}
    try:
        pg_db.execute(
            """
            UPDATE students
            SET notif_enabled = %s, notif_push_enabled = %s, notif_autojobs = %s,
                notif_daily = %s, notif_class_awareness = %s, notif_awareness_time = %s
            WHERE matric = %s
            """,
            (
                d.get("notif_enabled", False),
                d.get("notif_push_enabled", False),
                d.get("notif_autojobs", False),
                d.get("notif_daily", False),
                d.get("notif_class_awareness", False),
                int(d.get("notif_awareness_time", 30)),
                d.get("matric"),
            ),
        )
        return json_resp({"msg": "Settings updated"})
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/subscribe", methods=["POST"])
def subscribe():
    d = request.get_json() or {}
    matric, sub = d.get("matric"), d.get("subscription")
    if not matric or not sub:
        return json_resp({"error": "Missing data"}, 400)
    try:
        keys = sub.get("keys", {})
        pg_db.execute(
            """
            INSERT INTO push_subscriptions (matric, endpoint, p256dh, auth)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (endpoint) DO UPDATE SET matric = EXCLUDED.matric, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth
            """,
            (matric, sub.get("endpoint"), keys.get("p256dh"), keys.get("auth")),
        )
        return json_resp({"msg": "Subscribed"})
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/notifications", methods=["GET", "DELETE"])
def notifications():
    if request.method == "GET":
        matric = request.args.get("matric")
        docs = pg_db.query("SELECT * FROM notifications WHERE matric = %s ORDER BY timestamp DESC", (matric,))
        res = [{"id": str(d.get("id", "")), **dict(d)} for d in docs]
        return json_resp(res)
    nid = request.args.get("id")
    pg_db.execute("DELETE FROM notifications WHERE id = %s", (nid,))
    return json_resp({"status": "deleted"})


@student_bp.route("/profile", methods=["GET"])
def profile():
    matric = request.args.get("matric")
    try:
        req_session = get_authorized_session()
        data = core_api.get_student_biodata(matric, req_session)
        if data:
            return json_resp(data)
        return json_resp({"error": "No Data"}, 404)
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


def _cache_student_from_academics(m, pwd, bio, res_sum):
    """Updates cached student profile/CGPA directly from already-fetched data (zero extra HTTP calls)."""
    if not bio:
        return
    try:
        cgpa = 0.0
        if isinstance(res_sum, list) and res_sum:
            try:
                cgpa = float(res_sum[0].get("cgpa") or 0.0)
            except Exception:
                pass
        prog = bio.get("namaProgram", "Unknown")
        faculty = bio.get("fakulti") or bio.get("namaFakulti") or bio.get("Fakulti") or "Unknown Faculty"
        intake = bio.get("sesiPelan") or bio.get("Sesi Pelan") or "Unknown Intake"
        name = bio.get("namaPelajar") or bio.get("nama") or "Unknown"
        # Update archive row if this matric exists in archive
        pg_db.execute(
            """
            UPDATE student_archive
            SET password = %s,
                cgpa = GREATEST(%s, COALESCE(cgpa, 0)),
                name = COALESCE(NULLIF(%s, 'Unknown'), name),
                last_updated = NOW()
            WHERE matric = %s
            """,
            (pwd, cgpa, name, m),
        )
        # Only update active students row if it already exists (avoid polluting active semester list with alumni)
        pg_db.execute(
            """
            UPDATE students
            SET name = %s, cgpa = %s, program = %s, password = %s,
                faculty = %s, intake_year = %s, timetable_ready = TRUE, last_verified = %s
            WHERE matric = %s
            """,
            (name, cgpa, prog, pwd, faculty, intake, get_malaysia_time(), m),
        )
    except Exception:
        pass


@student_bp.route("/student_details_proxy", methods=["GET"])
def student_details_proxy():
    m = request.args.get("matric")
    pwd = request.args.get("password")
    if not pwd or pwd == "Unknown":
        pwd = resolve_student_password(m)

    if not pwd or pwd == "Unknown":
        try:
            s = get_authorized_session()
            bio = core_api.get_student_biodata(m, s)
            qr_logs, qr_total = core_api.get_account_logs(m, s, 0, 100)
            if not bio and not qr_logs:
                return json_resp({"error": "No valid password and fallback failed"}, 401)
            return json_resp({"needs_password": True, "biodata": bio, "qr_logs": qr_logs, "qr_total": qr_total})
        except Exception as e:
            return json_resp({"error": f"Fallback Error: {str(e)}"}, 500)

    try:
        sem = get_sys_config().get("current_semester") or "2026/2027-1"
        req_s = get_authorized_session()
        spc_s = core_api.make_spc_session(m, pwd)
        results = {}
        with ThreadPoolExecutor(max_workers=9) as ex:
            futures = {
                "biodata": ex.submit(core_api.spc_fetch, f"api/v1/biodata/personal-v2/{m}", m, pwd, "GET", spc_s),
                "result_summary": ex.submit(core_api.spc_fetch, f"api/v1/result/summary/{m}", m, pwd, "GET", spc_s),
                "courses_taken": ex.submit(core_api.spc_fetch, f"api/v1/course/taken/{m}", m, pwd, "GET", spc_s),
                "carry_mark": ex.submit(core_api.spc_fetch, f"api/v1/course/carry-mark/{m}?kodSesiSem={sem}", m, pwd, "GET", spc_s),
                "advisor": ex.submit(core_api.spc_fetch, f"api/v1/academic-advisor/detail?matricNo={m}", m, pwd, "GET", spc_s),
                "sponsor": ex.submit(core_api.spc_fetch, f"api/finance/list-sponsor/{m}", m, pwd, "GET", spc_s),
                "debt": ex.submit(core_api.spc_fetch, f"api/finance/list-debt/{m}", m, pwd, "GET", spc_s),
                "activities": ex.submit(core_api.spc_fetch, f"api/v1/activity/list?matricNo={m}", m, pwd, "GET", spc_s),
                "qr_logs": ex.submit(core_api.get_account_logs, m, req_s, 0, 100),
            }
            for key, f in futures.items():
                try:
                    val = f.result()
                    if key == "qr_logs" and isinstance(val, tuple):
                        results[key] = val[0]
                    else:
                        results[key] = val
                except Exception:
                    results[key] = None

        # If Unimas!{IC} (or supplied pwd) did not authenticate portal, fall back cleanly with public biodata + QR logs
        if not results.get("biodata") and not results.get("result_summary") and not results.get("courses_taken"):
            public_bio = core_api.get_student_biodata(m, req_s)
            return json_resp({
                "needs_password": True,
                "biodata": public_bio,
                "qr_logs": results.get("qr_logs") or [],
            })

        _cache_student_from_academics(m, pwd, results.get("biodata"), results.get("result_summary"))
        return json_resp(results)
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/academics", methods=["GET"])
def academics():
    """Structured academics, carry-mark, advisor, finance, and personal QR event logbook."""
    m = request.args.get("matric", "").strip()
    pwd = request.args.get("password", "").strip()
    mode = request.args.get("mode", "full").strip()  # fast | portal | full
    if not m:
        return json_resp({"error": "Missing matric"}, 400)

    req_s = get_authorized_session()
    sem = get_sys_config().get("current_semester") or "2026/2027-1"

    # Fast mode: qrcloud logs + courseregcloud biodata + FamsPay fees + DB cached CGPA (~1.5s, never blocks on samarahan)
    if mode == "fast":
        with ThreadPoolExecutor(max_workers=3) as ex:
            f_qr = ex.submit(core_api.get_account_logs, m, req_s, 0, 100)
            f_bio = ex.submit(core_api.get_student_biodata, m, req_s)
            f_pay = ex.submit(core_api.get_famspay_fees, m)
            qr_logs, qr_total = f_qr.result()
            public_bio = f_bio.result()
            famspay = f_pay.result()
        db_row = pg_db.query_one("SELECT cgpa, faculty, program, intake_year FROM students WHERE matric = %s", (m,))
        return json_resp({
            "authenticated": False,
            "portal_loading": True,
            "semester": sem,
            "biodata": public_bio,
            "famspay": famspay,
            "cached_cgpa": float(db_row["cgpa"]) if db_row and db_row.get("cgpa") is not None else None,
            "qr_logs": qr_logs,
            "qr_total": qr_total,
        })

    if not pwd or pwd == "Unknown":
        pwd = resolve_student_password(m, req_s)

    if not pwd or pwd == "Unknown":
        qr_logs, qr_total = core_api.get_account_logs(m, req_s, page=0, size=100)
        return json_resp({
            "authenticated": False,
            "semester": sem,
            "qr_logs": qr_logs,
            "qr_total": qr_total,
        })

    spc_s = core_api.make_spc_session(m, pwd)
    with ThreadPoolExecutor(max_workers=8) as ex:
        f_qr = None if mode == "portal" else ex.submit(core_api.get_account_logs, m, req_s, 0, 100)
        f_bio = ex.submit(core_api.spc_fetch, f"api/v1/biodata/personal-v2/{m}", m, pwd, "GET", spc_s)
        f_sum = ex.submit(core_api.spc_fetch, f"api/v1/result/summary/{m}", m, pwd, "GET", spc_s)
        f_taken = ex.submit(core_api.spc_fetch, f"api/v1/course/taken/{m}", m, pwd, "GET", spc_s)
        f_cm = ex.submit(core_api.spc_fetch, f"api/v1/course/carry-mark/{m}?kodSesiSem={sem}", m, pwd, "GET", spc_s)
        f_adv = ex.submit(core_api.spc_fetch, f"api/v1/academic-advisor/detail?matricNo={m}", m, pwd, "GET", spc_s)
        f_debt = ex.submit(core_api.spc_fetch, f"api/finance/list-debt/{m}", m, pwd, "GET", spc_s)
        f_spon = ex.submit(core_api.spc_fetch, f"api/finance/list-sponsor/{m}", m, pwd, "GET", spc_s)

        qr_logs, qr_total = f_qr.result() if f_qr else ([], 0)
        bio = f_bio.result()
        res_sum = f_sum.result()
        taken = f_taken.result()
        carry = f_cm.result()
        advisor = f_adv.result()
        debt = f_debt.result()
        sponsor = f_spon.result()

    if not bio and not res_sum and not taken:
        return json_resp({
            "authenticated": False,
            "needs_password": True,
            "semester": sem,
            "qr_logs": qr_logs,
            "qr_total": qr_total,
        })

    _cache_student_from_academics(m, pwd, bio, res_sum)

    return json_resp({
        "authenticated": True,
        "semester": sem,
        "biodata": bio,
        "result_summary": res_sum or [],
        "courses_taken": taken or [],
        "carry_mark": carry or [],
        "advisor": advisor,
        "debt": debt or [],
        "sponsor": sponsor or [],
        "qr_logs": qr_logs,
        "qr_total": qr_total,
    })


@student_bp.route("/staff_timetable", methods=["GET"])
def staff_timetable():
    staff_no = request.args.get("staff_no", "").strip()
    if not staff_no:
        return json_resp({"error": "Missing staff_no"}, 400)
    try:
        req_s = get_authorized_session()
        with ThreadPoolExecutor(max_workers=4) as ex:
            f_info = ex.submit(core_api.get_staff_info, staff_no, req_s)
            f_ug = ex.submit(core_api.get_staff_timetable, staff_no, req_s, "ug")
            f_pg = ex.submit(core_api.get_staff_timetable, staff_no, req_s, "pg")
            f_hcm = ex.submit(core_api.get_staff_hcm_info, staff_no)
            info = f_info.result()
            hcm_info = f_hcm.result()
            raw_tt = (f_ug.result() or []) + (f_pg.result() or [])

        if not info and hcm_info:
            info = hcm_info
        elif isinstance(info, dict) and hcm_info:
            for k, v in hcm_info.items():
                if v and not info.get(k):
                    info[k] = v

        slots = []
        seen_keys = set()
        for item in raw_tt:
            if not isinstance(item, dict):
                continue
            # Nested course -> kumpKuliah -> groups format returned by get/timetable/staff/ug/no/{id}
            if "kumpKuliah" in item:
                code = (item.get("tbkKodKursus") or "").strip()
                name = (item.get("tbkNamaKursusBi") or "").strip()
                for k in (item.get("kumpKuliah") or []):
                    grp = (k.get("jkKumpKuliah") or "").strip()
                    gid = str(k.get("idKelas") or "")
                    for g in (k.get("groups") or []):
                        day = (g.get("dayDesc") or "").upper()
                        if not day:
                            continue
                        st, en, loc = g.get("timeStart") or "", g.get("timeFinish") or "", g.get("venueCode") or ""
                        skey = (day, st, en, code, grp)
                        if skey in seen_keys:
                            continue
                        seen_keys.add(skey)
                        slots.append({
                            "day": day, "start": st, "end": en, "loc": loc,
                            "code": code, "name": name, "group": grp, "gid": gid,
                        })
            else:
                # Flat slot fallback
                day = (item.get("KETERANGAN_HARI") or item.get("dayDesc") or "").upper()
                if day:
                    st = item.get("MASA_MULA") or item.get("timeStart") or ""
                    en = item.get("MASA_TAMAT") or item.get("timeFinish") or ""
                    loc = item.get("LOKASI") or item.get("venueCode") or ""
                    code = item.get("KOD_KURSUS") or item.get("kodKursus") or ""
                    grp = item.get("KUMP_KULIAH") or item.get("kumpKuliah") or ""
                    skey = (day, st, en, code, grp)
                    if skey not in seen_keys:
                        seen_keys.add(skey)
                        slots.append({
                            "day": day, "start": st, "end": en, "loc": loc,
                            "code": code,
                            "name": item.get("NAMA_KURSUS_BI") or item.get("namaKursusBi") or "",
                            "group": grp,
                        })

        # Fallback: merge courses taught by this staff from local courses cache
        courses_taught = []
        try:
            db_courses = pg_db.query(
                "SELECT id, code, name, course_group, timetable FROM courses WHERE lecturers @> %s::jsonb",
                (json.dumps([{"staff_no": str(staff_no)}]),),
            )
            for c in db_courses:
                courses_taught.append({
                    "gid": str(c.get("id") or ""),
                    "code": c.get("code") or "",
                    "name": c.get("name") or "",
                    "group": c.get("course_group") or "",
                })
                for tt in (_parse_json_field(c.get("timetable"), []) or []):
                    day = (tt.get("day") or "").upper()
                    if not day:
                        continue
                    st, en, loc = tt.get("start") or "", tt.get("end") or "", tt.get("loc") or ""
                    code, grp = c.get("code") or "", c.get("course_group") or ""
                    skey = (day, st, en, code, grp)
                    if skey not in seen_keys:
                        seen_keys.add(skey)
                        slots.append({
                            "day": day, "start": st, "end": en, "loc": loc,
                            "code": code, "name": c.get("name") or "", "group": grp, "gid": str(c.get("id") or ""),
                        })
        except Exception:
            pass

        return json_resp({
            "staff_no": staff_no,
            "info": info,
            "courses": courses_taught,
            "timetable": core_api.consolidate_timetable(slots),
        })
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/health", methods=["GET"])
def health():
    """System status and DB connectivity check."""
    try:
        cfg = get_sys_config()
        c_cnt = pg_db.query_one("SELECT COUNT(*) AS cnt FROM courses")
        return json_resp({
            "ok": True,
            "semester": cfg.get("current_semester"),
            "courses_cached": c_cnt["cnt"] if c_cnt else 0,
            "server_time": get_malaysia_time().isoformat(),
        })
    except Exception as e:
        return json_resp({"ok": False, "error": str(e)}, 500)


@student_bp.route("/staff_directory", methods=["GET"])
def staff_directory():
    """Returns UNIMAS university-wide staff directory from public staffcloud + local course lecturers."""
    q = request.args.get("q", "").strip().lower()
    force = str(request.args.get("refresh", "")).lower() in ("1", "true")
    try:
        now_ts = time.time()
        if force or not _STAFF_CACHE["rows"] or (now_ts - _STAFF_CACHE["ts"] > 3600):
            raw = core_api.get_staff_directory("", "all", "all")
            by_id = {}
            for s in raw:
                if not isinstance(s, dict):
                    continue
                sid = str(s.get("staffNo") or "").strip()
                if not sid:
                    continue
                by_id[sid] = {
                    "id": sid,
                    "n": (s.get("name") or "").strip(),
                    "t": (s.get("salutation") or "").strip(),
                    "role": (s.get("jobDescription") or "").strip(),
                    "dept": (s.get("departmentDescription") or "").strip(),
                    "dept_id": (s.get("deptid") or "").strip(),
                    "loc": (s.get("locationDescription") or "").strip(),
                    "e": (s.get("email") or "").strip(),
                    "ph": (s.get("campPhone") or "").strip(),
                    "qual": (s.get("qualification") or "").strip(),
                    "off": (s.get("officerCd") or "").strip(),
                    "courses": [],
                }

            # Cross-reference courses currently cached in PostgreSQL
            try:
                c_rows = pg_db.query("SELECT code, name, faculty, lecturers FROM courses")
                for c in c_rows:
                    ccode = (c.get("code") or "").strip()
                    for lec in (_parse_json_field(c.get("lecturers"), []) or []):
                        sid = str(lec.get("staff_no") or "").strip()
                        if not sid:
                            continue
                        if sid not in by_id:
                            by_id[sid] = {
                                "id": sid,
                                "n": (lec.get("name") or f"Staff {sid}").strip(),
                                "t": "", "role": "Lecturer", "dept": core_api.get_faculty_label(c.get("faculty")),
                                "dept_id": str(c.get("faculty") or ""), "loc": "", "e": "", "ph": "",
                                "qual": "", "off": "K", "courses": [],
                            }
                        if ccode and ccode not in by_id[sid]["courses"]:
                            by_id[sid]["courses"].append(ccode)
            except Exception:
                pass

            rows = sorted(by_id.values(), key=lambda x: x["n"].lower())
            if rows:
                _STAFF_CACHE["rows"] = rows
                _STAFF_CACHE["ts"] = now_ts

        rows = _STAFF_CACHE["rows"]
        if q:
            rows = [
                r for r in rows
                if q in r["n"].lower() or q in r["id"].lower() or q in r["e"].lower() or q in r["dept"].lower()
            ]
        return json_resp(rows)
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/archive_students", methods=["GET"])
def archive_students():
    """Returns archived / older UNIMAS students stored in PostgreSQL."""
    try:
        pg_db.ensure_schema()
        rows = pg_db.query(
            """
            SELECT matric as m, name as n, faculty as f, program as p,
                   intake_year as i, status as st, cgpa as c, password as pw
            FROM student_archive
            ORDER BY matric DESC
            LIMIT 2500
            """
        )
        return json_resp(list(rows))
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/archive_lookup", methods=["GET"])
def archive_lookup():
    """Live lookup for any UNIMAS matric number (including alumni/older intakes) and saves to student_archive."""
    matric = request.args.get("matric", "").strip()
    if not matric:
        return json_resp({"error": "Missing matric"}, 400)
    try:
        pg_db.ensure_schema()
        req_s = get_authorized_session()
        with ThreadPoolExecutor(max_workers=2) as ex:
            f_bio = ex.submit(core_api.get_student_biodata, matric, req_s)
            f_qr = ex.submit(core_api.get_account_logs, matric, req_s, 0, 25)
            bio = f_bio.result()
            qr_logs, qr_total = f_qr.result()

        if not bio:
            existing = pg_db.query_one(
                "SELECT matric as m, name as n, faculty as f, program as p, intake_year as i, status as st, cgpa as c, password as pw, biodata FROM student_archive WHERE matric = %s",
                (matric,),
            )
            if not existing:
                return json_resp({"error": f"No UNIMAS record found for matric {matric}"}, 404)
            return json_resp({
                "student": {k: v for k, v in existing.items() if k != "biodata"},
                "biodata": _parse_json_field(existing.get("biodata"), None),
                "qr_logs": qr_logs,
                "qr_total": qr_total,
            })

        tup = normalize_archive_tuple(bio)
        save_student_archive([tup])
        stored = pg_db.query_one(
            "SELECT matric as m, name as n, faculty as f, program as p, intake_year as i, status as st, cgpa as c, password as pw FROM student_archive WHERE matric = %s",
            (matric,),
        )
        return json_resp({
            "student": dict(stored) if stored else {
                "m": tup[0], "n": tup[1], "f": tup[2], "p": tup[3], "i": tup[4], "st": tup[5], "c": 0.0, "pw": "Unknown"
            },
            "biodata": bio,
            "qr_logs": qr_logs,
            "qr_total": qr_total,
        })
    except Exception as e:
        traceback.print_exc()
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/vacant_rooms", methods=["GET"])
def vacant_rooms():
    """Finds occupied vs vacant rooms from cached faculty timetables in PostgreSQL."""
    faculty = request.args.get("faculty", "").strip()
    day_param = request.args.get("day", "").strip().upper()
    time_param = request.args.get("time", "").strip()  # HH:MM 24h or empty -> current MYT

    now_my = get_malaysia_time()
    if not day_param:
        day_param = now_my.strftime("%A").upper()

    if time_param:
        try:
            parts = time_param.split(":")
            check_min = int(parts[0]) * 60 + int(parts[1])
        except Exception:
            check_min = now_my.hour * 60 + now_my.minute
    else:
        check_min = now_my.hour * 60 + now_my.minute

    def parse_m(t_str):
        try:
            dt = datetime.strptime(t_str.strip(), "%I:%M %p")
            return dt.hour * 60 + dt.minute
        except Exception:
            return -1

    try:
        cfg = get_sys_config()
        sem = cfg.get("current_semester")
        if faculty:
            rows = pg_db.query(
                "SELECT code, course_group, faculty, timetable FROM courses WHERE faculty = %s AND timetable IS NOT NULL" + (" AND semester = %s" if sem else ""),
                (faculty, sem) if sem else (faculty,),
            )
        else:
            rows = pg_db.query(
                "SELECT code, course_group, faculty, timetable FROM courses WHERE timetable IS NOT NULL" + (" AND semester = %s" if sem else ""),
                (sem,) if sem else (),
            )

        all_rooms = {}  # room_name -> list of today's bookings
        for r in rows:
            tt = _parse_json_field(r.get("timetable"), [])
            for slot in tt:
                if not isinstance(slot, dict):
                    continue
                loc = (slot.get("loc") or "").strip()
                if not loc or "ONLINE" in loc.upper():
                    continue
                all_rooms.setdefault(loc, [])
                if (slot.get("day") or "").upper() == day_param:
                    all_rooms[loc].append({
                        "start": slot.get("start", ""),
                        "end": slot.get("end", ""),
                        "code": r.get("code", ""),
                        "group": r.get("course_group", ""),
                        "s_min": parse_m(slot.get("start", "")),
                        "e_min": parse_m(slot.get("end", "")),
                    })

        vacant = []
        occupied = []
        for loc, bookings in sorted(all_rooms.items()):
            bookings.sort(key=lambda b: b["s_min"])
            current = next((b for b in bookings if b["s_min"] <= check_min < b["e_min"]), None)
            next_booking = next((b for b in bookings if b["s_min"] > check_min), None)
            if current:
                occupied.append({
                    "room": loc,
                    "course": f"{current['code']} {current['group']}".strip(),
                    "until": current["end"],
                })
            else:
                vacant.append({
                    "room": loc,
                    "free_until": next_booking["start"] if next_booking else "End of Day",
                    "next_course": f"{next_booking['code']} {next_booking['group']}".strip() if next_booking else None,
                })

        fac_codes = sorted({r.get("faculty") for r in rows if r.get("faculty")})
        return json_resp({
            "day": day_param,
            "time_minutes": check_min,
            "vacant": vacant,
            "occupied": occupied,
            "faculties": [
                {"code": fc, "label": core_api.get_faculty_label(fc)}
                for fc in fac_codes
            ],
        })
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/activities_discover", methods=["GET", "POST"])
def activities_discover():
    """Detects organizers attached to a student via their QR event history, indexes missing hosts into DB, and optionally auto-follows them."""
    matric = (request.args.get("matric") or (request.get_json(silent=True) or {}).get("matric") or "").strip()
    auto_follow = str(request.args.get("auto_follow", "")).lower() in ("1", "true", "yes")
    if not matric:
        return json_resp({"error": "Missing matric"}, 400)
    try:
        req_s = get_authorized_session()
        logs, _ = core_api.get_account_logs(matric, req_s, page=0, size=100)

        # Group unique hosts from QR logs (non-teaching events prioritized)
        host_meta = {}
        for entry in (logs or []):
            evt = entry.get("event") or {}
            oid = str(evt.get("organizeBy") or "").strip()
            if not oid:
                continue
            ev_type = str(evt.get("eventType") or "").lower()
            is_teaching = ev_type == "teaching"
            edate = str(evt.get("eventDate") or "")
            existing = host_meta.get(oid)
            if not existing or edate > existing["latest_date"]:
                host_meta[oid] = {
                    "id": oid,
                    "latest_event": evt.get("name") or "",
                    "latest_date": edate,
                    "is_teaching": is_teaching,
                }

        # Filter to non-teaching hosts first; fallback to all if none
        candidates = [h for h in host_meta.values() if not h["is_teaching"]] or list(host_meta.values())
        candidates.sort(key=lambda x: x["latest_date"], reverse=True)
        candidates = candidates[:15]

        if not candidates:
            return json_resp({"discovered": [], "auto_followed": [], "newly_indexed": 0})

        cand_ids = [c["id"] for c in candidates]
        existing_orgs = {
            str(r["id"]): dict(r)
            for r in pg_db.query("SELECT id, name FROM organizers WHERE id = ANY(%s)", (cand_ids,))
        }
        s_row = pg_db.query_one("SELECT following FROM students WHERE matric = %s", (matric,))
        current_following = {str(x) for x in (s_row.get("following") or [])} if s_row else set()

        missing_ids = [oid for oid in cand_ids if oid not in existing_orgs]
        newly_indexed = 0

        def index_org(oid):
            events = core_api.get_organizer_events(oid, req_s)
            if not events:
                return None
            valid_events, latest = [], datetime.min
            for e in events:
                try:
                    edate = datetime.strptime(e["eventDate"], "%Y-%m-%d")
                    if edate > latest:
                        latest = edate
                    valid_events.append({
                        "id": e["id"],
                        "name": e["name"],
                        "date": e["eventDate"],
                        "start": e["startTime"],
                        "end": e["endTime"],
                        "location": e["location"],
                        "require_checkout": e.get("requireCheckout", False),
                    })
                except Exception:
                    pass
            if not valid_events:
                return None
            valid_events.sort(key=lambda x: x["date"], reverse=True)
            top10 = valid_events[:10]

            name = f"Organizer {oid}"
            bio = core_api.get_student_biodata(oid, req_s)
            if bio:
                name = bio.get("NAMAPELAJAR") or bio.get("namaPelajar") or bio.get("Name") or name
            else:
                staff = core_api.get_staff_info(oid, req_s)
                if isinstance(staff, dict):
                    name = staff.get("pNama") or staff.get("nama") or staff.get("name") or name

            pg_db.execute(
                """
                INSERT INTO organizers (id, name, last_active, activities)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (id) DO UPDATE SET
                    name = EXCLUDED.name, last_active = EXCLUDED.last_active, activities = EXCLUDED.activities
                """,
                (str(oid), name, latest, json.dumps(top10)),
            )
            return {"id": str(oid), "name": name}

        if missing_ids:
            with ThreadPoolExecutor(max_workers=min(6, len(missing_ids))) as ex:
                for res in ex.map(index_org, missing_ids):
                    if res:
                        existing_orgs[res["id"]] = res
                        newly_indexed += 1

        discovered = []
        for c in candidates:
            oid = c["id"]
            if oid in existing_orgs:
                discovered.append({
                    "id": oid,
                    "name": existing_orgs[oid]["name"],
                    "latest_event": c["latest_event"],
                    "latest_date": c["latest_date"],
                    "following": oid in current_following,
                })

        auto_followed = []
        # Auto-follow if user has 0 followed hosts or explicitly requested auto_follow
        if (auto_follow or len(current_following) == 0) and discovered:
            to_add = [d["id"] for d in discovered[:6] if d["id"] not in current_following]
            for oid in to_add:
                pg_db.execute(
                    "UPDATE students SET following = array_append(COALESCE(following, '{}'), %s) WHERE matric = %s AND NOT (%s = ANY(COALESCE(following, '{}')))",
                    (oid, matric, oid),
                )
                auto_followed.append(oid)
                for d in discovered:
                    if d["id"] == oid:
                        d["following"] = True

        return json_resp({
            "discovered": discovered,
            "auto_followed": auto_followed,
            "newly_indexed": newly_indexed,
        })
    except Exception as e:
        traceback.print_exc()
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/organizer_details", methods=["GET"])
def organizer_details():
    oid, matric = request.args.get("oid"), request.args.get("matric")
    try:
        doc = pg_db.query_one("SELECT * FROM organizers WHERE id = %s", (oid,))
        data = dict(doc) if doc else {"id": oid}
        data["activities"] = _parse_json_field(data.get("activities"), [])

        req_session = get_authorized_session()
        live_events = core_api.get_organizer_events(oid, req_session)

        if not data.get("name") or str(data.get("name", "")).startswith("Organizer "):
            bio = core_api.get_student_biodata(oid, req_session)
            resolved = None
            if bio:
                resolved = bio.get("NAMAPELAJAR") or bio.get("namaPelajar") or bio.get("Name")
            if not resolved:
                staff = core_api.get_staff_info(oid, req_session)
                if isinstance(staff, dict):
                    resolved = staff.get("pNama") or staff.get("nama") or staff.get("name")
            data["name"] = resolved or data.get("name") or f"Organizer {oid}"

        if live_events:
            proc_evts = []
            for e in live_events:
                try:
                    proc_evts.append({
                        "id": e["id"],
                        "name": e["name"],
                        "date": e["eventDate"],
                        "start": e["startTime"],
                        "end": e["endTime"],
                        "location": e["location"],
                        "require_checkout": e.get("requireCheckout", False),
                    })
                except Exception:
                    pass
            proc_evts.sort(key=lambda x: x["date"], reverse=True)
            data["activities"] = proc_evts[:10]

        if matric:
            job_doc = pg_db.query_one("SELECT status, mode FROM autoscan_jobs WHERE matric = %s AND gid = %s", (matric, oid))
            data["autoscan_active"] = bool(job_doc and job_doc["status"] == "pending")
            data["autoscan_mode"] = job_doc["mode"] if job_doc else None
            with ThreadPoolExecutor(max_workers=10) as ex:
                f_map = {ex.submit(core_api.get_activity_log, evt["id"], matric, req_session): evt for evt in data.get("activities", [])}
                for f in as_completed(f_map):
                    evt = f_map[f]
                    log = f.result()
                    st, lid, cco = "Absent", None, False
                    if log:
                        lid = log.get("id")
                        ci, co = log.get("checkInTime"), log.get("checkOutTime")
                        if evt.get("require_checkout", False):
                            if ci and not co:
                                st, cco = "Checked In", True
                            elif ci and co:
                                st = "Completed"
                            else:
                                st = "Present"
                        else:
                            st = "Present"
                    evt["status"] = st
                    evt["log_id"] = lid
                    evt["can_checkout"] = cco
        return json_resp(data)
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@student_bp.route("/events_today", methods=["GET"])
def events_today():
    matric = request.args.get("matric", "").strip() or None
    try:
        now_my = get_malaysia_time()
        today_str = now_my.strftime("%Y-%m-%d")
        week_end_str = (now_my + timedelta(days=7)).strftime("%Y-%m-%d")

        orgs = pg_db.query("SELECT id, name, activities FROM organizers")
        org_name_map = {}
        events_by_id = {}

        def add_event(evt_dict, org_id, org_name, is_followed=False):
            eid = str(evt_dict.get("id", ""))
            if not eid:
                return
            edate = str(evt_dict.get("date") or evt_dict.get("eventDate") or "")[:10]
            if not edate:
                return
            existing = events_by_id.get(eid)
            if existing:
                if is_followed:
                    existing["is_followed"] = True
                return
            events_by_id[eid] = {
                "id": eid,
                "name": evt_dict.get("name") or "Untitled Event",
                "date": edate,
                "start": evt_dict.get("start") or evt_dict.get("startTime") or "",
                "end": evt_dict.get("end") or evt_dict.get("endTime") or "",
                "location": evt_dict.get("location") or "Unknown Location",
                "require_checkout": bool(evt_dict.get("require_checkout", evt_dict.get("requireCheckout", False))),
                "org_id": str(org_id),
                "org_name": org_name or f"Organizer {org_id}",
                "is_followed": is_followed,
            }

        followed_set = set()
        if matric:
            s_doc = pg_db.query_one("SELECT following FROM students WHERE matric = %s", (matric,))
            if s_doc and s_doc.get("following"):
                followed_set = {str(x) for x in s_doc["following"]}

        for org in orgs:
            oid = str(org["id"])
            oname = org.get("name") or f"Organizer {oid}"
            org_name_map[oid] = oname
            for a in _parse_json_field(org.get("activities"), []):
                if isinstance(a, dict):
                    add_event(a, oid, oname, is_followed=(oid in followed_set))

        req_session = get_authorized_session()
        if followed_set:
            with ThreadPoolExecutor(max_workers=min(6, len(followed_set))) as ex:
                f_map = {ex.submit(core_api.get_organizer_events, oid, req_session): oid for oid in list(followed_set)[:12]}
                for f in as_completed(f_map):
                    oid = f_map[f]
                    try:
                        for e in (f.result() or []):
                            if isinstance(e, dict):
                                add_event(e, oid, org_name_map.get(oid, f"Organizer {oid}"), is_followed=True)
                    except Exception:
                        pass

        today_events = [e for e in events_by_id.values() if e["date"] == today_str]
        upcoming_events = [e for e in events_by_id.values() if today_str < e["date"] <= week_end_str]

        def parse_evt_start(evt):
            t_str = (evt.get("start") or "").strip()
            for fmt in ("%I:%M %p", "%H:%M:%S", "%H:%M"):
                try:
                    return datetime.strptime(t_str, fmt).time()
                except Exception:
                    pass
            return datetime.max.time()

        today_events.sort(key=lambda e: (not e["is_followed"], parse_evt_start(e)))
        upcoming_events.sort(key=lambda e: (e["date"], parse_evt_start(e)))
        today_events = today_events[:25]
        upcoming_events = upcoming_events[:10]

        if today_events:
            def enrich(evt):
                ci, co, log = core_api.get_event_logs_summary(evt["id"], matric, req_session)
                evt["checkin_count"] = ci
                evt["checkout_count"] = co
                st, lid, cco = "Absent", None, False
                if log:
                    lid = log.get("id")
                    ci_t, co_t = log.get("checkInTime"), log.get("checkOutTime")
                    if evt.get("require_checkout", False):
                        if ci_t and not co_t:
                            st, cco = "Checked In", True
                        elif ci_t and co_t:
                            st = "Completed"
                        else:
                            st = "Present"
                    else:
                        st = "Present"
                evt["status"] = st
                evt["log_id"] = lid
                evt["can_checkout"] = cco
                return evt

            with ThreadPoolExecutor(max_workers=min(10, len(today_events))) as ex:
                list(ex.map(enrich, today_events))

        return json_resp({"date": today_str, "today": today_events, "upcoming": upcoming_events})
    except Exception as e:
        traceback.print_exc()
        return json_resp({"error": str(e)}, 500)
