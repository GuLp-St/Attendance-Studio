import json
import time
import traceback
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from flask import Blueprint, Response, request

import core_api
import db_pgsql as pg_db
from helpers import (
    ADMIN_SECRET_KEY,
    MYT_TZ,
    CORS_HEADERS,
    get_malaysia_time,
    get_sys_config,
    get_authorized_credentials,
    get_authorized_session,
    create_notification,
    save_sync_log,
    save_job_log,
    execute_course_registration,
    normalize_archive_tuple,
    save_student_archive,
    snapshot_students_to_archive,
    json_resp,
)

admin_bp = Blueprint("admin_bp", __name__)


def _parse_json_field(val, default):
    if val is None:
        return default
    if isinstance(val, str):
        try:
            return json.loads(val)
        except Exception:
            return default
    return val


@admin_bp.route("/admin_sync_class", methods=["GET"])
def admin_sync_class():
    if request.args.get("key") != ADMIN_SECRET_KEY:
        return json_resp({"error": "Unauthorized"}, 401)
    log_buffer = []

    def log(msg):
        log_buffer.append(f"[{get_malaysia_time().strftime('%H:%M:%S')}] {msg}")

    try:
        pg_db.ensure_schema()
        start_time = time.time()
        log("Starting Faculty-Based Class & Timetable Sync...")

        sys_m, sys_pwd = get_authorized_credentials()
        req_session = get_authorized_session()
        cfg = get_sys_config()
        active_sem = core_api.get_active_semester(req_session) or cfg.get("current_semester")
        stored_sem = cfg.get("current_semester")

        if not active_sem:
            raise RuntimeError("Could not determine active semester from atdcloud.")

        if active_sem != stored_sem:
            log(f"New Semester Detected: {active_sem} (was {stored_sem or 'none'}). Archiving current roster & resetting semester...")
            snapshot_students_to_archive()
            # Preserve student notification settings, following lists, and passwords across semesters
            pg_db.execute("UPDATE students SET groups = '{}'")
            pg_db.execute("DELETE FROM courses")
            pg_db.execute("DELETE FROM autoscan_jobs WHERE job_type = 'class'")
            pg_db.execute("DELETE FROM auto_register_jobs")
            pg_db.execute("UPDATE system_config SET current_semester = %s WHERE id = 'config'", (active_sem,))

        single_faculty = request.args.get("faculty", "").strip()
        if single_faculty:
            faculty_codes = [single_faculty]
        else:
            faculty_codes = core_api.get_faculty_codes(sys_m, sys_pwd)

        log(f"Semester: {active_sem} | Fetching {len(faculty_codes)} faculties...")

        discovered = {}  # idKelas -> tuple
        failed_faculties = 0
        with ThreadPoolExecutor(max_workers=min(8, max(1, len(faculty_codes)))) as ex:
            f_map = {ex.submit(core_api.get_faculty_timetable, fc, active_sem, req_session): fc for fc in faculty_codes}
            for f in as_completed(f_map):
                fc = f_map[f]
                courses_list = f.result()
                if courses_list is None:
                    failed_faculties += 1
                    log(f"  [{core_api.get_faculty_label(fc)}]: HTTP error / skipped")
                    continue
                fc_groups = 0
                for c in courses_list:
                    if not isinstance(c, dict):
                        continue
                    code = (c.get("tbkKodKursus") or "").strip()
                    name = (c.get("tbkNamaKursusBi") or "").strip()
                    sem = c.get("tbkSesiSemester") or active_sem
                    for k in (c.get("kumpKuliah") or []):
                        gid = str(k.get("idKelas") or "").strip()
                        if not gid:
                            continue
                        grp_name = (k.get("jkKumpKuliah") or "").strip()
                        lecturers = [
                            {"staff_no": str(l.get("kpStaffNo") or ""), "name": (l.get("pNama") or "").strip()}
                            for l in (k.get("lecturers") or [])
                            if l.get("pNama") or l.get("kpStaffNo")
                        ]
                        raw_slots = []
                        for s in (k.get("groups") or []):
                            day = (s.get("dayDesc") or "").upper()
                            if not day:
                                continue
                            raw_slots.append({
                                "day": day,
                                "start": s.get("timeStart", ""),
                                "end": s.get("timeFinish", ""),
                                "loc": s.get("venueCode", ""),
                                "code": code,
                            })
                        consolidated = [
                            {"day": sl["day"], "start": sl["start"], "end": sl["end"], "loc": sl["loc"]}
                            for sl in core_api.consolidate_timetable(raw_slots)
                        ]
                        discovered[gid] = (
                            gid,
                            code,
                            name,
                            sem,
                            grp_name,
                            fc,
                            json.dumps(lecturers),
                            json.dumps(consolidated),
                        )
                        fc_groups += 1
                log(f"  [{fc}]: {len(courses_list)} courses, {fc_groups} groups")

        if discovered:
            upsert_sql = """
            INSERT INTO courses (id, code, name, semester, course_group, faculty, lecturers, timetable)
            VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb)
            ON CONFLICT (id) DO UPDATE SET
                code = EXCLUDED.code,
                name = EXCLUDED.name,
                semester = EXCLUDED.semester,
                course_group = EXCLUDED.course_group,
                faculty = EXCLUDED.faculty,
                lecturers = EXCLUDED.lecturers,
                timetable = EXCLUDED.timetable
            """
            pg_db.execute_batch(upsert_sql, list(discovered.values()))

            # Prune classes removed upstream when a full all-faculty sync succeeded cleanly
            if not single_faculty and failed_faculties == 0:
                valid_gids = list(discovered.keys())
                stale_rows = pg_db.query(
                    "SELECT id FROM courses WHERE semester = %s AND id != ALL(%s)",
                    (active_sem, valid_gids),
                )
                if stale_rows:
                    stale_ids = [str(r["id"]) for r in stale_rows]
                    pg_db.execute("DELETE FROM courses WHERE id = ANY(%s)", (stale_ids,))
                    for sgid in stale_ids:
                        pg_db.execute("UPDATE students SET groups = array_remove(groups, %s) WHERE %s = ANY(groups)", (sgid, sgid))
                    log(f"Pruned {len(stale_ids)} removed courses from {active_sem}.")

        elapsed = round(time.time() - start_time, 2)
        log(f"Sync complete: {len(discovered)} class groups upserted in {elapsed}s.")
        save_sync_log("CLASS", "SUCCESS", log_buffer, len(discovered))
        return Response("\n".join(log_buffer), mimetype="text/plain", headers=CORS_HEADERS)
    except Exception as e:
        traceback.print_exc()
        save_sync_log("CLASS", "ERROR", log_buffer + [str(e)], 0)
        return Response(f"Error: {str(e)}", status=500, headers=CORS_HEADERS)


