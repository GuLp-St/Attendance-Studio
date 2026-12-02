import base64
import hashlib
import random
import re
import string
import time
from datetime import datetime, time as dt_time
import requests
from requests.adapters import HTTPAdapter

STATIC_APP_PASS = "Unimas@2016_04W7130933"

# Verified UNIMAS academic faculty & teaching centre codes (from studentportalcloud lookup/all/faculty)
FACULTY_INFO = {
    "WC01": {"short": "FSKTM", "name": "Faculty of Computer Science & IT"},
    "WK00": {"short": "FK", "name": "Faculty of Engineering"},
    "WE03": {"short": "FEP", "name": "Faculty of Economics & Business"},
    "WA00": {"short": "FSSK", "name": "Faculty of Social Sciences & Humanities"},
    "WA11": {"short": "FSGK", "name": "Faculty of Applied & Creative Arts"},
    "WAB":  {"short": "FAB", "name": "Faculty of Built Environment"},
    "WB00": {"short": "FPBK", "name": "Faculty of Education, Language & Communication"},
    "WM00": {"short": "FPSK", "name": "Faculty of Medicine & Health Sciences"},
    "WP02": {"short": "FSKPM", "name": "Faculty of Cognitive Sciences & Human Development"},
    "WUU":  {"short": "FUU", "name": "Faculty of Law"},
    "WY05": {"short": "FSTS", "name": "Faculty of Resource Science & Technology"},
    "BPPS": {"short": "PPPs", "name": "Centre for Undergraduate Studies"},
    "PPPU": {"short": "PPPU", "name": "Centre of Pre-University"},
    "PPS":  {"short": "CGS", "name": "Centre for Graduate Studies"},
}

DEFAULT_FACULTY_CODES = list(FACULTY_INFO.keys())


def get_faculty_label(code):
    info = FACULTY_INFO.get(str(code or "").strip())
    if not info:
        return str(code or "Unknown")
    return f"{info['short']} — {info['name']}"


# ==========================================
#  AUTHENTICATION & SESSION HELPERS
# ==========================================

def configure_session(s, username, password):
    """Injects Basic Auth into a requests Session with connection pooling."""
    creds = f"{username}:{password}"
    encoded = base64.b64encode(creds.encode("utf-8")).decode("utf-8")

    adapter = HTTPAdapter(pool_connections=32, pool_maxsize=32)
    s.mount("https://", adapter)
    s.mount("http://", adapter)

    s.headers.update({
        "Authorization": f"Basic {encoded}",
        "User-Agent": "Mozilla/5.0",
        "Origin": "https://qr.unimas.my",
        "Referer": "https://qr.unimas.my/attendance/class/index.html",
    })
    return s


def validate_login(username, password):
    """Checks if credentials work against atdcloud."""
    try:
        s = requests.Session()
        configure_session(s, username, password)
        r = s.get("https://qr.unimas.my/atdcloud/api/semester/UG?flag=semaktif", timeout=5)
        return r.status_code == 200
    except Exception:
        return False


def consolidate_timetable(slots):
    """Merges adjacent contiguous timetable slots for the same day/code/location."""
    if not slots:
        return []
    by_day = {}
    for s in slots:
        day = (s.get("day") or "").upper()
        if not day:
            continue
        by_day.setdefault(day, []).append(dict(s, day=day))

    def parse_t(t_str):
        try:
            return datetime.strptime(t_str.strip(), "%I:%M %p")
        except Exception:
            return datetime.min

    final_slots = []
    for day, day_slots in by_day.items():
        for s in day_slots:
            s["dt_start"] = parse_t(s.get("start", ""))
            s["dt_end"] = parse_t(s.get("end", ""))
        day_slots.sort(key=lambda x: x["dt_start"])
        merged = []
        curr = day_slots[0]
        for nxt in day_slots[1:]:
            if curr.get("code") == nxt.get("code") and curr.get("loc") == nxt.get("loc"):
                if nxt["dt_start"] <= curr["dt_end"]:
                    if nxt["dt_end"] > curr["dt_end"]:
                        curr["dt_end"] = nxt["dt_end"]
                        curr["end"] = nxt["end"]
                    continue
            merged.append(curr)
            curr = nxt
        merged.append(curr)
        for s in merged:
            s.pop("dt_start", None)
            s.pop("dt_end", None)
        final_slots.extend(merged)
    return final_slots


