import React, { useEffect, useState } from 'react';
import Modal from './Modal';
import Skeleton from './Skeleton';
import { api } from '../services/api';

export default function StaffTimetableModal({ staff, onClose }) {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (!staff?.staff_no) {
            setData(null);
            return;
        }
        let mounted = true;
        setLoading(true);
        setData(null);
        api.get(`/staff_timetable?staff_no=${encodeURIComponent(staff.staff_no)}`)
            .then(res => { if (mounted) setData(res); })
            .catch(() => { if (mounted) setData({ error: 'Failed to load staff timetable' }); })
            .finally(() => { if (mounted) setLoading(false); });
        return () => { mounted = false; };
    }, [staff?.staff_no]);

    const days = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
    const rawInfo = Array.isArray(data?.info) ? data.info[0] : data?.info;
    const info = rawInfo && typeof rawInfo === 'object' ? rawInfo : null;
    const slots = Array.isArray(data?.timetable) ? data.timetable : [];
    const staffTitle = info ? [info.title, info.name].filter(Boolean).join(' ') : (staff?.name || `STAFF ${staff?.staff_no || ''}`);

    return (
        <Modal
            title={staffTitle}
            isOpen={!!staff}
            onClose={onClose}
            maxWidth="520px"
        >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{
                    padding: '10px 12px',
                    borderRadius: '4px',
                    border: '1px solid rgba(0, 243, 255, 0.25)',
                    background: 'rgba(0, 243, 255, 0.04)',
                    fontSize: '0.75rem',
                    color: '#ccc',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px'
                }}>
                    {info?.picURL && (
                        <img
                            src={info.picURL}
                            alt={staffTitle}
                            style={{ width: '48px', height: '48px', borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--primary)', flexShrink: 0 }}
                            onError={(e) => { e.target.style.display = 'none'; }}
                        />
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ color: 'var(--primary)', fontWeight: 'bold', marginBottom: '4px' }}>
                            STAFF ID: {staff?.staff_no}
                        </div>
                        {info && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', color: '#aaa', fontSize: '0.72rem' }}>
                                {(info.emailAddr || info.email || info.emel) && (
                                    <span>Email: {info.emailAddr || info.email || info.emel}</span>
                                )}
                                {(info.officeName || info.deptName || info.fakulti || info.namaFakulti) && (
                                    <span>Dept: {info.officeName || info.deptName || info.fakulti || info.namaFakulti}</span>
                                )}
                                {(info.designation || info.jawatan) && (
                                    <span>Role: {info.designation || info.jawatan}</span>
                                )}
                                {info.phones && (
                                    <span>Tel: {info.phones}</span>
                                )}
                                {info.qualification && (
                                    <span style={{ color: '#888', fontSize: '0.66rem', marginTop: '2px' }}>
                                        Qual: {info.qualification}
                                    </span>
                                )}
                            </div>
                        )}
                        {Array.isArray(data?.courses) && data.courses.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '6px' }}>
                                {data.courses.map((c, idx) => (
                                    <span key={idx} style={{ fontSize: '0.58rem', padding: '1px 6px', borderRadius: '3px', border: '1px solid rgba(0,255,0,0.35)', color: '#0f0' }}>
                                        {c.code} {c.group}
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {loading ? (
                    <>
                        <Skeleton type="session-row" />
                        <Skeleton type="session-row" />
                    </>
                ) : data?.error ? (
                    <div style={{ textAlign: 'center', color: '#f55', padding: '16px', fontSize: '0.8rem' }}>
                        {data.error}
                    </div>
                ) : slots.length === 0 ? (
                    <div style={{ textAlign: 'center', color: '#777', padding: '20px', fontSize: '0.8rem' }}>
                        NO TEACHING SLOTS FOUND FOR THIS STAFF
                    </div>
                ) : (
                    <div style={{ maxHeight: '55vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {days.map(day => {
                            const daySlots = slots.filter(s => (s.day || '').toUpperCase() === day);
                            if (daySlots.length === 0) return null;
                            return (
                                <div key={day}>
                                    <div style={{
                                        fontSize: '0.68rem',
                                        color: 'var(--primary)',
                                        fontWeight: 'bold',
                                        borderBottom: '1px solid var(--grid-line)',
                                        paddingBottom: '3px',
                                        marginBottom: '6px'
                                    }}>
                                        {day}
                                    </div>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                        {daySlots.map((s, idx) => (
                                            <div key={idx} style={{
                                                padding: '8px 10px',
                                                borderRadius: '4px',
                                                border: '1px solid var(--grid-line)',
                                                borderLeft: '2px solid var(--accent)',
                                                background: 'rgba(255,255,255,0.02)',
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                gap: '10px'
                                            }}>
                                                <div style={{ minWidth: 0, flex: 1 }}>
                                                    <div style={{ fontSize: '0.8rem', fontWeight: 'bold', color: '#fff' }}>
                                                        {s.code} {s.group}
                                                    </div>
                                                    <div style={{ fontSize: '0.68rem', color: '#888', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {s.name}
                                                    </div>
                                                </div>
                                                <div style={{ textAlign: 'right', flexShrink: 0, fontSize: '0.68rem' }}>
                                                    <div style={{ color: 'var(--accent)', fontWeight: 'bold' }}>{s.start} - {s.end}</div>
                                                    <div style={{ color: '#777' }}>{s.loc || 'Unknown'}</div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </Modal>
    );
}