@admin_bp.route("/admin_sync_student", methods=["GET"])
def admin_sync_student():
    if request.args.get("key") != ADMIN_SECRET_KEY:
        return json_resp({"error": "Unauthorized"}, 401)
    log_buffer = []

    def log(msg):
        log_buffer.append(f"[{get_malaysia_time().strftime('%H:%M:%S')}] {msg}")

    try:
        log("Starting Student Roster Sync...")
        cfg = get_sys_config()
        req_session = get_authorized_session()
        active_sem = core_api.get_active_semester(req_session) or cfg.get("current_semester")
        log(f"Active semester: {active_sem}")

        target_courses = []
        seen_gids = set()
        for code in cfg.get("priority_courses", []):
            docs = pg_db.query(
                "SELECT id, code, name, semester, course_group AS group, enrolled_students FROM courses WHERE (code = %s OR id = %s) AND semester = %s",
                (code, code, active_sem),
            )
            for d in docs:
                target_courses.append(dict(d))
                seen_gids.add(d["id"])

        for c in pg_db.query(
            "SELECT id, code, name, semester, course_group AS group, enrolled_students, last_student_sync FROM courses WHERE semester = %s ORDER BY last_student_sync ASC NULLS FIRST",
            (active_sem,),
        ):
            if c["id"] not in seen_gids:
                target_courses.append(dict(c))
                seen_gids.add(c["id"])

        pg_db.execute("UPDATE courses SET last_student_sync = 9999999999 WHERE semester != %s", (active_sem,))

        if not target_courses:
            return Response("No current-semester courses to sync. Run Class Sync first.", headers=CORS_HEADERS)

        batch_limit = int(request.args.get("limit") or 50)
        log(f"Syncing up to {batch_limit} stalest courses out of {len(target_courses)}...")
        start_time = time.time()
        processed_count = total_added = total_removed = 0

        with ThreadPoolExecutor(max_workers=10) as ex:
            futures = {}
            for c in target_courses[:batch_limit]:
                if time.time() - start_time > 12:
                    break
                futures[ex.submit(core_api.get_students, c["id"], req_session)] = c

            for f in as_completed(futures):
                if time.time() - start_time > 21:
                    log("Time limit reached (21s). Saving progress for next run.")
                    break
                c = futures[f]
                try:
                    resp = f.result() or []
                    current_list = [(s.get("NOMATRIK"), s.get("NAMAPELAJAR") or "Unknown") for s in resp if s.get("NOMATRIK")]
                    current_matrics = {m for m, _ in current_list}
                    gid = str(c["id"])

                    previous_matrics = set(c.get("enrolled_students") or [])
                    added = list(current_matrics - previous_matrics)
                    removed = list(previous_matrics - current_matrics)

                    if added or removed:
                        log(f"  [{c['code']}]: +{len(added)}, -{len(removed)} | {len(current_matrics)} total")

                    if added:
                        added_set = set(added)
                        upsert_targets = [(m, n) for m, n in current_list if m in added_set]
                        for i in range(0, len(upsert_targets), 100):
                            batch = upsert_targets[i:i + 100]
                            placeholders = ", ".join(["(%s, %s)"] * len(batch))
                            params = [val for pair in batch for val in pair]
                            pg_db.execute(
                                f"""
                                INSERT INTO students (matric, name) VALUES {placeholders}
                                ON CONFLICT (matric) DO UPDATE SET
                                    name = CASE WHEN EXCLUDED.name != 'Unknown' THEN EXCLUDED.name ELSE students.name END
                                """,
                                tuple(params),
                            )
                        pg_db.execute(
                            "UPDATE students SET groups = array_append(COALESCE(groups, '{}'), %s) WHERE matric = ANY(%s) AND NOT (%s = ANY(COALESCE(groups, '{}')))",
                            (gid, added, gid),
                        )

                    if removed:
                        snapshot_students_to_archive(removed)
                        pg_db.execute("UPDATE students SET groups = array_remove(groups, %s) WHERE matric = ANY(%s)", (gid, removed))
                        pg_db.execute(
                            "DELETE FROM students WHERE matric = ANY(%s) AND (groups IS NULL OR array_length(groups, 1) IS NULL OR array_length(groups, 1) = 0)",
                            (removed,),
                        )

                    pg_db.execute(
                        "UPDATE courses SET enrolled_students = %s, last_student_sync = %s WHERE id = %s",
                        (list(current_matrics), int(time.time()), gid),
                    )
                    total_added += len(added)
                    total_removed += len(removed)
                    processed_count += 1
                except Exception as e:
                    log(f"Error syncing {c.get('code', 'Unknown')}: {str(e)}")

        log(f"Summary: {processed_count} courses synced | +{total_added} / -{total_removed} changes in {round(time.time() - start_time, 1)}s.")
        save_sync_log("STUDENT", "SUCCESS", log_buffer, processed_count)
        return Response("\n".join(log_buffer), mimetype="text/plain", headers=CORS_HEADERS)
    except Exception as e:
        traceback.print_exc()
        save_sync_log("STUDENT", "ERROR", log_buffer + [str(e)], 0)
        return Response(f"Error: {str(e)}", status=500, headers=CORS_HEADERS)


