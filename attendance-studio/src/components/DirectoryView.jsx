import React, { useState, useEffect, useMemo, useRef } from 'react';
import { api } from '../services/api';
import AcademicsView from './AcademicsView';

// ============================================================
//  READABLE JSON — Collapsible, nested, human-friendly
// ============================================================
const JsonValue = ({ val, depth = 0 }) => {
    const [open, setOpen] = useState(false);
    const headRef = useRef(null);
    
    const handleToggle = () => {
        const wasOpen = open;
        setOpen(!open);
        if (wasOpen) {
            setTimeout(() => {
                if (headRef.current) headRef.current.scrollIntoView({ behavior: 'auto', block: 'nearest' });
            }, 0);
        }
    };

    // 1. Omit completely empty values
    if (val === null || val === undefined || val === '') return null;
    
    // 2. Primitives
    if (typeof val === 'boolean') return <span style={{ color: '#ffd700' }}>{String(val)}</span>;
    if (typeof val === 'number') return <span style={{ color: '#00f3ff' }}>{val}</span>;
    if (typeof val === 'string') {
        const trimmed = val.trim();
        if (!trimmed || trimmed === '-' || trimmed === 'N/A') return null;
        if (trimmed.startsWith('http')) return <a href={trimmed} target="_blank" rel="noreferrer" style={{ color: '#84f', textDecoration: 'none' }}>{trimmed.length > 50 ? trimmed.slice(0, 50) + '…' : trimmed}</a>;
        return <span style={{ color: '#fff' }}>{trimmed}</span>;
    }
    
    // 3. Arrays
    if (Array.isArray(val)) {
        // filter empty items
        const validItems = val.filter(x => x !== null && x !== undefined && x !== '');
        if (validItems.length === 0) return null;
        
        const isScalar = validItems.every(x => typeof x !== 'object');
        if (isScalar) return <span style={{ color: '#ccc' }}>{validItems.join(', ')}</span>;
        
        return (
            <div>
                <div ref={headRef} style={{ position: 'sticky', top: '0', background: 'rgba(20,20,20,0.9)', backdropFilter: 'blur(4px)', padding: '4px 0', zIndex: 10, borderBottom: open ? '1px solid rgba(255,255,255,0.05)' : 'none' }}>
                    <span style={{ color: '#555', cursor: 'pointer', userSelect: 'none', fontSize: '0.7rem' }} onClick={handleToggle}>
                        {open ? '▼' : '▶'} <span style={{ color: 'var(--primary)' }}>{validItems.length} items</span>
                    </span>
                </div>
                {open && (
                    <div style={{ paddingLeft: '10px', borderLeft: '1px solid #333', marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {validItems.map((item, i) => (
                            <div key={i}>
                                <div style={{ color: '#555', fontSize: '0.6rem', marginBottom: '2px' }}>[{i}] </div>
                                <JsonValue val={item} depth={depth + 1} />
                            </div>
                        ))}
                    </div>
                )}
            </div>
        );
    }
    
    // 4. Objects
    if (typeof val === 'object') {
        // filter empty keys
        const validEntries = Object.entries(val).filter(([_, v]) => {
            if (v === null || v === undefined || v === '') return false;
            if (typeof v === 'string' && (!v.trim() || v.trim() === '-' || v.trim() === 'N/A')) return false;
            if (Array.isArray(v) && v.length === 0) return false;
            if (typeof v === 'object' && Object.keys(v).length === 0) return false;
            return true;
        });
        
        if (validEntries.length === 0) return null;
        
        // If it's the root object, render it as a grid
        if (depth === 0) {
            return (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '8px' }}>
                    {validEntries.map(([k, v]) => (
                        <div key={k} style={{ background: 'rgba(255,255,255,0.02)', padding: '10px', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.05)' }}>
                            <div style={{ fontSize: '0.62rem', color: '#666', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                {k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')}
                            </div>
                            <div style={{ wordBreak: 'break-word', fontSize: '0.75rem' }}>
                                <JsonValue val={v} depth={depth + 1} />
                            </div>
                        </div>
                    ))}
                </div>
            );
        }

        // Nested objects
        return (
            <div>
                <div ref={headRef} style={{ position: 'sticky', top: '0', background: 'rgba(20,20,20,0.9)', backdropFilter: 'blur(4px)', padding: '4px 0', zIndex: 10, borderBottom: open ? '1px solid rgba(255,255,255,0.05)' : 'none' }}>
                    <span style={{ color: '#555', cursor: 'pointer', userSelect: 'none', fontSize: '0.7rem' }} onClick={handleToggle}>
                        {open ? '▼' : '▶'} <span style={{ color: '#888' }}>{validEntries.length} properties</span>
                    </span>
                </div>
                {open && (
                    <div style={{ paddingLeft: '10px', borderLeft: '1px solid #333', marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {validEntries.map(([k, v]) => (
                            <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                <span style={{ color: '#888', fontSize: '0.65rem', textTransform: 'uppercase' }}>
                                    {k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')}
                                </span>
                                <span style={{ flex: 1 }}>
                                    <JsonValue val={v} depth={depth + 1} />
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        );
    }
    
    return <span>{String(val)}</span>;
};

const ReadableJson = ({ data }) => {
    if (!data) return null;
    if (typeof data !== 'object') return <JsonValue val={data} />;
    return (
        <div style={{ fontSize: '0.78rem', fontFamily: 'monospace', lineHeight: '1.6' }}>
            <JsonValue val={data} depth={0} />
        </div>
    );
};

// ============================================================
//  SORT HEADER HELPER
// ============================================================
const SortHeader = ({ label, field, sortConfig, onSort, style }) => {
    const sortIdx = sortConfig.findIndex(s => s.field === field);
    const isActive = sortIdx !== -1;
    const sortDir = isActive ? sortConfig[sortIdx].dir : null;
    const icon = !isActive ? <span style={{ color: '#444' }}>⇅</span>
        : sortDir === 'asc' ? <span style={{ color: 'var(--primary)' }}>▲</span>
        : <span style={{ color: 'var(--primary)' }}>▼</span>;
    return (
        <div onClick={() => onSort(field)} style={{
            cursor: 'pointer', userSelect: 'none', display: 'flex', alignItems: 'center',
            gap: '4px', color: isActive ? 'var(--primary)' : '#aaa',
            fontWeight: isActive ? 'bold' : 'normal', transition: 'color 0.15s', ...style
        }}>
            {label}
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '2px' }}>{icon}</div>
        </div>
    );
};

// ============================================================
//  MAIN COMPONENT
// ============================================================
export default function DirectoryView({ user, onOpenStaff }) {
    const [dirMode, setDirMode] = useState('students'); // students | archive | staff
    const [fullCache, setFullCache] = useState([]);
    const [loading, setLoading] = useState(true);
    const [archiveCache, setArchiveCache] = useState([]);
    const [archiveLoaded, setArchiveLoaded] = useState(false);
    const [archiveLoading, setArchiveLoading] = useState(false);
    const [lookupLoading, setLookupLoading] = useState(false);
    const [lookupError, setLookupError] = useState('');
    const [staffCache, setStaffCache] = useState([]);
    const [staffLoaded, setStaffLoaded] = useState(false);
    const [staffLoading, setStaffLoading] = useState(false);
    const [staffDept, setStaffDept] = useState('');
    const [staffRoleFilter, setStaffRoleFilter] = useState('all'); // all | academic | admin
    const [expandedStaff, setExpandedStaff] = useState(null);

    const [searchQuery, setSearchQuery] = useState('');
    const [includeUnverified, setIncludeUnverified] = useState(false);
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(25);
    const [sortConfig, setSortConfig] = useState([{ field: 'name', dir: 'asc' }]);
    const [selectedFaculty, setSelectedFaculty] = useState('');
    const [selectedProgs, setSelectedProgs] = useState([]);
    const [detailsLoading, setDetailsLoading] = useState(false);
    const [biodataCache, setBiodataCache] = useState({});
    const [detailsData, setDetailsData] = useState({});
    const [sharedCache, setSharedCache] = useState({});
    const [expandedRow, setExpandedRow] = useState(null);
    const [detailMode, setDetailMode] = useState('academic'); // academic | raw
    const [intakeYear, setIntakeYear] = useState('');
    const [testPwd, setTestPwd] = useState('');
    const [testErr, setTestErr] = useState('');
    const [testing, setTesting] = useState(false);
    const [pageInput, setPageInput] = useState('');
    const pageInputRef = useRef(null);

    // Detect portrait vs landscape
    const [isPortrait, setIsPortrait] = useState(window.innerWidth < window.innerHeight || window.innerWidth < 600);
    useEffect(() => {
        const update = () => setIsPortrait(window.innerWidth < window.innerHeight || window.innerWidth < 600);
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, []);

    useEffect(() => { loadDirectory(); }, []);

    const loadDirectory = async () => {
        setLoading(true);
        try {
            const res = await api.get('/directory_dump');
            setFullCache(res || []);
        } catch (e) { console.error('Failed to load directory dump', e); }
        setLoading(false);
    };

    const loadArchive = async () => {
        if (archiveLoaded || archiveLoading) return;
        setArchiveLoading(true);
        try {
            const res = await api.get('/archive_students');
            setArchiveCache(Array.isArray(res) ? res : []);
            setArchiveLoaded(true);
        } catch (e) { console.error('Failed to load archive', e); }
        setArchiveLoading(false);
    };

    const loadStaff = async () => {
        if (staffLoaded || staffLoading) return;
        setStaffLoading(true);
        try {
            const res = await api.get('/staff_directory');
            setStaffCache(Array.isArray(res) ? res : []);
            setStaffLoaded(true);
        } catch (e) { console.error('Failed to load staff', e); }
        setStaffLoading(false);
    };

    const switchMode = (mode) => {
        setDirMode(mode);
        setPage(1);
        setExpandedRow(null);
        setExpandedStaff(null);
        setSelectedFaculty('');
        setSelectedProgs([]);
        setIntakeYear('');
        setLookupError('');
        if (mode === 'archive') loadArchive();
        if (mode === 'staff') loadStaff();
    };

    const lookupOlderMatric = async (matricOverride = null) => {
        const target = String(matricOverride || searchQuery).trim();
        if (!/^\d{4,10}$/.test(target)) {
            setLookupError('Enter a numeric matric number (e.g. 65000 or 82637) to query UNIMAS live.');
            return;
        }
        setLookupLoading(true);
        setLookupError('');
        try {
            const res = await api.get(`/archive_lookup?matric=${encodeURIComponent(target)}`);
            if (res?.student) {
                const st = res.student;
                setArchiveCache(prev => [st, ...prev.filter(x => String(x.m) !== String(st.m))]);
                setArchiveLoaded(true);
                if (res.biodata) {
                    setBiodataCache(prev => ({ ...prev, [st.m]: res.biodata }));
                }
                setDetailsData(prev => ({
                    ...prev,
                    [st.m]: {
                        _fast_only: true,
                        biodata: res.biodata,
                        qr_logs: res.qr_logs || [],
                        qr_total: res.qr_total || 0,
                    }
                }));
                setExpandedRow(st.m);
            }
        } catch (e) {
            setLookupError(e.message || `No UNIMAS record found for matric ${target}`);
        } finally {
            setLookupLoading(false);
        }
    };

    const handleSort = (field) => {
        setPage(1);
        setSortConfig(prev => {
            const cur = prev.find(s => s.field === field);
            if (!cur) return [{ field, dir: 'asc' }];
            else if (cur.dir === 'asc') return [{ field, dir: 'desc' }];
            else return [];
        });
    };

    const activeStudentSource = dirMode === 'archive' ? archiveCache : fullCache;

    const { filteredData, hierarchy, intakeList } = useMemo(() => {
        if (dirMode === 'staff') return { filteredData: [], hierarchy: {}, intakeList: [] };
        const facs = {};
        const intakes = new Set();
        const filtered = activeStudentSource.filter(u => {
            if (u.f) {
                if (!facs[u.f]) facs[u.f] = {};
                if (u.p) facs[u.f][u.p] = (facs[u.f][u.p] || 0) + 1;
            }
            const matchesFac = !selectedFaculty || u.f === selectedFaculty;
            const matchesProg = selectedProgs.length === 0 || selectedProgs.includes(u.p);
            if (matchesFac && matchesProg && u.i) intakes.add(u.i);

            if (dirMode === 'students' && !includeUnverified && (u.pw === 'Unknown' || !u.pw)) return false;
            if (!matchesFac) return false;
            if (!matchesProg) return false;
            if (intakeYear && u.i !== intakeYear) return false;
            if (searchQuery) {
                const s = searchQuery.toUpperCase().replace(/\s+/g, '');
                const name = (u.n || '').toUpperCase().replace(/\s+/g, '');
                const matric = (u.m || '').toUpperCase();
                return name.includes(s) || matric.includes(s);
            }
            return true;
        });
        return { filteredData: filtered, hierarchy: facs, intakeList: Array.from(intakes).sort().reverse() };
    }, [dirMode, activeStudentSource, searchQuery, includeUnverified, selectedFaculty, selectedProgs, intakeYear]);

    const { filteredStaff, staffDepts } = useMemo(() => {
        if (dirMode !== 'staff') return { filteredStaff: [], staffDepts: [] };
        const depts = new Set();
        const q = searchQuery.trim().toLowerCase();
        const filtered = staffCache.filter(s => {
            if (s.dept) depts.add(s.dept);
            const isAcad = s.off === 'K' || s.off === 'P' || (s.courses && s.courses.length > 0);
            if (staffRoleFilter === 'academic' && !isAcad) return false;
            if (staffRoleFilter === 'admin' && isAcad) return false;
            if (staffDept && s.dept !== staffDept) return false;
            if (q) {
                const hay = `${s.n} ${s.id} ${s.e} ${s.dept} ${s.role} ${(s.courses || []).join(' ')} ${s.qual}`.toLowerCase();
                return hay.includes(q);
            }
            return true;
        });
        return { filteredStaff: filtered, staffDepts: Array.from(depts).sort() };
    }, [dirMode, staffCache, staffDept, staffRoleFilter, searchQuery]);

    const sortedData = useMemo(() => {
        if (dirMode === 'staff') return filteredStaff;
        if (sortConfig.length === 0) return filteredData;
        const sorted = [...filteredData];
        sorted.sort((a, b) => {
            for (const { field, dir } of sortConfig) {
                const key = field === 'name' ? 'n' : field === 'matric' ? 'm' : field === 'cgpa' ? 'c' : field === 'program' ? 'p' : field === 'faculty' ? 'f' : 'i';
                const va = String(a[key] || '');
                const vb = String(b[key] || '');
                const res = va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
                if (res !== 0) return dir === 'asc' ? res : -res;
            }
            return 0;
        });
        return sorted;
    }, [dirMode, filteredData, filteredStaff, sortConfig]);

    const activeCount = dirMode === 'staff' ? filteredStaff.length : filteredData.length;
    const totalPages = Math.max(1, Math.ceil(sortedData.length / limit));
    const safePage = Math.min(page, totalPages);
    const displayData = sortedData.slice((safePage - 1) * limit, safePage * limit);

    const goToPage = (p) => {
        const n = Math.max(1, Math.min(totalPages, parseInt(p, 10) || 1));
        setPage(n);
        setPageInput('');
    };
    const handlePageKeyDown = (e) => { if (e.key === 'Enter') goToPage(pageInput); };
    const handlePageBlur = () => { if (pageInput !== '') goToPage(pageInput); };

    const toggleProg = (p) => {
        setPage(1);
        setSelectedProgs(prev => prev.includes(p) ? prev.filter(x => x !== p) : [...prev, p]);
    };

    const handleShowBiodata = async (item) => {
        if (biodataCache[item.m]) return;
        setDetailsLoading(true);
        try {
            const res = await api.get(`/profile?matric=${item.m}`);
            if (!res.error) setBiodataCache(prev => ({ ...prev, [item.m]: res }));
            else setTestErr("Failed to load biodata.");
        } catch (e) { console.error('Failed to load biodata'); }
        setDetailsLoading(false);
    };

    const handleExpand = async (item) => {
        if (expandedRow === item.m) { setExpandedRow(null); return; }
        setExpandedRow(item.m);
        setTestPwd(''); setTestErr('');

        if (user?.matric && String(item.m) !== String(user.matric) && dirMode === 'students' && !sharedCache[item.m]) {
            api.get(`/tools/shared_classes?me=${encodeURIComponent(user.matric)}&other=${encodeURIComponent(item.m)}`)
                .then(res => { if (Array.isArray(res)) setSharedCache(prev => ({ ...prev, [item.m]: res })); })
                .catch(() => {});
        }

        // Stage 1: Instant biodata + QR logs (<1.5s)
        if (!biodataCache[item.m] && !detailsData[item.m]) {
            api.get(`/academics?matric=${item.m}&mode=fast`).then(fastRes => {
                if (fastRes && !fastRes.error) {
                    if (fastRes.biodata) setBiodataCache(prev => ({ ...prev, [item.m]: fastRes.biodata }));
                    setDetailsData(prev => prev[item.m] ? {
                        ...prev,
                        [item.m]: { ...prev[item.m], famspay: prev[item.m].famspay || fastRes.famspay || null }
                    } : ({
                        ...prev,
                        [item.m]: {
                            _fast_only: true,
                            biodata: fastRes.biodata,
                            famspay: fastRes.famspay || null,
                            cached_cgpa: fastRes.cached_cgpa ?? item.c ?? null,
                            qr_logs: fastRes.qr_logs || [],
                            qr_total: fastRes.qr_total || 0,
                        }
                    }));
                }
            }).catch(() => {});
        }

        // Stage 2: Always attempt portal fetch (backend automatically tries stored pwd or Unimas!+IC)
        if (detailsData[item.m] && !detailsData[item.m]._fast_only) return;

        setDetailsLoading(true);
        try {
            const hasPwd = item.pw && item.pw !== 'Unknown';
            const url = hasPwd
                ? `/student_details_proxy?matric=${item.m}&password=${encodeURIComponent(item.pw)}`
                : `/student_details_proxy?matric=${item.m}`;
            const res = await api.get(url);
            if (res && !res.error) {
                setDetailsData(prev => ({ ...prev, [item.m]: { ...res, famspay: res.famspay || prev[item.m]?.famspay || null } }));
            }
        } catch (e) { console.error('Failed to load details'); }
        setDetailsLoading(false);
    };

    const submitOfflinePwd = async (item) => {
        setTesting(true); setTestErr('');
        try {
            const detRes = await api.get(`/student_details_proxy?matric=${item.m}&password=${encodeURIComponent(testPwd)}`);
            if (detRes && !detRes.error && !detRes.needs_password) {
                setTestErr('Verified! Loaded portal data.');
                setDetailsData(prev => ({ ...prev, [item.m]: detRes }));
                item.pw = testPwd;
            } else {
                const validRes = await api.post('/tools/validate', { matric: item.m, password: testPwd, auto: false, initiator: user.matric });
                if (validRes.valid) {
                    setTestErr('Verified! Loading data...');
                    const det2 = await api.get(`/student_details_proxy?matric=${item.m}&password=${encodeURIComponent(testPwd)}`);
                    setDetailsData(prev => ({ ...prev, [item.m]: det2 }));
                    item.pw = testPwd;
                } else {
                    setTestErr('Invalid Password.');
                }
            }
        } catch { setTestErr('Validation Error.'); }
        setTesting(false);
    };

    const renderDetails = (item) => {
        const m = item.m;
        const d = detailsData[m];
        const shared = sharedCache[m];
        const sharedBanner = Array.isArray(shared) && shared.length > 0 ? (
            <div style={{ margin: '0 0 10px', padding: '8px 10px', borderRadius: '5px', border: '1px solid rgba(0,255,0,0.3)', background: 'rgba(0,255,0,0.04)', textAlign: 'left' }}>
                <div style={{ fontSize: '0.64rem', fontWeight: 'bold', color: '#0f0', marginBottom: '4px', letterSpacing: '0.8px' }}>
                    SHARED CLASSES WITH YOU ({shared.length})
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                    {shared.map(sc => (
                        <span key={sc.gid} style={{ fontSize: '0.62rem', padding: '2px 7px', borderRadius: '3px', border: '1px solid rgba(0,255,0,0.35)', color: '#fff', background: 'rgba(0,0,0,0.4)' }}>
                            {sc.code} {sc.group}
                        </span>
                    ))}
                </div>
            </div>
        ) : null;
        const portalUnlocked = Boolean(d && !d._fast_only && !d.needs_password && (d.result_summary?.length || d.courses_taken?.length || d.biodata?.noKadPengenalan || d.advisor));
        if (!portalUnlocked) {
            const bio = d?.biodata || biodataCache[m];
            const qrLogs = d?.qr_logs || [];
            const qrCount = qrLogs.length;
            const tryingDefault = detailsLoading;
            return (
                <div style={{ padding: '15px', background: 'rgba(0,0,0,0.3)', borderTop: '1px solid var(--grid-line)', textAlign: 'center' }}>
                    {sharedBanner}
                    <div style={{ color: dirMode === 'archive' ? 'var(--accent)' : 'var(--primary)', marginBottom: '8px', fontSize: '0.8rem', letterSpacing: '1px' }}>
                        {tryingDefault
                            ? 'TRYING AUTO-UNLOCK (Unimas!+IC)...'
                            : (dirMode === 'archive' ? 'ARCHIVED / ALUMNI RECORD' : 'UNVERIFIED ACCOUNT')}
                        {qrCount > 0 ? ` • ${qrCount} QR LOGS` : ''}
                    </div>
                    {bio ? (
                        <div style={{ background: 'rgba(0,243,255,0.03)', padding: '14px', borderRadius: '6px', marginBottom: '12px', textAlign: 'left', border: '1px solid rgba(0,243,255,0.1)' }}>
                            <div style={{ fontSize: '0.78rem', fontWeight: 'bold', color: 'var(--primary)', marginBottom: '12px', textAlign: 'center', letterSpacing: '1px' }}>BASIC BIODATA</div>
                            <ReadableJson data={bio} />
                        </div>
                    ) : (
                        <div style={{ color: '#888', fontSize: '0.72rem', marginBottom: '12px' }}>Loading basic biodata &amp; trying default portal credentials...</div>
                    )}
                    {qrCount > 0 && (
                        <div style={{ background: 'rgba(255,158,0,0.03)', padding: '10px 12px', borderRadius: '6px', marginBottom: '12px', textAlign: 'left', border: '1px solid rgba(255,158,0,0.15)', maxHeight: '180px', overflowY: 'auto' }}>
                            <div style={{ fontSize: '0.7rem', fontWeight: 'bold', color: 'var(--accent)', marginBottom: '6px', letterSpacing: '1px' }}>
                                RECENT QR EVENT LOGS ({d?.qr_total || qrCount})
                            </div>
                            {qrLogs.slice(0, 10).map((entry, idx) => {
                                const evt = entry.event || {};
                                return (
                                    <div key={entry.id || idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.66rem', padding: '3px 0', borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                                        <span style={{ color: '#ddd', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginRight: '8px' }}>{evt.name || 'Event'}</span>
                                        <span style={{ color: 'var(--accent)', flexShrink: 0 }}>{evt.eventDate || ''}</span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    {!tryingDefault && (
                        <>
                            <div style={{ fontSize: '0.65rem', color: '#888', marginBottom: '8px' }}>
                                Default password (`Unimas!+IC`) did not unlock portal — enter custom password to load GPA / grades / advisor:
                            </div>
                            <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexWrap: 'wrap' }}>
                                <input type="text" className="t-input" placeholder="Custom Portal Password" value={testPwd} onChange={e => setTestPwd(e.target.value)}
                                    style={{ padding: '5px 10px', textAlign: 'center', flex: '1', minWidth: '140px', maxWidth: '220px' }} />
                                <button className="btn" onClick={() => submitOfflinePwd(item)} disabled={testing || !testPwd}>{testing ? '...' : 'VERIFY'}</button>
                                {!bio && (
                                    <button className="btn" style={{ borderColor: 'var(--accent)', color: 'var(--accent)', padding: '6px 15px', fontSize: '0.75rem' }}
                                        onClick={() => handleShowBiodata(item)} disabled={detailsLoading}>
                                        {detailsLoading ? '...' : 'SHOW BIODATA'}
                                    </button>
                                )}
                            </div>
                        </>
                    )}
                    {testErr && <div style={{ color: testErr.includes('Verified') ? '#0f0' : '#f00', fontSize: '0.72rem', marginTop: '8px' }}>{testErr}</div>}
                </div>
            );
        }
        if (!d && detailsLoading) return <div style={{ padding: '15px', textAlign: 'center', color: '#888', fontSize: '0.8rem' }}>Loading…</div>;
        if (!d) return null;
        const isPortalSyncing = Boolean(d._fast_only && detailsLoading);
        return (
            <div style={{ padding: '14px 12px', background: 'rgba(0,0,0,0.35)', borderTop: '1px solid var(--grid-line)' }}>
                {sharedBanner}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px', marginBottom: '10px' }}>
                    <button
                        className="btn"
                        onClick={() => setDetailMode('academic')}
                        style={{ padding: '3px 8px', fontSize: '0.6rem', borderColor: detailMode === 'academic' ? 'var(--primary)' : 'var(--grid-line)', color: detailMode === 'academic' ? 'var(--primary)' : '#888' }}
                    >
                        ACADEMIC VIEW
                    </button>
                    <button
                        className="btn"
                        onClick={() => setDetailMode('raw')}
                        style={{ padding: '3px 8px', fontSize: '0.6rem', borderColor: detailMode === 'raw' ? 'var(--primary)' : 'var(--grid-line)', color: detailMode === 'raw' ? 'var(--primary)' : '#888' }}
                    >
                        RAW JSON
                    </button>
                </div>
                {detailMode === 'raw' ? (
                    <ReadableJson data={d} />
                ) : (
                    <AcademicsView
                        matric={m}
                        portalLoading={isPortalSyncing}
                        initialData={{
                            authenticated: Boolean(!d._fast_only && (d.biodata || d.result_summary || d.courses_taken)),
                            semester: d.biodata?.kodSesiSem || '',
                            biodata: d.biodata,
                            famspay: d.famspay || null,
                            cached_cgpa: d.cached_cgpa ?? item.c ?? null,
                            result_summary: d.result_summary || [],
                            courses_taken: d.courses_taken || [],
                            carry_mark: d.carry_mark || [],
                            advisor: d.advisor,
                            debt: d.debt || [],
                            sponsor: d.sponsor || [],
                            qr_logs: d.qr_logs || [],
                            qr_total: d.qr_total || (Array.isArray(d.qr_logs) ? d.qr_logs.length : 0),
                        }}
                        onStaffClick={onOpenStaff}
                    />
                )}
            </div>
        );
    };

    const sel = { padding: '0 8px', background: '#1a1a1a', color: '#fff', border: '1px solid #444', height: '34px', borderRadius: '4px', outline: 'none', cursor: 'pointer', fontSize: '0.8rem' };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%', maxWidth: '860px', margin: '0 auto' }}>

            {/* ======== MODE SWITCHER + CONTROLS ======== */}
            <div style={{ flexShrink: 0, paddingBottom: '8px' }}>

                {/* 3-Mode Directory Bar */}
                <div style={{ display: 'flex', gap: '4px', marginBottom: '8px' }}>
                    {[
                        { id: 'students', label: `STUDENTS (${fullCache.length || '...'})`, color: 'var(--primary)' },
                        { id: 'archive',  label: `ALUMNI${archiveLoaded ? ` (${archiveCache.length})` : ''}`, color: 'var(--accent)' },
                        { id: 'staff',    label: `STAFF${staffLoaded ? ` (${staffCache.length})` : ''}`, color: '#0f0' },
                    ].map(m => {
                        const active = dirMode === m.id;
                        return (
                            <button
                                key={m.id}
                                className="btn"
                                onClick={() => switchMode(m.id)}
                                style={{
                                    flex: 1,
                                    minWidth: 0,
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    padding: '7px 4px',
                                    fontSize: 'clamp(0.54rem, 2.3vw, 0.66rem)',
                                    fontWeight: active ? 'bold' : 'normal',
                                    borderColor: active ? m.color : 'var(--grid-line)',
                                    color: active ? m.color : '#888',
                                    background: active ? 'rgba(255,255,255,0.04)' : 'transparent',
                                    whiteSpace: 'nowrap'
                                }}
                            >
                                {m.label}
                            </button>
                        );
                    })}
                </div>

                {/* Search + optional Live Older Matric Lookup */}
                <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
                    <input
                        type="text"
                        className="t-input"
                        placeholder={
                            dirMode === 'staff'
                                ? 'Search Staff Name, ID, Email, Course, or Dept...'
                                : dirMode === 'archive'
                                    ? 'Search Older Name/Matric, or enter Matric # for Live Lookup'
                                    : 'Search by Name or Matric'
                        }
                        value={searchQuery}
                        onChange={e => { setSearchQuery(e.target.value); setPage(1); setLookupError(''); }}
                        onKeyDown={e => { if (e.key === 'Enter' && dirMode === 'archive' && /^\d{4,10}$/.test(searchQuery.trim())) lookupOlderMatric(); }}
                        style={{ flex: 1, textAlign: 'center', padding: '10px', boxSizing: 'border-box' }}
                    />
                    {dirMode === 'archive' && /^\d{4,10}$/.test(searchQuery.trim()) && (
                        <button
                            className="btn"
                            disabled={lookupLoading}
                            onClick={() => lookupOlderMatric()}
                            style={{ borderColor: 'var(--accent)', color: 'var(--accent)', padding: '0 12px', fontSize: '0.68rem', fontWeight: 'bold', flexShrink: 0 }}
                        >
                            {lookupLoading ? 'FETCHING...' : 'LIVE LOOKUP'}
                        </button>
                    )}
                </div>

                {dirMode === 'archive' && lookupError && (
                    <div style={{ color: '#f55', fontSize: '0.7rem', textAlign: 'center', marginBottom: '6px' }}>{lookupError}</div>
                )}

                {dirMode === 'staff' ? (
                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '6px', alignItems: 'center' }}>
                        <div style={{ display: 'flex', gap: '4px', width: '100%' }}>
                            {[
                                { id: 'all', label: 'ALL STAFF' },
                                { id: 'academic', label: 'ACADEMIC' },
                                { id: 'admin', label: 'ADMIN' },
                            ].map(r => (
                                <button
                                    key={r.id}
                                    className="btn"
                                    onClick={() => { setStaffRoleFilter(r.id); setPage(1); }}
                                    style={{
                                        flex: 1,
                                        padding: '5px 6px',
                                        fontSize: '0.58rem',
                                        borderColor: staffRoleFilter === r.id ? '#0f0' : 'var(--grid-line)',
                                        color: staffRoleFilter === r.id ? '#0f0' : '#888',
                                        whiteSpace: 'nowrap'
                                    }}
                                >
                                    {r.label}
                                </button>
                            ))}
                        </div>
                        <select
                            value={staffDept}
                            onChange={e => { setStaffDept(e.target.value); setPage(1); }}
                            style={{ ...sel, height: '28px', flex: 1, minWidth: 0, fontSize: '0.6rem', padding: '0 4px' }}
                        >
                            <option value="">All Faculties / Units</option>
                            {staffDepts.map(d => <option key={d} value={d}>{d}</option>)}
                        </select>
                        <select value={limit} onChange={e => { setLimit(Number(e.target.value)); setPage(1); }}
                            style={{ ...sel, height: '28px', flex: '0 0 auto', fontSize: '0.58rem', padding: '0 4px' }}>
                            {[10, 25, 50, 100].map(v => <option key={v} value={v}>{v}r</option>)}
                        </select>
                    </div>
                ) : (
                    <>
                        {/* Filter row — all controls in one visible line */}
                        <div style={{ display: 'flex', gap: '3px', flexWrap: 'nowrap', marginBottom: '6px', alignItems: 'center' }}>

                            {dirMode === 'students' && (
                                <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px', fontSize: '0.58rem', cursor: 'pointer', border: '1px solid #444', padding: '0 4px', height: '28px', borderRadius: '4px', background: '#1a1a1a', color: includeUnverified ? 'var(--primary)' : '#888', whiteSpace: 'nowrap', flex: 1, minWidth: 0, overflow: 'hidden' }}>
                                    <input type="checkbox" checked={includeUnverified} onChange={e => { setIncludeUnverified(e.target.checked); setPage(1); }} style={{ flexShrink: 0 }} />
                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>UNVER.</span>
                                </label>
                            )}

                            {Object.keys(hierarchy).length > 0 && (
                                <select value={selectedFaculty} onChange={e => { setSelectedFaculty(e.target.value); setSelectedProgs([]); setPage(1); }}
                                    style={{ ...sel, height: '28px', flex: 1, minWidth: 0, fontSize: '0.58rem', padding: '0 2px' }}>
                                    <option value="">Faculty</option>
                                    {Object.keys(hierarchy).sort().map(f => <option key={f} value={f}>{f}</option>)}
                                </select>
                            )}

                            {/* Program dropdown — only active when a faculty is selected */}
                            {Object.keys(hierarchy).length > 0 && (
                                <select
                                    value={selectedProgs[0] || ''}
                                    disabled={!selectedFaculty}
                                    onChange={e => { setSelectedProgs(e.target.value ? [e.target.value] : []); setPage(1); }}
                                    style={{ ...sel, height: '28px', flex: 1, minWidth: 0, fontSize: '0.58rem', padding: '0 2px', opacity: selectedFaculty ? 1 : 0.35, cursor: selectedFaculty ? 'pointer' : 'not-allowed', borderColor: selectedProgs.length ? 'var(--primary)' : '#444', color: selectedProgs.length ? 'var(--primary)' : '#fff' }}>
                                    <option value="">Program</option>
                                    {selectedFaculty && hierarchy[selectedFaculty] && Object.keys(hierarchy[selectedFaculty]).sort().map(p => (
                                        <option key={p} value={p}>{p} ({hierarchy[selectedFaculty][p]})</option>
                                    ))}
                                </select>
                            )}

                            {intakeList.length > 0 && (
                                <select value={intakeYear} onChange={e => { setIntakeYear(e.target.value); setPage(1); }}
                                    style={{ ...sel, height: '28px', flex: 1, minWidth: 0, fontSize: '0.58rem', padding: '0 2px' }}>
                                    <option value="">Intake</option>
                                    {intakeList.map(y => <option key={y} value={y}>{y}</option>)}
                                </select>
                            )}

                            <select value={limit} onChange={e => { setLimit(Number(e.target.value)); setPage(1); }}
                                style={{ ...sel, height: '28px', flex: '0 0 auto', fontSize: '0.58rem', padding: '0 2px' }}>
                                {[10, 25, 50, 100].map(v => <option key={v} value={v}>{v}r</option>)}
                            </select>
                        </div>

                        {/* Sort bar */}
                        <div style={{ display: 'flex', gap: '4px', padding: '4px 0', fontSize: '0.65rem', overflowX: 'auto', whiteSpace: 'nowrap', justifyContent: 'center' }}>
                            {[
                                { label: 'NAME', field: 'name' },
                                { label: 'MATRIC', field: 'matric' },
                                { label: 'INTAKE', field: 'intake' },
                                { label: 'CGPA', field: 'cgpa' },
                            ].map(({ label, field }) => {
                                const active = sortConfig.find(s => s.field === field);
                                return (
                                    <button key={field} className="btn" onClick={() => handleSort(field)}
                                        style={{ padding: '4px 8px', fontSize: '0.6rem', flexShrink: 0, borderColor: active ? 'var(--primary)' : 'var(--grid-line)', color: active ? 'var(--primary)' : '#555' }}>
                                        {label} {active ? (active.dir === 'asc' ? '▲' : '▼') : ''}
                                    </button>
                                );
                            })}
                        </div>
                    </>
                )}
            </div>

            {/* ======== TABLE BODY (scrollable natively via flex) ======== */}
            <div style={{ flex: 1, minHeight: '120px', overflowY: 'auto', background: 'rgba(0,0,0,0.5)', border: '1px solid var(--grid-line)', borderRadius: isPortrait ? '4px' : '0 0 4px 4px' }}>
                {dirMode === 'staff' ? (
                    staffLoading ? (
                        <div style={{ padding: '30px', textAlign: 'center', color: '#888' }}>Loading UNIMAS Staff Directory…</div>
                    ) : displayData.length === 0 ? (
                        <div style={{ padding: '30px', textAlign: 'center', color: '#888' }}>NO STAFF RESULTS</div>
                    ) : displayData.map(s => {
                        const isOpen = expandedStaff === s.id;
                        const fullTitle = [s.t, s.n].filter(Boolean).join(' ');
                        return (
                            <div key={s.id} style={{ borderBottom: '1px solid var(--grid-line)' }}>
                                <div
                                    style={{ display: 'flex', padding: '9px 10px', alignItems: 'center', cursor: 'pointer', gap: '10px' }}
                                    onClick={() => setExpandedStaff(isOpen ? null : s.id)}
                                >
                                    <div style={{ width: '36px', height: '36px', borderRadius: '50%', overflow: 'hidden', background: '#111', border: '1px solid #333', flexShrink: 0 }}>
                                        <img
                                            src={`https://expert.unimas.my/assets/images/staffpic/${s.id}.jpg`}
                                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                            onError={e => e.target.style.display = 'none'}
                                            alt=""
                                        />
                                    </div>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div style={{ fontSize: '0.82rem', fontWeight: 'bold', color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {fullTitle}
                                        </div>
                                        <div style={{ fontSize: '0.64rem', color: '#0f0', marginTop: '1px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            ID: {s.id} {s.role ? `• ${s.role}` : ''}
                                        </div>
                                        <div style={{ fontSize: '0.6rem', color: '#888', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {s.dept || s.loc || 'UNIMAS'}{s.e ? ` • ${s.e}` : ''}
                                        </div>
                                    </div>
                                    {s.courses?.length > 0 && (
                                        <div style={{ flexShrink: 0, textAlign: 'right', maxWidth: '85px' }}>
                                            <div style={{ fontSize: '0.58rem', color: 'var(--primary)', fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                {s.courses.slice(0, 2).join(', ')}
                                            </div>
                                        </div>
                                    )}
                                </div>
                                {isOpen && (
                                    <div style={{ padding: '12px', background: 'rgba(0,0,0,0.35)', borderTop: '1px solid var(--grid-line)', fontSize: '0.72rem', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '6px' }}>
                                            {s.e && <div><span style={{ color: '#777' }}>EMAIL:</span> <span style={{ color: '#eee' }}>{s.e}</span></div>}
                                            {s.ph && <div><span style={{ color: '#777' }}>PHONE:</span> <span style={{ color: '#eee' }}>{s.ph}</span></div>}
                                            {s.loc && <div><span style={{ color: '#777' }}>LOCATION:</span> <span style={{ color: '#eee' }}>{s.loc}</span></div>}
                                            {s.qual && <div style={{ gridColumn: '1 / -1' }}><span style={{ color: '#777' }}>QUALIFICATION:</span> <span style={{ color: '#ccc' }}>{s.qual}</span></div>}
                                        </div>
                                        {s.courses?.length > 0 && (
                                            <div style={{ fontSize: '0.68rem', color: 'var(--primary)' }}>
                                                Teaching this semester: {s.courses.join(', ')}
                                            </div>
                                        )}
                                        {onOpenStaff && (
                                            <button
                                                className="btn"
                                                onClick={() => onOpenStaff(s.id, fullTitle)}
                                                style={{ alignSelf: 'flex-start', borderColor: 'var(--primary)', color: 'var(--primary)', fontSize: '0.68rem', padding: '6px 12px' }}
                                            >
                                                VIEW TIMETABLE &amp; PROFILE
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })
                ) : (dirMode === 'archive' ? archiveLoading : loading) ? (
                    <div style={{ padding: '30px', textAlign: 'center', color: '#888' }}>
                        {dirMode === 'archive' ? 'Loading Older Student Archive…' : 'Caching Full Directory…'}
                    </div>
                ) : displayData.length === 0 ? (
                    <div style={{ padding: '30px', textAlign: 'center', color: '#888', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                        <div>NO RESULTS</div>
                        {/^\d{4,10}$/.test(searchQuery.trim()) && (
                            <button
                                className="btn"
                                disabled={lookupLoading}
                                onClick={() => {
                                    const q = searchQuery.trim();
                                    if (dirMode !== 'archive') switchMode('archive');
                                    lookupOlderMatric(q);
                                }}
                                style={{ borderColor: 'var(--accent)', color: 'var(--accent)', fontSize: '0.72rem', padding: '7px 14px' }}
                            >
                                {lookupLoading ? 'SEARCHING UNIMAS...' : `LIVE LOOKUP MATRIC ${searchQuery.trim()} IN OLDER UNIMAS RECORDS`}
                            </button>
                        )}
                    </div>
                ) : displayData.map(u => {
                    const pct = u.pct || 100;
                    const clr = pct <= 1 ? '#ffd700' : pct <= 10 ? '#00f3ff' : pct <= 25 ? '#a2ff00' : pct <= 50 ? '#00ff00' : '#888';
                    const isUnverified = !u.pw || u.pw === 'Unknown';
                    return (
                        <div key={u.m} style={{ borderBottom: '1px solid var(--grid-line)' }}>
                            <div
                                style={{ display: 'flex', padding: '8px 10px', alignItems: 'center', cursor: 'pointer', gap: '8px', transition: 'background 0.1s' }}
                                onMouseEnter={e => e.currentTarget.style.background = 'rgba(255,255,255,0.03)'}
                                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                                onClick={() => handleExpand(u)}
                            >
                                {/* Avatar */}
                                <div style={{ width: '36px', flexShrink: 0 }}>
                                    <img src={`https://studentphotos.unimas.my/${u.m}.jpg`}
                                        style={{ width: '34px', height: '34px', borderRadius: '50%', objectFit: 'cover', display: 'block', border: '1px solid #333' }}
                                        onError={e => e.target.style.display = 'none'} alt="" />
                                </div>

                                {/* Card content (universal) */}
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    {/* Row 1: Name */}
                                    <div style={{ fontSize: '0.82rem', fontWeight: 'bold', color: (dirMode === 'students' && isUnverified) ? '#666' : '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', lineHeight: 1.2 }}>
                                        {u.n}
                                        {isUnverified && dirMode === 'students' && <span style={{ color: '#444', fontSize: '0.58rem', marginLeft: '6px', fontWeight: 'normal' }}>UNVERIFIED</span>}
                                        {u.st && dirMode === 'archive' && <span style={{ color: 'var(--accent)', fontSize: '0.58rem', marginLeft: '6px', fontWeight: 'normal' }}>{u.st}</span>}
                                    </div>
                                    {/* Row 2: Matric */}
                                    <div style={{ fontSize: '0.65rem', color: dirMode === 'archive' ? 'var(--accent)' : 'var(--primary)', marginTop: '1px', letterSpacing: '0.5px' }}>{u.m}</div>
                                    {/* Row 3: Program • Faculty */}
                                    <div style={{ fontSize: '0.63rem', color: '#888', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        <span style={{ color: 'rgba(0,243,255,0.6)' }}>{u.p || '—'}</span>
                                        {u.f && <span style={{ color: '#555' }}> • {u.f}</span>}
                                    </div>
                                </div>
                                {/* Right: CGPA + Intake */}
                                <div style={{ flexShrink: 0, textAlign: 'right', minWidth: '50px' }}>
                                    {!isUnverified && (
                                        <div style={{ fontWeight: 'bold', color: clr, fontSize: '0.95rem', lineHeight: 1.1 }}>{(u.c || 0).toFixed(2)}</div>
                                    )}
                                    <div style={{ fontSize: '0.58rem', color: '#555', marginTop: '2px', letterSpacing: '0.5px' }}>{u.i || '—'}</div>
                                </div>
                            </div>
                            {expandedRow === u.m && renderDetails(u)}
                        </div>
                    );
                })}
            </div>

            {/* ======== PAGINATION (sticky bottom) ======== */}
            <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'center', alignItems: 'center', paddingTop: '10px', paddingBottom: '4px', gap: '8px', flexWrap: 'wrap', borderTop: '1px solid var(--grid-line)', background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(8px)' }}>
                <button className="btn" disabled={safePage <= 1} onClick={() => goToPage(safePage - 1)}
                    style={{ padding: '4px 14px', minWidth: 'auto', opacity: safePage <= 1 ? 0.35 : 1 }}>‹</button>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: '#888' }}>
                    <span>Page</span>
                    <input ref={pageInputRef} type="number" min={1} max={totalPages}
                        value={pageInput !== '' ? pageInput : safePage}
                        onChange={e => setPageInput(e.target.value)}
                        onKeyDown={handlePageKeyDown} onBlur={handlePageBlur}
                        onFocus={() => setPageInput(String(safePage))}
                        style={{ width: '48px', background: '#1a1a1a', border: '1px solid #444', borderRadius: '4px', color: 'var(--primary)', textAlign: 'center', padding: '3px 4px', fontWeight: 'bold', fontSize: '0.85rem', outline: 'none', MozAppearance: 'textfield' }} />
                    <span>of <strong style={{ color: 'var(--primary)' }}>{totalPages}</strong></span>
                </div>

                <button className="btn" disabled={safePage >= totalPages} onClick={() => goToPage(safePage + 1)}
                    style={{ padding: '4px 14px', minWidth: 'auto', opacity: safePage >= totalPages ? 0.35 : 1 }}>›</button>

                <span style={{ color: '#555', fontSize: '0.72rem' }}>({activeCount} entries)</span>
            </div>
        </div>
    );
}