# ==========================================
#  ATDCLOUD READS (SEMESTER / FACULTY / CLASS / STAFF)
# ==========================================

def get_active_semester(s, level="UG"):
    """Fetches the current active semester code (e.g., 2026/2027-1)."""
    try:
        r = s.get(f"https://qr.unimas.my/atdcloud/api/semester/{level}?flag=semaktif", timeout=6)
        if r.status_code == 200:
            data = r.json()
            if data and isinstance(data, list):
                return data[0].get("ssemKodSesisem")
    except Exception:
        pass
    return None


def get_faculty_timetable(faculty_code, semester, s):
    """Fetches all courses, groups, lecturers, and timetables for a faculty in 1 call."""
    try:
        url = f"https://qr.unimas.my/atdcloud/api/class/adm/get/timetable/faculty/{faculty_code}"
        r = s.get(url, params={"sesisem": semester}, timeout=20)
        if r.status_code == 200:
            js = r.json()
            return js if isinstance(js, list) else []
    except Exception:
        pass
    return None


def get_group_info(group_id, s, retries=2):
    url = f"https://qr.unimas.my/atdcloud/api/class/v1/get/info/ug/{group_id}"
    for attempt in range(retries):
        try:
            r = s.get(url, timeout=5)
            if r.status_code == 200:
                js = r.json()
                if js:
                    d = js[0]
                    return {
                        "id": str(group_id),
                        "code": d.get("KOD_KURSUS"),
                        "name": d.get("NAMA_KURSUS_BI"),
                        "group": d.get("KUMP_KULIAH"),
                        "semester": d.get("SESI_SEMESTER"),
                    }
                return None
        except Exception:
            pass
        if attempt < retries - 1:
            time.sleep(0.15 * (attempt + 1))
    return None


def get_students(group_id, s):
    try:
        r = s.get(f"https://qr.unimas.my/atdcloud/api/class/v1/get/student/ug?classId={group_id}", timeout=10)
        if r.status_code == 200:
            return r.json()
    except Exception:
        pass
    return []


def get_timetable(group_id, s, retries=2):
    for attempt in range(retries):
        try:
            r = s.get(f"https://qr.unimas.my/atdcloud/api/class/v1/get/timetable/ug/class_id/{group_id}", timeout=8)
            if r.status_code == 200:
                js = r.json()
                if isinstance(js, list):
                    return js
        except Exception:
            pass
        if attempt < retries - 1:
            time.sleep(0.3)
    return None


def get_staff_info(staff_no, s):
    try:
        r = s.get(f"https://qr.unimas.my/atdcloud/api/info/staff/no/{staff_no}", timeout=6)
        if r.status_code == 200:
            js = r.json()
            if isinstance(js, list):
                return js[0] if js else None
            if isinstance(js, dict):
                return js
    except Exception:
        pass
    return None


def get_staff_timetable(staff_no, s, level="ug"):
    try:
        r = s.get(f"https://qr.unimas.my/atdcloud/api/class/get/timetable/staff/{level}/no/{staff_no}", timeout=8)
        if r.status_code == 200:
            js = r.json()
            return js if isinstance(js, list) else []
    except Exception:
        pass
    return []


def get_sessions(group_id, s):
    try:
        r = s.get(f"https://qr.unimas.my/atdcloud/api/class_attendance/class_id/ug/{group_id}", timeout=8)
        if r.status_code == 200:
            return r.json()
    except Exception:
        pass
    return []