@admin_bp.route("/admin_sync_activity", methods=["GET"])
def admin_sync_activity():
    if request.args.get("key") != ADMIN_SECRET_KEY:
        return json_resp({"error": "Unauthorized"}, 401)
    log_buffer = []

    def log(msg):
        log_buffer.append(f"[{get_malaysia_time().strftime('%H:%M:%S')}] {msg}")

    try:
        log("Starting Activity Sync...")
        cfg = get_sys_config()
        req_session = get_authorized_session()
        curr = cfg["act_start_id"]
        highest_valid_id = curr
        organizers = set()
        start_time = time.time()
        i = curr

        log(f"Scanning activity IDs from {curr} (10s cap)...")
        while time.time() - start_time <= 10:
            with ThreadPoolExecutor(max_workers=20) as ex:
                futures = [ex.submit(core_api.get_activity_details, j, req_session) for j in range(i, i + 100)]
                for f in as_completed(futures):
                    res = f.result()
                    if res:
                        res_id = int(res["id"])
                        if res.get("organizeBy"):
                            organizers.add(res["organizeBy"])
                        if res_id > highest_valid_id:
                            highest_valid_id = res_id
            i += 100

        pg_db.execute("UPDATE system_config SET act_last_scanned_id = %s WHERE id = 'config'", (highest_valid_id,))

        cutoff = datetime.now() - timedelta(days=30 * cfg["act_months"])
        processed = 0
        log(f"Processing {len(organizers)} organizers in parallel...")

        def process_organizer(org_id):
            if time.time() - start_time > 21:
                return False
            events = core_api.get_organizer_events(org_id, req_session)
            if not events:
                return False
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
            if latest < cutoff:
                return False
            valid_events.sort(key=lambda x: x["date"], reverse=True)
            top10 = valid_events[:10]

            name = f"Organizer {org_id}"
            try:
                bio = core_api.get_student_biodata(org_id, req_session)
                if bio:
                    name = bio.get("NAMAPELAJAR") or bio.get("namaPelajar") or bio.get("Name") or name
                else:
                    staff = core_api.get_staff_info(org_id, req_session)
                    if isinstance(staff, dict):
                        name = staff.get("pNama") or staff.get("nama") or staff.get("name") or name
            except Exception:
                pass

            pg_db.execute(
                """
                INSERT INTO organizers (id, name, last_active, activities)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (id) DO UPDATE SET
                    name = EXCLUDED.name, last_active = EXCLUDED.last_active, activities = EXCLUDED.activities
                """,
                (str(org_id), name, latest, json.dumps(top10)),
            )
            return True

        with ThreadPoolExecutor(max_workers=8) as ex:
            for ok in ex.map(process_organizer, list(organizers)):
                if ok:
                    processed += 1

        log(f"Sync complete. Pointer -> {highest_valid_id}. Processed {processed} organizers.")
        save_sync_log("ACTIVITY", "SUCCESS", log_buffer, processed)
        return Response("\n".join(log_buffer), mimetype="text/plain", headers=CORS_HEADERS)
    except Exception as e:
        traceback.print_exc()
        save_sync_log("ACTIVITY", "ERROR", log_buffer + [str(e)], 0)
        return Response(f"Error: {str(e)}", status=500, headers=CORS_HEADERS)


