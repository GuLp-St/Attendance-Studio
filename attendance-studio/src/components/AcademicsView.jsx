import React, { useEffect, useState } from 'react';
import Skeleton from './Skeleton';
import { api } from '../services/api';

const _academicsCache = new Map();

export default function AcademicsView({ matric, initialData = null, portalLoading = false, onStaffClick }) {
    const [data, setData] = useState(() => initialData || _academicsCache.get(String(matric)) || null);
    const [loading, setLoading] = useState(!initialData && !_academicsCache.has(String(matric)));
    const [portalSyncing, setPortalSyncing] = useState(Boolean(portalLoading));
    const [pwd, setPwd] = useState('');
    const [examSem, setExamSem] = useState('');
    const [subTab, setSubTab] = useState('overview'); // overview | courses | carry | advisor | events

    useEffect(() => {
        if (initialData) {
            setData(initialData);
            setLoading(false);
        }
    }, [initialData]);

    useEffect(() => {
        setPortalSyncing(Boolean(portalLoading));
    }, [portalLoading]);

    const loadAcademics = async (customPwd = '', force = false) => {
        if (!matric) return;
        const key = String(matric);
        if (!force && !customPwd && _academicsCache.has(key)) {
            setData(_academicsCache.get(key));
            setLoading(false);
            setPortalSyncing(false);
            return;
        }
        try {
            if (customPwd) {
                setLoading(true);
                setPortalSyncing(false);
                const q = `/academics?matric=${encodeURIComponent(matric)}&password=${encodeURIComponent(customPwd)}`;
                const res = await api.get(q);
                if (res && !res.error) {
                    if (res.authenticated) _academicsCache.set(key, res);
                    setData(res);
                }
                setLoading(false);
                return;
            }

            // Stage 1: Fast (<1.5s) — QR Event Logs + Public Biodata + Cached CGPA
            setLoading(true);
            setPortalSyncing(true);
            const fastRes = await api.get(`/academics?matric=${encodeURIComponent(matric)}&mode=fast`).catch(() => null);
            if (fastRes && !fastRes.error) {
                setData(fastRes);
                setLoading(false);
            }

            // Stage 2: Full Student Portal (~10-15s upstream)
            const portalRes = await api.get(`/academics?matric=${encodeURIComponent(matric)}&mode=portal`);
            if (portalRes && !portalRes.error) {
                const merged = {
                    ...portalRes,
                    biodata: portalRes.biodata || fastRes?.biodata,
                    famspay: portalRes.famspay || fastRes?.famspay || null,
                    cached_cgpa: fastRes?.cached_cgpa ?? null,
                    qr_logs: (portalRes.qr_logs?.length ? portalRes.qr_logs : fastRes?.qr_logs) || [],
                    qr_total: portalRes.qr_total || fastRes?.qr_total || 0,
                    portal_loading: false,
                };
                if (merged.authenticated) _academicsCache.set(key, merged);
                setData(merged);
            }
        } catch (e) {
            if (!data) setData({ error: e.message || 'Failed to load academic records' });
        } finally {
            setLoading(false);
            setPortalSyncing(false);
        }
    };

    useEffect(() => {
        if (!initialData && matric) loadAcademics();
    }, [matric]);

    if (loading) {
        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 0' }}>
                <Skeleton type="session-row" />
                <Skeleton type="session-row" />
                <Skeleton type="session-row" />
            </div>
        );
    }

    if (!data || data.error) {
        return <div style={{ color: '#f55', textAlign: 'center', padding: '15px', fontSize: '0.8rem' }}>{data?.error || 'Unavailable'}</div>;
    }

    const summary = Array.isArray(data.result_summary) ? data.result_summary : [];
    const coursesTaken = Array.isArray(data.courses_taken) ? data.courses_taken : [];
    const carryMarks = Array.isArray(data.carry_mark) ? data.carry_mark : [];
    const advisor = data.advisor && typeof data.advisor === 'object' ? data.advisor : null;
    const debt = Array.isArray(data.debt) ? data.debt : [];
    const sponsor = Array.isArray(data.sponsor) ? data.sponsor : [];
    const qrLogs = Array.isArray(data.qr_logs) ? data.qr_logs : [];

    const tabs = [
        { id: 'overview', label: 'GPA & FEES' },
        { id: 'carry', label: `CARRY (${carryMarks.length})` },
        { id: 'courses', label: `HISTORY (${coursesTaken.length})` },
        { id: 'advisor', label: 'ADVISOR' },
        { id: 'events', label: `QR LOGS (${data.qr_total || qrLogs.length})` },
    ];

    const latestSum = summary[0];

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {portalSyncing && (
                <div style={{
                    padding: '6px 10px',
                    borderRadius: '4px',
                    border: '1px solid rgba(0, 243, 255, 0.3)',
                    background: 'rgba(0, 243, 255, 0.05)',
                    fontSize: '0.68rem',
                    color: 'var(--primary)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center'
                }}>
                    <span>SYNCING PORTAL (GPA / CARRY MARKS / ADVISOR)...</span>
                    <span style={{ color: '#0f0' }}>FAST DATA READY</span>
                </div>
            )}
            {!portalSyncing && !data.authenticated && (
                <div style={{
                    padding: '12px',
                    borderRadius: '4px',
                    border: '1px solid rgba(255, 158, 0, 0.4)',
                    background: 'rgba(255, 158, 0, 0.05)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px'
                }}>
                    <div style={{ fontSize: '0.72rem', color: 'var(--accent)', fontWeight: 'bold' }}>
                        PORTAL CREDENTIAL REQUIRED FOR GPA / CARRY MARKS / ADVISOR
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
                        <input
                            type="password"
                            className="t-input"
                            placeholder="Student Portal Password"
                            value={pwd}
                            onChange={e => setPwd(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && pwd && loadAcademics(pwd)}
                            style={{ flex: 1, padding: '6px 10px', fontSize: '0.78rem' }}
                        />
                        <button
                            className="btn"
                            disabled={!pwd}
                            onClick={() => loadAcademics(pwd)}
                            style={{ borderColor: 'var(--primary)', color: 'var(--primary)', padding: '6px 14px', fontSize: '0.72rem' }}
                        >
                            UNLOCK
                        </button>
                    </div>
                    <div style={{ fontSize: '0.64rem', color: '#777' }}>
                        QR Event Logbook below is still accessible without a password.
                    </div>
                </div>
            )}

            {/* Sub-tabs */}
            <div style={{ display: 'flex', gap: '4px', overflowX: 'auto', borderBottom: '1px solid var(--grid-line)', paddingBottom: '6px', alignItems: 'center' }}>
                {tabs.map(t => (
                    <button
                        key={t.id}
                        className="btn"
                        onClick={() => setSubTab(t.id)}
                        style={{
                            flexShrink: 0,
                            padding: '5px 8px',
                            fontSize: '0.62rem',
                            whiteSpace: 'nowrap',
                            borderColor: subTab === t.id ? 'var(--primary)' : 'var(--grid-line)',
                            color: subTab === t.id ? 'var(--primary)' : '#888',
                            background: subTab === t.id ? 'rgba(0, 243, 255, 0.1)' : 'transparent'
                        }}
                    >
                        {t.label}
                    </button>
                ))}
                {!initialData && (
                    <button
                        className="btn"
                        title="Refresh"
                        onClick={() => loadAcademics('', true)}
                        style={{ flexShrink: 0, marginLeft: 'auto', padding: '4px 8px', fontSize: '0.62rem', borderColor: 'rgba(0,243,255,0.3)', color: 'var(--primary)' }}
                    >
                        ↻
                    </button>
                )}
            </div>

            {/* OVERVIEW: GPA TREND + FINANCE */}
            {subTab === 'overview' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {!latestSum && (data.biodata || data.cached_cgpa != null) && (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                            <div style={{ padding: '10px', border: '1px solid var(--grid-line)', borderRadius: '4px', textAlign: 'center', background: 'rgba(0,243,255,0.04)' }}>
                                <div style={{ fontSize: '0.62rem', color: '#888' }}>CACHED CGPA</div>
                                <div style={{ fontSize: '1.35rem', fontWeight: 'bold', color: 'var(--primary)' }}>
                                    {data.cached_cgpa != null && Number(data.cached_cgpa) > 0 ? Number(data.cached_cgpa).toFixed(2) : '—'}
                                </div>
                                <div style={{ fontSize: '0.6rem', color: '#666' }}>{data.semester}</div>
                            </div>
                            <div style={{ padding: '10px', border: '1px solid var(--grid-line)', borderRadius: '4px', textAlign: 'center', background: 'rgba(255,158,0,0.04)' }}>
                                <div style={{ fontSize: '0.62rem', color: '#888' }}>QR EVENTS ATTENDED</div>
                                <div style={{ fontSize: '1.35rem', fontWeight: 'bold', color: 'var(--accent)' }}>
                                    {data.qr_total || qrLogs.length}
                                </div>
                                <div style={{ fontSize: '0.6rem', color: '#666' }}>{data.biodata?.statusPelajarBi || 'ACTIVE'}</div>
                            </div>
                        </div>
                    )}
                    {!latestSum && data.biodata && (
                        <div style={{ padding: '10px', border: '1px solid var(--grid-line)', borderRadius: '4px', background: 'rgba(255,255,255,0.02)', fontSize: '0.7rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '6px' }}>
                            <div><span style={{ color: '#777' }}>PROGRAM:</span> <strong style={{ color: '#eee' }}>{data.biodata.namaProgramBi || data.biodata.namaProgram || '—'}</strong></div>
                            <div><span style={{ color: '#777' }}>FACULTY:</span> <strong style={{ color: '#eee' }}>{data.biodata.namaSingkatanFakultiBi || data.biodata.namaFakultiBi || '—'}</strong></div>
                            <div><span style={{ color: '#777' }}>STUDY PLAN:</span> <strong style={{ color: '#eee' }}>{data.biodata.pelanPembelajaran || '—'}</strong></div>
                            <div><span style={{ color: '#777' }}>MUET / YEAR:</span> <strong style={{ color: '#eee' }}>{[data.biodata.bandMuet, data.biodata.tahunPengajian ? `Yr ${data.biodata.tahunPengajian}` : null].filter(Boolean).join(' • ') || '—'}</strong></div>
                        </div>
                    )}
                    {data.famspay && (
                        <div style={{ padding: '10px', border: '1px solid var(--grid-line)', borderRadius: '4px', background: 'rgba(0,255,0,0.02)', fontSize: '0.7rem' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', gap: '6px', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '0.64rem', color: '#0f0', fontWeight: 'bold' }}>FAMSPAY FEES &amp; FINES (PUBLIC)</span>
                                <a href={data.famspay.url} target="_blank" rel="noreferrer" style={{ fontSize: '0.6rem', color: 'var(--primary)' }}>OPEN PORTAL ↗</a>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(85px, 1fr))', gap: '6px' }}>
                                {[
                                    ['TUITION', data.famspay.tuition_text, data.famspay.tuition_clear],
                                    ['SECURITY', data.famspay.security_text, data.famspay.security_clear],
                                    ['LIBRARY', data.famspay.library_text, data.famspay.library_clear],
                                ].map(([lbl, txt, ok]) => (
                                    <div key={lbl} style={{ padding: '6px', border: '1px solid rgba(255,255,255,0.06)', borderRadius: '3px', textAlign: 'center' }}>
                                        <div style={{ fontSize: '0.55rem', color: '#777' }}>{lbl}</div>
                                        <div style={{ fontSize: '0.64rem', fontWeight: 'bold', color: ok === true ? '#0f0' : ok === false ? '#f55' : '#ccc', marginTop: '2px' }}>
                                            {txt}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                    <div style={{ padding: '10px', border: '1px solid var(--grid-line)', borderRadius: '4px', background: 'rgba(255,255,255,0.02)', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.64rem', color: '#aaa', fontWeight: 'bold' }}>FINAL EXAM SLIP (PDF):</span>
                        <input
                            type="text"
                            className="t-input"
                            placeholder={data.semester || '2026/2027-1'}
                            value={examSem}
                            onChange={e => setExamSem(e.target.value)}
                            style={{ width: '98px', padding: '4px 6px', fontSize: '0.68rem', textAlign: 'center' }}
                        />
                        <a
                            className="btn"
                            href={`https://inet.unimas.my/SPP/ePelajar/slip_final_exam_bi.pdf?prompt0=${encodeURIComponent(examSem || data.semester || '2026/2027-1')}&prompt1=${encodeURIComponent(matric)}&prompt2=xm2013&btn=Print+Examination+Slip`}
                            target="_blank"
                            rel="noreferrer"
                            style={{ marginLeft: 'auto', padding: '5px 10px', fontSize: '0.64rem', borderColor: 'var(--primary)', color: 'var(--primary)', textDecoration: 'none' }}
                        >
                            PRINT SLIP ↗
                        </a>
                    </div>
                    {latestSum && (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                            <div style={{ padding: '10px', border: '1px solid var(--grid-line)', borderRadius: '4px', textAlign: 'center', background: 'rgba(0,243,255,0.04)' }}>
                                <div style={{ fontSize: '0.62rem', color: '#888' }}>LATEST CGPA</div>
                                <div style={{ fontSize: '1.35rem', fontWeight: 'bold', color: 'var(--primary)' }}>
                                    {Number(latestSum.cgpa || 0).toFixed(2)}
                                </div>
                                <div style={{ fontSize: '0.6rem', color: '#666' }}>{latestSum.sesiSemester}</div>
                            </div>
                            <div style={{ padding: '10px', border: '1px solid var(--grid-line)', borderRadius: '4px', textAlign: 'center', background: 'rgba(0,255,0,0.04)' }}>
                                <div style={{ fontSize: '0.62rem', color: '#888' }}>LATEST GPA</div>
                                <div style={{ fontSize: '1.35rem', fontWeight: 'bold', color: '#0f0' }}>
                                    {Number(latestSum.gpa || 0).toFixed(2)}
                                </div>
                                <div style={{ fontSize: '0.6rem', color: '#666' }}>{data.biodata?.statusPelajarBi || 'ACTIVE'}</div>
                            </div>
                        </div>
                    )}

                    {summary.length > 0 && (
                        <div style={{ padding: '10px', border: '1px solid var(--grid-line)', borderRadius: '4px', background: 'rgba(0,0,0,0.3)' }}>
                            <div style={{ fontSize: '0.68rem', color: 'var(--primary)', fontWeight: 'bold', marginBottom: '8px' }}>GPA TRAJECTORY</div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                {[...summary].reverse().map((s, idx) => {
                                    const gpa = Number(s.gpa || 0);
                                    const cgpa = Number(s.cgpa || 0);
                                    const pct = Math.min(100, (gpa / 4.0) * 100);
                                    return (
                                        <div key={idx} style={{ fontSize: '0.68rem' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '2px' }}>
                                                <span style={{ color: '#aaa' }}>{s.sesiSemester}</span>
                                                <span>
                                                    <strong style={{ color: '#0f0' }}>{gpa.toFixed(2)}</strong>
                                                    <span style={{ color: '#666', marginLeft: '6px' }}>CGPA {cgpa.toFixed(2)}</span>
                                                </span>
                                            </div>
                                            <div style={{ height: '4px', background: 'rgba(255,255,255,0.06)', borderRadius: '2px', overflow: 'hidden' }}>
                                                <div style={{ width: `${pct}%`, height: '100%', background: gpa >= 3.5 ? '#0f0' : gpa >= 3.0 ? 'var(--primary)' : 'var(--accent)' }} />
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {data.authenticated && (
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                            <div style={{ padding: '10px', border: '1px solid var(--grid-line)', borderRadius: '4px' }}>
                                <div style={{ fontSize: '0.62rem', color: '#888', marginBottom: '4px' }}>OUTSTANDING DEBT</div>
                                {debt.length === 0 ? (
                                    <div style={{ fontSize: '0.78rem', color: '#0f0', fontWeight: 'bold' }}>RM 0.00 (CLEAR)</div>
                                ) : (
                                    debt.map((d, i) => (
                                        <div key={i} style={{ fontSize: '0.72rem', color: '#f55' }}>
                                            {d.keterangan || d.jenisYuran || 'Fee'}: RM {d.baki ?? d.jumlah ?? '?'}
                                        </div>
                                    ))
                                )}
                            </div>
                            <div style={{ padding: '10px', border: '1px solid var(--grid-line)', borderRadius: '4px' }}>
                                <div style={{ fontSize: '0.62rem', color: '#888', marginBottom: '4px' }}>SPONSOR</div>
                                {sponsor.length === 0 ? (
                                    <div style={{ fontSize: '0.75rem', color: '#777' }}>Self-Funded / None</div>
                                ) : (
                                    sponsor.map((sp, i) => (
                                        <div key={i} style={{ fontSize: '0.72rem', color: '#fff' }}>
                                            {sp.namaPenaja || sp.penaja || JSON.stringify(sp)}
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* CARRY MARKS */}
            {subTab === 'carry' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '50vh', overflowY: 'auto' }}>
                    {carryMarks.length === 0 ? (
                        <div style={{ textAlign: 'center', color: '#666', padding: '20px', fontSize: '0.78rem' }}>
                            NO CARRY MARKS PUBLISHED FOR {data.semester}
                        </div>
                    ) : (
                        carryMarks.map((cm, idx) => (
                            <div key={idx} style={{ padding: '10px', border: '1px solid var(--grid-line)', borderRadius: '4px', background: 'rgba(255,255,255,0.02)' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span style={{ fontWeight: 'bold', color: '#fff', fontSize: '0.82rem' }}>
                                        {cm.kodKursus || cm.courseCode || 'COURSE'}
                                    </span>
                                    <span style={{ color: 'var(--primary)', fontWeight: 'bold', fontSize: '0.82rem' }}>
                                        {cm.markah ?? cm.totalMark ?? cm.carryMark ?? '—'}
                                    </span>
                                </div>
                                {(cm.namaKursus || cm.namaKursusBi) && (
                                    <div style={{ fontSize: '0.68rem', color: '#888', marginTop: '2px' }}>{cm.namaKursus || cm.namaKursusBi}</div>
                                )}
                            </div>
                        ))
                    )}
                </div>
            )}

            {/* COURSE HISTORY */}
            {subTab === 'courses' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '50vh', overflowY: 'auto' }}>
                    {coursesTaken.length === 0 ? (
                        <div style={{ textAlign: 'center', color: '#666', padding: '20px', fontSize: '0.78rem' }}>NO COURSE HISTORY</div>
                    ) : (
                        coursesTaken.map((c, idx) => (
                            <div key={idx} style={{
                                padding: '8px 10px',
                                border: '1px solid var(--grid-line)',
                                borderRadius: '4px',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: '10px'
                            }}>
                                <div style={{ minWidth: 0, flex: 1 }}>
                                    <div style={{ fontSize: '0.78rem', fontWeight: 'bold', color: '#fff' }}>
                                        {c.kodKursus} <span style={{ color: '#666', fontWeight: 'normal', fontSize: '0.68rem' }}>({c.jamKredit} cr • {c.kodSesiSemester})</span>
                                    </div>
                                    <div style={{ fontSize: '0.68rem', color: '#aaa', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {c.namaKursusBi}
                                    </div>
                                </div>
                                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                    <span style={{
                                        fontWeight: 'bold',
                                        fontSize: '0.85rem',
                                        color: c.gred?.startsWith('A') ? '#0f0' : c.gred?.startsWith('B') ? 'var(--primary)' : 'var(--accent)'
                                    }}>
                                        {c.gred || '—'}
                                    </span>
                                    {c.markah != null && <div style={{ fontSize: '0.6rem', color: '#666' }}>{c.markah}%</div>}
                                </div>
                            </div>
                        ))
                    )}
                </div>
            )}

            {/* ACADEMIC ADVISOR */}
            {subTab === 'advisor' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '50vh', overflowY: 'auto' }}>
                    {!advisor ? (
                        <div style={{ textAlign: 'center', color: '#666', padding: '20px', fontSize: '0.78rem' }}>NO ADVISOR DATA</div>
                    ) : (
                        <>
                            <div style={{ padding: '10px', border: '1px solid rgba(0,243,255,0.25)', borderRadius: '4px', background: 'rgba(0,243,255,0.04)' }}>
                                <div style={{ fontSize: '0.85rem', fontWeight: 'bold', color: '#fff' }}>
                                    {advisor.title ? `${advisor.title} ` : ''}{advisor.name}
                                </div>
                                <div style={{ fontSize: '0.7rem', color: '#aaa', marginTop: '2px' }}>{advisor.email}</div>
                                <div style={{ fontSize: '0.66rem', color: '#777', marginTop: '2px' }}>{advisor.faculty}</div>
                                {advisor.appointmentList?.[0]?.adsivorNo && onStaffClick && (
                                    <button
                                        className="btn"
                                        onClick={() => onStaffClick(advisor.appointmentList[0].adsivorNo, advisor.name)}
                                        style={{ marginTop: '8px', padding: '4px 10px', fontSize: '0.65rem', borderColor: 'var(--primary)', color: 'var(--primary)' }}
                                    >
                                        VIEW ADVISOR TIMETABLE
                                    </button>
                                )}
                            </div>
                            {(advisor.appointmentList || []).map((apt, idx) => (
                                <div key={idx} style={{ padding: '8px 10px', border: '1px solid var(--grid-line)', borderRadius: '4px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', color: 'var(--accent)', fontWeight: 'bold' }}>
                                        <span>{apt.sesiSemester} • {apt.location}</span>
                                        <span>{apt.appointmentTime}</span>
                                    </div>
                                    {apt.comment && <div style={{ fontSize: '0.72rem', color: '#ccc', marginTop: '4px' }}>{apt.comment}</div>}
                                </div>
                            ))}
                        </>
                    )}
                </div>
            )}

            {/* QR EVENT LOGBOOK */}
            {subTab === 'events' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '50vh', overflowY: 'auto' }}>
                    {qrLogs.length === 0 ? (
                        <div style={{ textAlign: 'center', color: '#666', padding: '20px', fontSize: '0.78rem' }}>NO QR EVENT LOGS</div>
                    ) : (
                        qrLogs.map((entry, idx) => {
                            const evt = entry.event || {};
                            return (
                                <div key={entry.id || idx} style={{ padding: '8px 10px', border: '1px solid var(--grid-line)', borderLeft: '2px solid var(--accent)', borderRadius: '4px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                                        <span style={{ fontSize: '0.78rem', fontWeight: 'bold', color: '#fff' }}>{evt.name || 'Event'}</span>
                                        <span style={{ fontSize: '0.65rem', color: 'var(--accent)', flexShrink: 0 }}>{evt.eventDate}</span>
                                    </div>
                                    <div style={{ fontSize: '0.65rem', color: '#888', marginTop: '3px', display: 'flex', justifyContent: 'space-between' }}>
                                        <span>{evt.location || 'Online/Unknown'} • {evt.eventType || 'event'}</span>
                                        <span style={{ color: '#0f0' }}>{entry.hwId === 'Manual' ? 'MANUAL' : 'QR SCAN'}</span>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            )}
        </div>
    );
}