def get_student_history(matric, course_code, group_id, s):
    try:
        url = f"https://qr.unimas.my/atdcloud/api/class_attendance/logs/username/{matric}/course_code/{course_code}?classId={group_id}"
        r = s.get(url, timeout=8)
        if r.status_code == 200:
            return r.json()
    except Exception:
        pass
    return []


def get_all_session_logs(session_id, s):
    """Fetches attendance status for EVERY student in a specific session."""
    try:
        ts = int(time.time() * 1000)
        url = f"https://qr.unimas.my/atdcloud/api/class_attendance/{session_id}/logs?studCategory=ug&page=0&size=999&_t={ts}"
        r = s.get(url, timeout=10)
        if r.status_code == 200:
            return r.json()
    except Exception:
        pass
    return []


def get_log(session_id, matric, s):
    logs = get_all_session_logs(session_id, s)
    if isinstance(logs, list):
        return next((l for l in logs if l.get("matricNo") == str(matric)), None)
    return None


def get_attendance_count(session_id, s):
    logs = get_all_session_logs(session_id, s)
    if isinstance(logs, list):
        return sum(1 for entry in logs if entry.get("status") == "P")
    return 0


# ==========================================
#  COURSEREGCLOUD (BIODATA & ADD/DROP)
# ==========================================

def get_student_biodata(matric, s):
    try:
        r = s.get(f"https://acsa2.unimas.my/courseregcloud/api/students/biodata/{matric}", timeout=10)
        if r.status_code == 200:
            return r.json()
    except Exception:
        pass
    return None


def register_course(matric, password, course_code, class_id, semester, group_name="G01", taraf="P"):
    try:
        s = requests.Session()
        encoded = base64.b64encode(f"{matric}:{password}".encode()).decode()
        s.headers.update({
            "Authorization": f"Basic {encoded}",
            "Content-Type": "application/json",
            "User-Agent": "Mozilla/5.0",
        })
        url = f"https://acsa2.unimas.my/courseregcloud/api/course-registration/add-course/{matric}"
        payload = {
            "noMatrik": matric,
            "sesiSemester": semester,
            "kodKursus": course_code,
            "idKelas": class_id,
            "kumpKuliah": group_name,
            "tarafKursus": taraf,
            "updatedby": matric,
            "idLab": 0,
            "idTutorial": 0,
            "idWrkshp": 0,
        }
        r = s.post(url, json=payload, timeout=10)
        return r.status_code, r.text
    except Exception as e:
        return 500, str(e)


def drop_course(matric, password, course_code, class_id, semester):
    try:
        s = requests.Session()
        encoded = base64.b64encode(f"{matric}:{password}".encode()).decode()
        s.headers.update({
            "Authorization": f"Basic {encoded}",
            "Content-Type": "application/json",
            "User-Agent": "Mozilla/5.0",
        })
        url = f"https://acsa2.unimas.my/courseregcloud/api/course-registration/drop-course/{course_code}/{matric}"
        payload = {
            "noMatrik": matric,
            "sesiSemester": semester,
            "kodKursus": course_code,
            "idKelas": class_id,
            "updatedby": matric,
        }
        r = s.post(url, json=payload, params={"kodSesiSem": semester}, timeout=10)
        return r.status_code, r.text
    except Exception as e:
        return 500, str(e)


# ==========================================
#  QRCLOUD (EVENTS & LOGS)
# ==========================================

def get_activity_details(event_id, s):
    try:
        r = s.get(f"https://qr.unimas.my/qrcloud/api/event/{event_id}", timeout=5)
        if r.status_code == 200:
            return r.json()
    except Exception:
        pass
    return None