@admin_bp.route("/cron", methods=["GET"])
def cron():
    try:
        start_time = time.time()
        req_session = get_authorized_session()
        now_my = get_malaysia_time()
        today_str = now_my.strftime("%Y-%m-%d")
        day_str = now_my.strftime("%A").upper()

        # Cache DB course timetables/names in memory for this run
        course_cache = {}
        for c in pg_db.query("SELECT id, code, course_group, timetable FROM courses"):
            course_cache[str(c["id"])] = {
                "code": c.get("code") or "",
                "group": c.get("course_group") or "",
                "timetable": _parse_json_field(c.get("timetable"), []),
            }

        def parse_today_time(t_str):
            for fmt in ("%Y-%m-%d %I:%M %p", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
                try:
                    return datetime.strptime(f"{today_str} {t_str.strip()}", fmt).replace(tzinfo=MYT_TZ)
                except Exception:
                    pass
            return None

        def get_class_today_slots(gid):
            cached = course_cache.get(str(gid), {}).get("timetable") or []
            if cached:
                return [s for s in cached if (s.get("day") or "").upper() == day_str]
            tt = core_api.get_timetable(gid, req_session, retries=1)
            if not isinstance(tt, list):
                return []
            return [
                {"day": day_str, "start": s.get("MASA_MULA", ""), "end": s.get("MASA_TAMAT", ""), "loc": s.get("LOKASI", "Unknown")}
                for s in tt
                if isinstance(s, dict) and s.get("KETERANGAN_HARI", "").upper() == day_str
            ]

        jobs = pg_db.query("SELECT * FROM autoscan_jobs")
        results = []

        def process_autoscan_job(job):
            d = dict(job)
            job_time = d.get("createdAt") or d.get("created_at") or d.get("createdat") or now_my
            if isinstance(job_time, str):
                job_time = datetime.fromisoformat(job_time.replace("Z", "+00:00"))
            if job_time.tzinfo is None:
                job_time = job_time.replace(tzinfo=timezone.utc)

            raw_mode = str(d.get("mode", "crowd"))
            mode_parts = raw_mode.split("_")
            trigger_mode = mode_parts[0]
            auto_mode = mode_parts[1] if len(mode_parts) > 1 else "permanent"

            if auto_mode != "permanent" and (now_my - job_time).total_seconds() > 86400:
                create_notification(d["matric"], d.get("job_type", "class"), d.get("gid", "Unknown"), "FAILED", "Autoscan Expired (24h)", raw_mode)
                pg_db.execute("DELETE FROM autoscan_jobs WHERE matric = %s AND gid = %s", (d["matric"], d["gid"]))
                return "Cleaned (Expired)"

            matric, target_id, j_type = d["matric"], str(d["gid"]), d.get("job_type", "class")

            if j_type == "class":
                today_slots = get_class_today_slots(target_id)
                if not today_slots:
                    return "No Class (Timetable)"
                today_slots.sort(key=lambda s: parse_today_time(s.get("start", "11:59 PM")) or now_my)
                t_start = parse_today_time(today_slots[0].get("start", "12:00 AM")) or now_my
                t_end = parse_today_time(today_slots[-1].get("end", "11:59 PM")) or now_my

                sessions = core_api.get_sessions(target_id, req_session) or []
                target = next(
                    (s for s in sessions if datetime.fromtimestamp(s["eventDate"] / 1000, tz=MYT_TZ).strftime("%Y-%m-%d") == today_str),
                    None,
                )
                if target:
                    my_log = core_api.get_log(target["id"], matric, req_session)
                    if my_log and my_log.get("status") == "P":
                        if auto_mode == "onetime":
                            pg_db.execute("DELETE FROM autoscan_jobs WHERE matric = %s AND gid = %s", (matric, target_id))
                        return "Already Present (P)"

                if now_my < t_start:
                    return "Pending (Early)"

                c_info = course_cache.get(target_id, {})
                c_label = f"{c_info['code']} {c_info['group']}".strip() if c_info.get("code") else f"Class {target_id}"

                if now_my > t_end:
                    if job_time > t_end:
                        return "Expired Class (Job Added Later)"
                    if str(d.get("last_processed_date") or "") != today_str:
                        create_notification(matric, "class", c_label, "FAILED", "Missed class or class canceled by lecturer.", raw_mode)
                        pg_db.execute("UPDATE autoscan_jobs SET last_processed_date = CURRENT_DATE WHERE matric = %s AND gid = %s", (matric, target_id))
                        if auto_mode == "onetime":
                            pg_db.execute("DELETE FROM autoscan_jobs WHERE matric = %s AND gid = %s", (matric, target_id))
                    return "Class Ended (Failed)"

                if not target:
                    return "Waiting for lecturer to generate QR"

                should_scan = (
                    (trigger_mode == "crowd" and core_api.get_attendance_count(target["id"], req_session) >= 5)
                    or (trigger_mode == "time" and (t_end.timestamp() - 1200) <= now_my.timestamp())
                )
                if should_scan:
                    res = core_api.scan_qr(target["id"], matric, req_session)
                    is_ok = "Success" in res or "taken" in res.lower() or ("Server:" in res and "Server Error" not in res)
                    if is_ok:
                        create_notification(matric, "class", c_label, "SUCCESS", res, raw_mode)
                        pg_db.execute("UPDATE autoscan_jobs SET last_processed_date = CURRENT_DATE WHERE matric = %s AND gid = %s", (matric, target_id))
                        if auto_mode == "onetime":
                            pg_db.execute("DELETE FROM autoscan_jobs WHERE matric = %s AND gid = %s", (matric, target_id))
                        return "Attempted (SUCCESS)"
                    return "Attempted (FAILED - retrying)"
                return f"Pending ({raw_mode})"

            if j_type == "activity":
                events = core_api.get_organizer_events(target_id, req_session)
                target = next((e for e in events if e.get("eventDate") == today_str), None)
                if not target:
                    return "No Event"

                ci, co, log = core_api.get_event_logs_summary(target["id"], matric, req_session)
                is_ci, is_co = bool(log and log.get("checkInTime")), bool(log and log.get("checkOutTime"))
                req_co = target.get("requireCheckout", False)

                if (req_co and is_ci and is_co) or (not req_co and is_ci):
                    if auto_mode == "onetime":
                        pg_db.execute("DELETE FROM autoscan_jobs WHERE matric = %s AND gid = %s", (matric, target_id))
                    return "Already Completed"

                dt_end = parse_today_time(target.get("endTime", "")) or (now_my + timedelta(hours=1))
                if now_my > dt_end:
                    if job_time > dt_end:
                        return "Event Ended (Job Added Later)"
                    if str(d.get("last_processed_date") or "") != today_str:
                        fail_type = "Check-Out" if (is_ci and req_co) else "Check-In"
                        create_notification(matric, "activity", target.get("name"), "FAILED", f"Missed {fail_type} scan.", raw_mode)
                        pg_db.execute("UPDATE autoscan_jobs SET last_processed_date = CURRENT_DATE WHERE matric = %s AND gid = %s", (matric, target_id))
                        if auto_mode == "onetime":
                            pg_db.execute("DELETE FROM autoscan_jobs WHERE matric = %s AND gid = %s", (matric, target_id))
                    return "Event Ended (Failed)"

                scan_ci = scan_co = False
                if trigger_mode == "crowd":
                    if not is_ci and ci >= 5:
                        scan_ci = True
                    if is_ci and not is_co and req_co and co >= 5:
                        scan_co = True
                elif trigger_mode == "time" and (dt_end.timestamp() - 1200) <= now_my.timestamp():
                    if not is_ci:
                        scan_ci = True
                    if is_ci and not is_co and req_co:
                        scan_co = True

                if scan_ci:
                    r = core_api.scan_activity_qr(target["id"], matric, "i")
                    if "Success" in r or ("Server:" in r and "Server Error" not in r):
                        create_notification(matric, "activity", target.get("name"), "SUCCESS", f"Check-In: {r}", raw_mode)
                        pg_db.execute("UPDATE autoscan_jobs SET last_processed_date = CURRENT_DATE WHERE matric = %s AND gid = %s", (matric, target_id))
                        if not req_co and auto_mode == "onetime":
                            pg_db.execute("DELETE FROM autoscan_jobs WHERE matric = %s AND gid = %s", (matric, target_id))
                        return "CI Attempted (SUCCESS)"
                    return "CI Attempted (FAILED - retrying)"

                if scan_co:
                    r = core_api.scan_activity_qr(target["id"], matric, "o")
                    if "Success" in r or ("Server:" in r and "Server Error" not in r):
                        create_notification(matric, "activity", target.get("name"), "SUCCESS", f"Check-Out: {r}", raw_mode)
                        pg_db.execute("UPDATE autoscan_jobs SET last_processed_date = CURRENT_DATE WHERE matric = %s AND gid = %s", (matric, target_id))
                        if auto_mode == "onetime":
                            pg_db.execute("DELETE FROM autoscan_jobs WHERE matric = %s AND gid = %s", (matric, target_id))
                        return "CO Attempted (SUCCESS)"
                    return "CO Attempted (FAILED - retrying)"
                return f"Pending ({raw_mode})"
            return "Invalid Type"

        with ThreadPoolExecutor(max_workers=5) as ex:
            f_map = {ex.submit(process_autoscan_job, j): j for j in jobs if time.time() - start_time < 45}
            for f in as_completed(f_map):
                try:
                    results.append(f.result())
                except Exception as e:
                    results.append(f"Error: {str(e)}")

        ar_jobs = pg_db.query("SELECT * FROM auto_register_jobs")
        sem = get_sys_config().get("current_semester") or "2026/2027-1"

        def process_ar_job(job):
            d = dict(job)
            matric, gid = d["matric"], str(d["gid"])
            job_time = d.get("createdAt") or d.get("created_at") or d.get("createdat") or now_my
            if isinstance(job_time, str):
                job_time = datetime.fromisoformat(job_time.replace("Z", "+00:00"))
            if job_time.tzinfo is None:
                job_time = job_time.replace(tzinfo=timezone.utc)

            if (now_my - job_time).total_seconds() > 86400 * 7:
                create_notification(matric, "class", f"GID:{gid}", "FAILED", "Auto Register Expired (7d)", "auto")
                pg_db.execute("DELETE FROM auto_register_jobs WHERE matric = %s AND gid = %s", (matric, gid))
                return "AR Expired"

            c_info = course_cache.get(gid, {})
            code, group = c_info.get("code", "Unknown"), c_info.get("group", "G01")
            stud_doc = pg_db.query_one("SELECT password FROM students WHERE matric = %s", (matric,))
            pwd = stud_doc.get("password") if stud_doc else ""
            if not pwd or pwd == "Unknown":
                return "AR Pending (No Password)"

            _, resp_c, is_success = execute_course_registration(matric, pwd, code, gid, sem, group)
            create_notification(matric, "class", f"{code} {group}", "SUCCESS" if is_success else "FAILED", f"Auto Register: {str(resp_c)[:80]}", "auto")
            if is_success:
                pg_db.execute(
                    "UPDATE students SET groups = array_append(COALESCE(groups, '{}'), %s) WHERE matric = %s AND NOT (%s = ANY(COALESCE(groups, '{}')))",
                    (gid, matric, gid),
                )
                pg_db.execute("DELETE FROM auto_register_jobs WHERE matric = %s AND gid = %s", (matric, gid))
                return f"AR SUCCESS: {code} {group}"
            return f"AR FAILED: {code} {group}"

        with ThreadPoolExecutor(max_workers=5) as ex:
            ar_map = {ex.submit(process_ar_job, j): j for j in ar_jobs if time.time() - start_time < 45}
            for f in as_completed(ar_map):
                try:
                    results.append(f.result())
                except Exception as e:
                    results.append(f"AR Error: {str(e)}")

        full_log = f"Jobs: {len(jobs)} | AR Jobs: {len(ar_jobs)} | Processed: {len(results)}\n" + "\n".join(results)
        save_job_log("autojobs", "SUCCESS", len(results), full_log)

        # Daily schedule & class awareness notifications (uses cached DB timetables!)
        try:
            notif_users = pg_db.query(
                "SELECT matric, notif_daily, notif_class_awareness, notif_awareness_time, last_daily_notif, groups FROM students WHERE notif_daily = TRUE OR notif_class_awareness = TRUE"
            )
            for u in notif_users:
                matric = u["matric"]
                ldn = u.get("last_daily_notif")
                need_daily = False
                if u.get("notif_daily", False):
                    if not ldn:
                        need_daily = True
                    else:
                        try:
                            if ldn.tzinfo is None:
                                ldn = ldn.replace(tzinfo=timezone.utc)
                            if ldn.astimezone(MYT_TZ).date() < now_my.date():
                                need_daily = True
                        except Exception:
                            need_daily = True
                need_aware = u.get("notif_class_awareness", False)
                groups = u.get("groups") or []
                if (not need_daily and not need_aware) or not groups:
                    continue

                today_classes = []
                for idx, gid in enumerate(groups):
                    slots = get_class_today_slots(gid)
                    if slots:
                        slots.sort(key=lambda s: parse_today_time(s.get("start", "11:59 PM")) or now_my)
                        first = slots[0]
                        today_classes.append((str(gid), {
                            "id": f"tt_{idx}",
                            "startTime": first.get("start", ""),
                            "location": first.get("loc", "Unknown"),
                        }))

                today_classes.sort(key=lambda x: parse_today_time(x[1]["startTime"]) or now_my)

                if need_daily:
                    if today_classes:
                        msg_lines = []
                        for gid, sess in today_classes:
                            ci = course_cache.get(gid, {})
                            c_title = f"{ci.get('code','Class')} {ci.get('group','')}".strip() if ci else f"Class {gid}"
                            as_job = pg_db.query_one("SELECT mode FROM autoscan_jobs WHERE matric = %s AND gid = %s", (matric, gid))
                            as_str = f"- autoscan: {as_job['mode'].split('_')[0].lower()}" if as_job else "- no autoscan"
                            msg_lines.append(f"{c_title} at {sess['startTime']} {sess['location']} {as_str}")
                        body = f"You have {len(today_classes)} class(es) today:\n" + "\n".join(msg_lines)
                        create_notification(matric, "daily", "Good morning!", "INFO", body, "daily")
                    pg_db.execute("UPDATE students SET last_daily_notif = %s WHERE matric = %s", (now_my, matric))

                if need_aware:
                    lead_time = u.get("notif_awareness_time", 30)
                    for gid, sess in today_classes:
                        dt_start = parse_today_time(sess["startTime"])
                        if not dt_start:
                            continue
                        diff_mins = (dt_start.timestamp() - now_my.timestamp()) / 60.0
                        slot_id = f"{gid}_{sess['id']}_{today_str}"
                        if 0 < diff_mins <= lead_time:
                            claimed = pg_db.query_one(
                                "UPDATE students SET awareness_sent_slots = array_append(COALESCE(awareness_sent_slots, '{}'), %s) WHERE matric = %s AND NOT (%s = ANY(COALESCE(awareness_sent_slots, '{}'))) RETURNING matric",
                                (slot_id, matric, slot_id),
                            )
                            if not claimed:
                                continue
                            ci = course_cache.get(gid, {})
                            c_title = f"{ci.get('code','Class')} {ci.get('group','')}".strip() if ci else f"Class {gid}"
                            as_job = pg_db.query_one("SELECT mode FROM autoscan_jobs WHERE matric = %s AND gid = %s", (matric, gid))
                            as_str = f"- autoscan: {as_job['mode'].split('_')[0].lower()}" if as_job else "- no autoscan"
                            create_notification(matric, "awareness", f"Class starts in {int(diff_mins)} mins", "INFO", f"{c_title} at {sess['location']} {as_str}", "awareness")
        except Exception as e:
            print("Daily Notif Err:", e)

        return Response(full_log, headers=CORS_HEADERS)
    except Exception as e:
        return json_resp({"error": str(e)}, 500)


@admin_bp.route("/admin_test_system_account", methods=["GET"])
def admin_test_system_account():
    if request.args.get("key") != ADMIN_SECRET_KEY:
        return json_resp({"error": "Unauthorized"}, 401)
    m, pwd = request.args.get("matric"), request.args.get("password")
    if not m or not pwd:
        return json_resp({"valid": False, "error": "Missing credentials"})
    if not core_api.validate_login(m, pwd):
        return json_resp({"valid": False, "error": "Invalid login credentials"})
    return json_resp({"valid": True})


@admin_bp.route("/admin_dashboard", methods=["POST"])
def admin_dashboard():
    try:
        data = request.get_json() or {}
        if data.get("key") != ADMIN_SECRET_KEY:
            return json_resp({"error": "Unauthorized"}, 401)
        req_type = data.get("type")
        cfg = get_sys_config()

        if req_type == "get_data":
            cat_map = {
                "class": "log_type = 'SYNC' AND category = 'CLASS'",
                "student": "log_type = 'SYNC' AND category = 'STUDENT'",
                "activity": "log_type = 'SYNC' AND category = 'ACTIVITY'",
                "autojobs": "log_type = 'JOB'",
            }
            system_logs = {
                cat: [dict(r) for r in pg_db.query(f"SELECT * FROM logs WHERE {where} ORDER BY timestamp DESC LIMIT 10")]
                for cat, where in cat_map.items()
            }

            logs = []
            for l in pg_db.query("SELECT * FROM logs WHERE log_type = 'USER_ACTION' OR log_type IS NULL ORDER BY timestamp DESC LIMIT 100"):
                ld = dict(l)
                ld["id"] = str(ld.get("timestamp", ""))
                logs.append(ld)

            jobs = []
            for j in pg_db.query("SELECT * FROM autoscan_jobs"):
                jd = dict(j)
                jd["id"] = f"{jd['matric']}_{jd['gid']}"
                jd["type"] = "autoscan"
                jobs.append(jd)
            for j in pg_db.query("SELECT *, 'register' as job_source FROM auto_register_jobs"):
                jd = dict(j)
                jd["id"] = f"ar_{jd['matric']}_{jd['gid']}"
                jd["type"] = "register"
                course = pg_db.query_one("SELECT code, course_group FROM courses WHERE id = %s", (str(jd["gid"]),))
                if course:
                    jd["code"] = course.get("code", "")
                    jd["group_id"] = course.get("course_group", "")
                jobs.append(jd)

            banned = [d["ip"] for d in pg_db.query("SELECT ip FROM banned_ips")]
            ip_meta = {d["ip"]: d["name"] for d in pg_db.query("SELECT ip, name FROM ip_metadata")}

            auto_accounts = [
                {"matric": s["matric"], "password": s["password"]}
                for s in pg_db.query("SELECT matric, password FROM students WHERE timetable_ready = true AND password IS NOT NULL AND password != 'Unknown'")
            ]
            auto_accounts.sort(key=lambda x: int(x["matric"]) if str(x["matric"]).isdigit() else 0, reverse=True)

            sem = cfg.get("current_semester")
            c_stats = pg_db.query_one(
                "SELECT COUNT(*) as cnt, COUNT(DISTINCT faculty) as faculties FROM courses" + (" WHERE semester = %s" if sem else ""),
                (sem,) if sem else (),
            )
            arch_stats = pg_db.query_one("SELECT COUNT(*) as cnt FROM student_archive")

            return json_resp({
                "config": cfg,
                "logs": logs,
                "system_logs": system_logs,
                "jobs": jobs,
                "banned_ips": banned,
                "ip_meta": ip_meta,
                "auto_accounts": auto_accounts,
                "archive_count": arch_stats["cnt"] if arch_stats else 0,
                "course_stats": {
                    "count": c_stats["cnt"] if c_stats else 0,
                    "faculties": c_stats["faculties"] if c_stats else 0,
                    "faculty_codes": core_api.DEFAULT_FACULTY_CODES,
                    "faculty_options": [
                        {"code": fc, "label": core_api.get_faculty_label(fc)}
                        for fc in core_api.DEFAULT_FACULTY_CODES
                    ],
                },
            })

        if req_type == "save_settings":
            fields, values = [], []
            if data.get("act_start_id") is not None:
                fields.append("act_last_scanned_id = %s")
                values.append(int(data["act_start_id"]))
            if data.get("act_months"):
                fields.append("act_time_threshold = %s")
                values.append(int(data["act_months"]))
            if "priority_courses" in data:
                fields.append("priority_courses = %s")
                values.append(data["priority_courses"])
            if "system_matric" in data:
                fields.append("system_matric = %s")
                values.append(data["system_matric"])
            if "system_pwd" in data:
                fields.append("system_pwd = %s")
                values.append(data["system_pwd"])
            if fields:
                pg_db.execute(f"UPDATE system_config SET {', '.join(fields)} WHERE id = 'config'", tuple(values))
            return json_resp({"status": "Settings Saved"})

        if req_type == "delete_all_jobs":
            pg_db.execute("TRUNCATE autoscan_jobs")
            pg_db.execute("TRUNCATE auto_register_jobs")
            return json_resp({"status": "Deleted all jobs"})

        if req_type == "delete_single_job":
            jid = str(data.get("job_id") or "")
            if jid.startswith("ar_"):
                parts = jid[3:].split("_")
                if len(parts) == 2:
                    pg_db.execute("DELETE FROM auto_register_jobs WHERE matric = %s AND gid = %s", (parts[0], parts[1]))
            else:
                parts = jid.split("_")
                if len(parts) == 2:
                    pg_db.execute("DELETE FROM autoscan_jobs WHERE matric = %s AND gid = %s", (parts[0], parts[1]))
            return json_resp({"status": "Deleted"})

        if req_type == "ban_ip":
            ip, act = data.get("ip"), data.get("action")
            if act == "ban":
                pg_db.execute("INSERT INTO banned_ips (ip) VALUES (%s) ON CONFLICT DO NOTHING", (ip,))
            else:
                pg_db.execute("DELETE FROM banned_ips WHERE ip = %s", (ip,))
            return json_resp({"status": "ok"})

        if req_type == "set_ip_name":
            pg_db.execute(
                "INSERT INTO ip_metadata (ip, name) VALUES (%s, %s) ON CONFLICT (ip) DO UPDATE SET name = EXCLUDED.name",
                (data.get("ip"), data.get("name")),
            )
            return json_resp({"status": "Saved"})

        if req_type == "delete_device_logs":
            target_id = data.get("target_id")
            pg_db.execute("DELETE FROM banned_ips WHERE ip = %s", (target_id,))
            pg_db.execute("DELETE FROM logs WHERE ip = %s OR device_id = %s", (target_id, target_id))
            return json_resp({"status": "Device logs cleared & unbanned"})

        return json_resp({"error": "Unknown admin action"}, 400)
    except Exception as e:
        traceback.print_exc()
        return json_resp({"error": str(e)}, 500)


@admin_bp.route("/admin_archive_scan", methods=["GET"])
def admin_archive_scan():
    """Indexes a batch of historical matric numbers into student_archive."""
    if request.args.get("key") != ADMIN_SECRET_KEY:
        return json_resp({"error": "Unauthorized"}, 401)
    try:
        pg_db.ensure_schema()
        start_id = int(request.args.get("start") or 80000)
        count = max(1, min(60, int(request.args.get("count") or 40)))
        req_session = get_authorized_session()
        matrics = [str(m) for m in range(start_id, start_id + count)]

        rows = []
        with ThreadPoolExecutor(max_workers=15) as ex:
            for bio in ex.map(lambda m: core_api.get_student_biodata(m, req_session), matrics):
                tup = normalize_archive_tuple(bio)
                if tup:
                    rows.append(tup)

        saved = save_student_archive(rows)
        next_id = start_id + count
        return json_resp({
            "scanned": count,
            "found": saved,
            "start": start_id,
            "next_start": next_id,
            "sample": [r[0] for r in rows[:5]],
        })
    except Exception as e:
        traceback.print_exc()
        return json_resp({"error": str(e)}, 500)