def get_organizer_events(user_id, s):
    try:
        url = f"https://qr.unimas.my/qrcloud/api/event/list/user_id/{user_id}?page=0&size=999"
        r = s.get(url, timeout=10)
        if r.status_code == 200:
            data = r.json()
            if isinstance(data, dict) and "content" in data:
                return data["content"]
            if isinstance(data, list):
                return data
    except Exception:
        pass
    return []


def get_event_logs_summary(event_id, matric, s):
    """Fetches /logs/list once and returns (checkin_count, checkout_count, user_log_or_None)."""
    try:
        r = s.get(f"https://qr.unimas.my/qrcloud/api/event/{event_id}/logs/list", timeout=5)
        ci, co, user_log = 0, 0, None
        if r.status_code == 200:
            data = r.json()
            rows = []
            if isinstance(data, list):
                rows = data
            elif isinstance(data, dict) and "content" in data:
                for sub in data["content"]:
                    if isinstance(sub, list):
                        rows.extend(sub)
                    elif isinstance(sub, dict):
                        rows.append(sub)

            target_matric = str(matric) if matric else None
            for row in rows:
                if not isinstance(row, dict):
                    continue
                if row.get("checkInTime"):
                    ci += 1
                if row.get("checkOutTime"):
                    co += 1
                if target_matric and row.get("account", {}).get("username") == target_matric:
                    user_log = row
        return ci, co, user_log
    except Exception:
        return 0, 0, None


def get_activity_log(event_id, matric, s):
    _, _, user_log = get_event_logs_summary(event_id, matric, s)
    return user_log


def get_event_stats(event_id, s):
    ci, co, _ = get_event_logs_summary(event_id, None, s)
    return ci, co


def get_account_logs(matric, s, page=0, size=200):
    """Fetches a student's complete QR event/lab attendance history in one call."""
    try:
        r = s.get(
            f"https://qr.unimas.my/qrcloud/api/account/{matric}/logs",
            params={"page": page, "size": size},
            timeout=10,
        )
        if r.status_code == 200:
            data = r.json()
            if isinstance(data, dict):
                return data.get("content", []), data.get("totalElements", 0)
            if isinstance(data, list):
                return data, len(data)
    except Exception:
        pass
    return [], 0


def is_qr_active(session_id, s):
    """Checks whether a class session currently has an active QR code (bxVal)."""
    try:
        r = s.get(
            f"https://qr.unimas.my/qrcloud/api/event/get/server_time_map?eid={session_id}&ct={int(time.time() * 1000)}",
            timeout=4,
        )
        if r.status_code == 200:
            return bool(r.json().get("bxVal"))
    except Exception:
        pass
    return False


# ==========================================
#  WRITE ACTIONS (CLASS & ACTIVITY)
# ==========================================

def get_stable_device_id(matric):
    hex_hash = hashlib.md5(str(matric).encode()).hexdigest()[:16]
    return f"androidid{hex_hash}"


def scan_qr(session_id, matric, s=None):
    try:
        if not s:
            return "Error: Auth Session Missing"
        bx_r = s.get(
            f"https://qr.unimas.my/qrcloud/api/event/get/server_time_map?eid={session_id}&ct={int(time.time() * 1000)}",
            timeout=6,
        )
        bx = bx_r.json().get("bxVal")
        if not bx:
            return "No active QR code."

        auth = "Basic " + base64.b64encode(f"{matric}:{STATIC_APP_PASS}".encode()).decode()
        dev_id = get_stable_device_id(matric)
        r = requests.post(
            "https://qr.unimas.my/broker/api/log/ATD-CL",
            headers={"Authorization": auth, "User-Agent": "okhttp/4.12.0"},
            params={"o": "i", "x": bx, "username": matric, "h": dev_id, "n": "0"},
            timeout=10,
        )
        resp = r.json()
        payload = resp.get("payload", {})
        if isinstance(payload, dict) and "message" in payload:
            return f"Server: {payload['message']}"
        return f"Server: {str(resp)}"
    except Exception as e:
        return str(e)


def manual_attendance(session_id, matric, status, s, remark=None):
    try:
        params = {"eventId": session_id, "username": matric, "status": status}
        if remark:
            params["remark"] = remark
        r = s.post("https://qr.unimas.my/atdcloud/api/class_attendance/check/absent", params=params, timeout=10)
        if r.status_code == 200:
            return "Success"
        return f"Failed ({r.status_code}): {r.text}"
    except Exception as e:
        return str(e)


def delete_attendance(log_id, s):
    try:
        r = s.delete(f"https://qr.unimas.my/atdcloud/api/class_attendance/logs/id/{log_id}", timeout=10)
        if r.status_code == 200:
            return "Deleted"
        return f"Failed: {r.text}"
    except Exception:
        return "Error"


def scan_activity_qr(event_id, matric, op_mode):
    try:
        random_pass = "".join(random.choices(string.ascii_letters + string.digits, k=8))
        auth_token = "Basic " + base64.b64encode(f"{matric}:{random_pass}".encode()).decode()
        today = datetime.now().date()
        midnight = datetime.combine(today, dt_time.min)
        fmt_time = datetime.fromtimestamp(midnight.timestamp()).strftime("%Y%m%d%H%M%S")
        bx_val = base64.b64encode(f"code={event_id}&exp={fmt_time}".encode()).decode()
        dev_id = get_stable_device_id(matric)

        r = requests.post(
            "https://qr.unimas.my/broker/api/log/ATD-AC",
            headers={"Authorization": auth_token, "User-Agent": "okhttp/4.12.0"},
            params={"o": op_mode, "x": bx_val, "username": matric, "h": dev_id, "n": "0"},
            timeout=15,
        )
        resp = r.json()
        payload = resp.get("payload", {})
        if isinstance(payload, dict) and "message" in payload:
            return f"Server: {payload['message']}"
        if isinstance(payload, dict) and "exception" in payload:
            return f"Server Error: {payload['exception']}"
        return f"Server: {str(resp)}"
    except Exception as e:
        return f"Error: {str(e)}"


def manual_activity(event_id, matric, type_code, s):
    try:
        r = s.post(
            "https://qr.unimas.my/qrcloud/api/event/check/manual",
            params={"eventId": event_id, "username": matric, "type": type_code},
            timeout=10,
        )
        if r.status_code == 200:
            return "Success"
        return f"Failed: {r.text}"
    except Exception as e:
        return str(e)


def delete_activity_log(log_id, s):
    try:
        r = s.delete(f"https://qr.unimas.my/qrcloud/api/event/delete/logs/{log_id}", timeout=10)
        if r.status_code == 200:
            return "Deleted"
        return f"Failed: {r.text}"
    except Exception as e:
        return str(e)


# ==========================================
#  STUDENTPORTALCLOUD APIS
# ==========================================

def make_spc_session(matric, password):
    """Creates a pooled session for samarahan.unimas.my so parallel calls reuse TLS connections."""
    s = requests.Session()
    adapter = HTTPAdapter(pool_connections=16, pool_maxsize=16)
    s.mount("https://", adapter)
    s.mount("http://", adapter)
    encoded = base64.b64encode(f"{matric}:{password}".encode()).decode()
    s.headers.update({
        "Authorization": f"Basic {encoded}",
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0",
    })
    return s


def spc_fetch(endpoint, matric, password, method="GET", session=None, timeout=15):
    try:
        s = session or make_spc_session(matric, password)
        url = f"https://samarahan.unimas.my/studentportalcloud/{endpoint}"
        r = s.request(method, url, timeout=timeout)
        if r.status_code == 200:
            return r.json()
    except Exception:
        pass
    return None


def get_faculty_codes(matric, password):
    """Fetches faculty codes dynamically from studentportalcloud, falling back to verified defaults."""
    data = spc_fetch("api/v2/lookup/all/faculty?by=all", matric, password)
    if isinstance(data, list) and data:
        # Filter to teaching faculties/centres (exclude pure administrative/research institutes if needed, or keep all valid)
        codes = [
            row["kodFakulti"]
            for row in data
            if isinstance(row, dict)
            and row.get("kodFakulti")
            and (row.get("kodLokasiIors") is not None or row["kodFakulti"] in DEFAULT_FACULTY_CODES)
        ]
        if codes:
            return codes
    return list(DEFAULT_FACULTY_CODES)


# ==========================================
#  STAFFCLOUD PUBLIC DIRECTORY APIS
# ==========================================

def get_staff_directory(query="", location="all", staff_type="all"):
    """Fetches UNIMAS staff directory from public staffcloud API."""
    try:
        r = requests.get(
            "https://staffcloud.unimas.my/api/v1/public/personIris/list",
            params={"q": query, "location": location, "stafftype": staff_type},
            headers={"User-Agent": "Mozilla/5.0"},
            timeout=15,
        )
        if r.status_code == 200:
            js = r.json()
            if isinstance(js, dict) and isinstance(js.get("list"), list):
                return js["list"]
            if isinstance(js, list):
                return js
    except Exception:
        pass
    return []


def get_staff_hcm_info(staff_no):
    """Fetches public staff profile details from staffcloud as fallback for atdcloud."""
    try:
        r = requests.get(
            f"https://staffcloud.unimas.my/api/v1/public/personHcm/view",
            params={"staffNo": str(staff_no)},
            headers={"User-Agent": "Mozilla/5.0"},
            timeout=8,
        )
        if r.status_code == 200:
            js = r.json()
            if isinstance(js, dict) and js.get("staffNo"):
                return {
                    "staffNo": js.get("staffNo"),
                    "name": js.get("name"),
                    "title": js.get("salutation"),
                    "emailAddr": js.get("email"),
                    "deptCode": js.get("deptid"),
                    "deptName": js.get("departmentDescription"),
                    "officeCode": js.get("location"),
                    "officeName": js.get("locationDescription"),
                    "designation": js.get("jobDescription"),
                    "qualification": js.get("qualification"),
                    "phones": js.get("phones"),
                    "picURL": f"https://expert.unimas.my/assets/images/staffpic/{js.get('staffNo')}.jpg",
                }
    except Exception:
        pass
    return None


# ==========================================
#  FAMSPAY PUBLIC FEE / FINE LOOKUP
# ==========================================

def get_famspay_fees(matric):
    """Fetches student tuition fees, security fines, and library fines from famspay-portal without a password."""
    try:
        s = requests.Session()
        s.headers.update({"User-Agent": "Mozilla/5.0"})
        base_url = f"https://famspay-portal.unimas.my/student/searchFees/{matric}"
        s.get(base_url, timeout=6)
        r = s.get("https://famspay-portal.unimas.my/student/fees", timeout=6)
        if r.status_code != 200:
            return None
        html = r.text

        def _extract_val(field_id, clear_phrase):
            if clear_phrase in html:
                return True, "Clear (RM 0.00)"
            m_val = re.search(rf'id=["\']{field_id}["\'][^>]*value=["\']([^"\']+)["\']', html)
            if m_val:
                return False, f"RM {m_val.group(1)}"
            return None, "Check FamsPay"

        t_ok, t_txt = _extract_val("amountfee", "You don't have any Fees to pay")
        s_ok, s_txt = _extract_val("amountfee2", "You don't have any Security Fine to pay")
        l_ok, l_txt = _extract_val("amountfee3", "You don't have any Library Fine to pay")
        return {
            "tuition_clear": t_ok,
            "tuition_text": t_txt,
            "security_clear": s_ok,
            "security_text": s_txt,
            "library_clear": l_ok,
            "library_text": l_txt,
            "url": base_url,
        }
    except Exception:
        pass
    return None