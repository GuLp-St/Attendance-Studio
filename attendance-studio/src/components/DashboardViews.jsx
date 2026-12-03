import React, { memo, useState, useEffect, useRef } from 'react';
import Skeleton from './Skeleton';
import { ScanLine } from 'lucide-react';
import SessionRow from './DashboardModals/SessionRow';

// ============================================================================
// HELPERS
// ============================================================================

const parseTime = t => {
    if(!t) return 0;
    const [time, mod] = t.split(' '); let [h, m] = time.split(':');
    if (mod === 'PM' && h !== '12') h = parseInt(h) + 12;
    if (mod === 'AM' && h === '12') h = 0;
    return parseInt(h) * 60 + parseInt(m);
};

export const getStats = (sessions) => {
    // 1. Loading State (Start at 0% for animation)
    if (!sessions) return { text: 'CALC...', class: 'stat-loading', percent: 0, barColor: '#333', present: 0, total: 0, marginLabel: '' };
    
    // 2. No Data State
    if (sessions.length === 0) return { text: 'COMING SOON', class: 'stat-coming-soon', percent: 0, barColor: 'transparent', present: 0, total: 0, marginLabel: '' };

    // 3. Calculation
    // Count Present, Exempt, and Completed as "Good"
    const present = sessions.filter(s => 
        s.status.includes('Present') || 
        s.status.includes('Exempt') || 
        s.status.includes('Completed')
    ).length;
    
    const total = sessions.length;
    const percent = Math.round((present / total) * 100);
    
    // 4. Color & UNIMAS 80% margin logic
    let colorClass = 'stat-danger';
    let barColor = '#f00';
    let marginLabel = '';

    if (percent >= 80) { 
        colorClass = 'stat-good'; 
        barColor = '#0f0';
        const skipsLeft = Math.floor(present / 0.8 - total);
        marginLabel = skipsLeft > 0 ? `${skipsLeft} skip buf` : 'At 80%';
    } else {
        if (percent >= 70) { 
            colorClass = 'stat-warn'; 
            barColor = 'var(--accent)'; 
        }
        const needed = Math.ceil((0.8 * total - present) / 0.2);
        if (needed > 0) marginLabel = `+${needed} to 80%`;
    }

    return { text: `${percent}%`, class: colorClass, percent, barColor, present, total, marginLabel };
};

// ============================================================================
// COMPONENTS
// ============================================================================

export const DashboardHeader = memo(function DashboardHeader({ user, onLogout, onRestartTutorial, onOpenAcademics, onOpenProfile }) {
    return (
        <div className="nav-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div
                onClick={onOpenProfile}
                title="View Profile"
                style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, cursor: onOpenProfile ? 'pointer' : 'default' }}
            >
                {/* Profile Picture */}
                <div style={{ width: 'clamp(40px, 10vw, 50px)', height: 'clamp(40px, 10vw, 50px)', borderRadius: '50%', overflow: 'hidden', border: '2px solid var(--primary)', background: '#111', flexShrink: 0 }}>
                    <img 
                        src={`https://studentphotos.unimas.my/${user.matric}.jpg`} 
                        alt="Profile" 
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        onError={(e) => { e.target.style.display = 'none'; }}
                    />
                </div>
                
                {/* User Info */}
                <div style={{ minWidth: 0 }}>
                    <h2 className="glitch-text" style={{ fontSize: 'clamp(0.8rem, 3.2vw, 1.15rem)', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.name}</h2>
                    <div style={{ fontSize: '0.75rem', color: 'var(--primary)', marginTop: '1px', fontWeight: 'bold' }}>{user.matric}</div>
                    
                    {/* Lazy Loaded Profile Data */}
                    {user.profile && (
                        <div style={{ fontSize: '0.6rem', color: '#aaa', marginTop: '1px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {user.profile.namaProgramBi || '-'} • {user.profile.kodSesiSem || '-'}
                        </div>
                    )}
                </div>
            </div>
            
            <div className="header-actions" style={{ alignItems: 'center', flexShrink: 0, display: 'flex', gap: '5px' }}>
                {onOpenAcademics && (
                    <button
                        className="back-btn"
                        onClick={onOpenAcademics}
                        style={{ borderColor: 'var(--primary)', color: 'var(--primary)', padding: '4px 8px', fontSize: '0.62rem', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                    >
                        ACADEMICS
                    </button>
                )}
                <button 
                    id="tutorial-btn"
                    className="back-btn" 
                    title="Restart Tutorial"
                    onClick={onRestartTutorial}
                    style={{ padding: '4px', borderColor: 'transparent', background: 'transparent', boxShadow: 'none', display:'flex', alignItems:'center' }}
                >
                    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--text-dim)' }}>
                        <circle cx="12" cy="12" r="10"/>
                        <line x1="12" y1="8" x2="12" y2="12"/>
                        <line x1="12" y1="16" x2="12.01" y2="16"/>
                    </svg>
                </button>
                <button className="back-btn" onClick={onLogout} style={{ whiteSpace: 'nowrap' }}>LOGOUT</button>
            </div>
        </div>
    );
});


const AnimatedPercent = ({ value }) => {
    const [display, setDisplay] = useState(0);
    const currRef = useRef(0);

    useEffect(() => {
        const timer = setInterval(() => {
            if (currRef.current === value) {
                clearInterval(timer);
                return;
            }
            const diff = value - currRef.current;
            const dir = Math.sign(diff);
            const step = Math.max(1, Math.floor(Math.abs(diff) / 10));
            
            currRef.current += dir * step;
            if ((dir > 0 && currRef.current > value) || (dir < 0 && currRef.current < value)) {
                currRef.current = value;
            }
            setDisplay(currRef.current);
        }, 30);
        return () => clearInterval(timer);
    }, [value]);

    return <span>{display}%</span>;
};

export const ExpandedProgress = ({ stat, animKey, isFirstExpand, statContent, c, actionLoading, onCancelAutoscan, onAutoscan, isLoadingSessions, sessionsForExpanded, onAction, onExempt }) => {
    const [barWidth, setBarWidth] = useState(isFirstExpand ? 0 : stat.percent);
    useEffect(() => {
        if (isFirstExpand) {
            setBarWidth(0);
            const t = setTimeout(() => setBarWidth(stat.percent), 50);
            return () => clearTimeout(t);
        } else {
            setBarWidth(stat.percent);
        }
    }, [isFirstExpand, stat.percent]);

    return (
        <div style={{ padding: 'clamp(5px, 1vh, 12px)', borderTop: '1px dashed var(--grid-line)', background: 'rgba(0,0,0,0.2)', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            
            {/* Top Config Row: Progress + Autoscan */}
            <div style={{ display: 'flex', gap: '15px', alignItems: 'center', marginBottom: 'clamp(4px, 1vh, 10px)', paddingBottom: 'clamp(4px, 1vh, 10px)', borderBottom: '1px solid var(--grid-line)', flexShrink: 0 }}>
                
                {/* Progress */}
                <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'clamp(0.6rem, 1.2vh, 0.75rem)', marginBottom: '4px', gap: '8px' }}>
                        <span style={{ color: '#ccc' }}>PROGRESS</span>
                        <span style={{ color: stat.barColor, fontWeight: 'bold', textAlign: 'right' }}>
                            {statContent} <span style={{fontSize:'0.6rem', color:'#888', marginLeft:'3px'}}>{stat.present}/{stat.total}</span>
                            {stat.marginLabel && (
                                <span style={{ fontSize: '0.58rem', color: stat.percent >= 80 ? '#0f0' : 'var(--accent)', marginLeft: '6px', opacity: 0.9 }}>
                                    ({stat.marginLabel})
                                </span>
                            )}
                        </span>
                    </div>
                    <div style={{ height: '4px', width: '100%', background: 'rgba(255,255,255,0.05)', borderRadius: '2px', overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: `${barWidth}%`, background: stat.barColor, transition: 'width 1s ease' }}></div>
                    </div>
                </div>

                {/* Autoscan Button */}
                <div style={{ width: '110px', flexShrink: 0 }}>
                    {c?.autoscan_active ? (
                        <button className="btn" disabled={actionLoading === `autoscan_${c.gid}`} onClick={() => onCancelAutoscan(c.gid, false)}
                            style={{ width: '100%', borderColor: '#f00', color: '#f00', fontWeight: 'bold', padding: '4px 6px', fontSize: '0.65rem', opacity: actionLoading === `autoscan_${c.gid}` ? 0.5 : 1 }}>
                            {actionLoading === `autoscan_${c.gid}` ? '...' : 'STOP SCAN'}
                        </button>
                    ) : (
                        <button className="btn" disabled={actionLoading === `autoscan_${c.gid}`} onClick={() => onAutoscan(c?.gid, false)}
                            style={{ width: '100%', borderColor: 'var(--primary)', color: 'var(--primary)', fontWeight: 'bold', padding: '4px 6px', fontSize: '0.65rem', opacity: actionLoading === `autoscan_${c.gid}` ? 0.5 : 1 }}>
                            {actionLoading === `autoscan_${c.gid}` ? '...' : 'AUTOSCAN'}
                        </button>
                    )}
                </div>
            </div>

            {/* Session List */}
            {isLoadingSessions ? (
                <><Skeleton type="session-row" /><Skeleton type="session-row" /></>
            ) : sessionsForExpanded?.length > 0 ? (
                <div style={{ flex: 1, overflowY: 'auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                    {sessionsForExpanded.map(s => <SessionRow key={s.id} s={s} parentId={c?.gid} fallbackName={c?.code} onAction={onAction} onExempt={onExempt} />)}
                </div>
            ) : (
                <div style={{ textAlign: 'center', padding: '20px', fontSize: '0.8rem', color: '#555' }}>NO SESSIONS</div>
            )}
        </div>
    );
};

const downloadIcsCalendar = (timetable) => {
    if (!timetable || timetable.length === 0) return;
    const dayIndexMap = { SUNDAY: 0, MONDAY: 1, TUESDAY: 2, WEDNESDAY: 3, THURSDAY: 4, FRIDAY: 5, SATURDAY: 6 };
    const pad2 = (n) => String(n).padStart(2, '0');
    const to24 = (tStr) => {
        const m = String(tStr || '').match(/(\d+):(\d+)\s*(AM|PM)/i);
        if (!m) return [8, 0];
        let h = parseInt(m[1], 10);
        const min = parseInt(m[2], 10);
        const mod = m[3].toUpperCase();
        if (mod === 'PM' && h < 12) h += 12;
        if (mod === 'AM' && h === 12) h = 0;
        return [h, min];
    };
    const fmtDt = (d, h, min) =>
        `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}T${pad2(h)}${pad2(min)}00`;

    const now = new Date();
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Attendance-Studio//UNIMAS Timetable//EN',
        'CALSCALE:GREGORIAN',
    ];

    timetable.forEach((slot, idx) => {
        const targetDow = dayIndexMap[(slot.day || '').toUpperCase()];
        if (targetDow === undefined) return;
        const diff = (targetDow - now.getDay() + 7) % 7;
        const eventDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
        const [sh, sm] = to24(slot.start);
        const [eh, em] = to24(slot.end);
        const lecText = (slot.lecturers || []).map(l => l.name).filter(Boolean).join(', ');
        lines.push('BEGIN:VEVENT');
        lines.push(`UID:atd-${slot.gid || 'c'}-${targetDow}-${sh}${sm}-${idx}@attendance-studio`);
        lines.push(`DTSTART:${fmtDt(eventDate, sh, sm)}`);
        lines.push(`DTEND:${fmtDt(eventDate, eh, em)}`);
        lines.push('RRULE:FREQ=WEEKLY;COUNT=14');
        lines.push(`SUMMARY:${slot.code || 'Class'} ${slot.group || ''}`.trim());
        lines.push(`LOCATION:${slot.loc || 'UNIMAS'}`);
        lines.push(`DESCRIPTION:${(slot.name || '').replace(/\n/g, ' ')}${lecText ? ` | Lecturer: ${lecText}` : ''}`);
        lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');

    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'unimas-timetable.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const TimetableList = memo(function TimetableList({ timetable, courses, loading, expandedGid, onExpand, isVisible, liveClassStats, onOpenStaff }) {
    const initialMountTime = useRef(Date.now());
    const containerRef = useRef(null);
    const [viewMode, setViewMode] = useState('timeline'); // timeline | grid

    const [liveTime, setLiveTime] = useState(new Date());
    useEffect(() => {
        const t = setInterval(() => setLiveTime(new Date()), 1000);
        return () => clearInterval(t);
    }, []);

    const [markerY, setMarkerY] = useState(null); // null = hidden until first measurement
    const [measureTick, setMeasureTick] = useState(0);

    const days = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];
    let activeTime = liveTime;
    let nowMinutes = activeTime.getHours() * 60 + activeTime.getMinutes();
    let currentDayStr = days[activeTime.getDay() === 0 ? 6 : activeTime.getDay() - 1];
    const currentWeekMin = days.indexOf(currentDayStr) * 24 * 60 + nowMinutes;

    // Use useLayoutEffect so the calculation runs synchronously right after the DOM paints
    // This avoids the 1-second delay from waiting for the next liveTime tick
    React.useLayoutEffect(() => {
        if (!containerRef.current) return;
        const nodes = Array.from(containerRef.current.querySelectorAll('.time-node'));
        if (nodes.length === 0) return;

        const cRect = containerRef.current.getBoundingClientRect();
        const cScroll = containerRef.current.scrollTop;

        const points = nodes.map(n => {
            const r = n.getBoundingClientRect();
            return {
                time: parseInt(n.getAttribute('data-time')),
                y: r.top - cRect.top + cScroll
            };
        }).sort((a, b) => a.time - b.time);

        if (currentWeekMin < points[0].time) {
            setMarkerY(points[0].y);
        } else if (currentWeekMin >= points[points.length-1].time) {
            setMarkerY(points[points.length-1].y);
        } else {
            for (let i = 0; i < points.length - 1; i++) {
                if (currentWeekMin >= points[i].time && currentWeekMin < points[i+1].time) {
                    const elapsed = currentWeekMin - points[i].time;
                    const duration = points[i+1].time - points[i].time;
                    if (duration === 0) continue;
                    const progress = elapsed / duration;
                    const yDiff = points[i+1].y - points[i].y;
                    setMarkerY(points[i].y + yDiff * progress);
                    break;
                }
            }
        }
    }, [currentWeekMin, timetable?.length, expandedGid, isVisible, measureTick]);

    // ResizeObserver: bump measureTick when container lays out so the above effect re-runs
    React.useLayoutEffect(() => {
        if (!containerRef.current) return;
        const ro = new ResizeObserver(() => setMeasureTick(t => t + 1));
        ro.observe(containerRef.current);
        return () => ro.disconnect();
    }, [timetable?.length]);

    // No courses registered at all (from database)
    if (!loading && (!courses || courses.length === 0)) {
        return <div style={{ textAlign: 'center', padding: '100px 20px', color: '#555', fontSize: '0.8rem', letterSpacing: '2px' }}>NO CLASSES REGISTERED</div>;
    }

    if (!loading && (!timetable || timetable.length === 0)) {
        return <div style={{ textAlign: 'center', padding: '60px 20px', color: '#666', fontSize: '0.8rem', letterSpacing: '1px' }}>NO TIMETABLE SLOTS AVAILABLE</div>;
    }

    const getCourse = (gid) => courses?.find(c => c.gid === gid);

    const parseMinutes = (tStr) => {
        if (!tStr) return 0;
        const match = tStr.match(/(\d+):(\d+) (AM|PM)/i);
        if (!match) return 0;
        let h = parseInt(match[1]), m = parseInt(match[2]);
        if (match[3].toUpperCase() === 'PM' && h < 12) h += 12;
        if (match[3].toUpperCase() === 'AM' && h === 12) h = 0;
        return h * 60 + m;
    };

    const liveTimeString = activeTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    let foundUpcoming = false;
    const gridDays = days.filter(d => d !== 'SATURDAY' && d !== 'SUNDAY' || timetable.some(t => t.day === d));

    return (
        <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
            {/* Top Mode Switcher + ICS Export */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 10px 6px', gap: '6px', flexShrink: 0 }}>
                <div style={{ display: 'flex', gap: '4px' }}>
                    {[
                        { id: 'timeline', label: 'TIMELINE' },
                        { id: 'grid', label: 'WEEKLY GRID' },
                    ].map(m => (
                        <button
                            key={m.id}
                            className="btn"
                            onClick={() => setViewMode(m.id)}
                            style={{
                                padding: '3px 9px',
                                fontSize: '0.58rem',
                                fontWeight: viewMode === m.id ? 'bold' : 'normal',
                                borderColor: viewMode === m.id ? 'var(--primary)' : 'var(--grid-line)',
                                color: viewMode === m.id ? 'var(--primary)' : '#888',
                                background: viewMode === m.id ? 'rgba(0,243,255,0.08)' : 'transparent'
                            }}
                        >
                            {m.label}
                        </button>
                    ))}
                </div>
                <button
                    className="btn"
                    onClick={() => downloadIcsCalendar(timetable)}
                    style={{ padding: '3px 9px', fontSize: '0.58rem', borderColor: 'rgba(0,255,0,0.35)', color: '#0f0' }}
                    title="Download recurring weekly events for Google/Apple Calendar"
                >
                    ↓ EXPORT .ICS
                </button>
            </div>

            {viewMode === 'grid' ? (
                <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 6px 30px' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(142px, 1fr))', gap: '8px', alignItems: 'start' }}>
                        {gridDays.map(day => {
                            const daySlots = timetable.filter(t => t.day === day).sort((a, b) => parseMinutes(a.start) - parseMinutes(b.start));
                            const isToday = day === currentDayStr;
                            return (
                                <div key={day} style={{ border: `1px solid ${isToday ? 'var(--primary)' : 'var(--grid-line)'}`, borderRadius: '6px', padding: '8px', background: isToday ? 'rgba(0,243,255,0.03)' : 'rgba(255,255,255,0.015)' }}>
                                    <div style={{ fontSize: '0.66rem', fontWeight: 'bold', color: isToday ? 'var(--primary)' : '#aaa', marginBottom: '8px', display: 'flex', justifyContent: 'space-between' }}>
                                        <span>{day.slice(0, 3)}</span>
                                        {isToday && <span style={{ color: 'var(--accent)', fontSize: '0.55rem' }}>TODAY</span>}
                                    </div>
                                    {daySlots.length === 0 ? (
                                        <div style={{ fontSize: '0.6rem', color: '#444', textAlign: 'center', padding: '16px 0' }}>FREE</div>
                                    ) : (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                            {daySlots.map((t, idx) => {
                                                const c = getCourse(t.gid);
                                                const stat = getStats(c?.sessions);
                                                return (
                                                    <div
                                                        key={idx}
                                                        onClick={() => onExpand(t.gid)}
                                                        style={{
                                                            padding: '7px',
                                                            borderRadius: '4px',
                                                            border: '1px solid var(--grid-line)',
                                                            borderLeft: `3px solid ${stat.barColor === 'transparent' ? 'var(--primary)' : stat.barColor}`,
                                                            background: 'rgba(0,0,0,0.45)',
                                                            cursor: 'pointer'
                                                        }}
                                                    >
                                                        <div style={{ fontSize: '0.58rem', color: 'var(--accent)', fontWeight: 'bold' }}>
                                                            {t.start} - {t.end}
                                                        </div>
                                                        <div style={{ fontSize: '0.72rem', fontWeight: 'bold', color: '#fff', marginTop: '2px' }}>
                                                            {t.code} <span style={{ color: '#888', fontWeight: 'normal', fontSize: '0.6rem' }}>{t.group}</span>
                                                        </div>
                                                        <div style={{ fontSize: '0.56rem', color: '#888', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                            {t.loc || 'TBA'}
                                                        </div>
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                                                            <span style={{ fontSize: '0.56rem', color: stat.barColor === 'transparent' ? '#666' : stat.barColor, fontWeight: 'bold' }}>
                                                                {stat.text}
                                                            </span>
                                                            {stat.marginLabel && (
                                                                <span style={{ fontSize: '0.5rem', color: stat.percent >= 80 ? '#0f0' : 'var(--accent)' }}>
                                                                    {stat.marginLabel}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            ) : (
            <div style={{ display: 'flex', flexDirection: 'row', flex: 1, minHeight: 0, position: 'relative' }}>
                <div className="timetable-grid" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 'clamp(4px, 1vh, 10px)', marginTop: '5px', padding: '0 10px 40px 45px', overflowY: 'auto', position: 'relative' }} ref={containerRef}>

                    {/* Global Timeline Overlay — only show after first real measurement */}

                    {markerY !== null && (
                    <div style={{ 
                        position: 'absolute', left: 0, right: '10px', top: `${markerY}px`, height: '1px', 
                        background: 'linear-gradient(90deg, transparent 0%, var(--primary) 15%, var(--primary) 100%)', 
                        zIndex: 0, pointerEvents: 'none',
                        boxShadow: '0 0 5px rgba(0, 243, 255, 0.4)', transition: 'top 0.5s linear', opacity: 0.8
                    }}>
                        <div style={{ 
                            position: 'absolute', bottom: '2px', left: 0, width: '34px', textAlign: 'right',
                            fontSize: '0.5rem', fontWeight: 'bold', color: 'var(--primary)',
                            lineHeight: 1, textShadow: '0 0 4px #000', letterSpacing: '0.5px'
                        }}>
                            {currentDayStr.substring(0,3)}
                        </div>
                        <div style={{ 
                            position: 'absolute', top: '3px', left: 0, width: '34px', textAlign: 'right',
                            fontSize: '0.42rem', fontWeight: 'bold', color: 'rgba(255,255,255,0.7)',
                            lineHeight: 1, textShadow: '0 0 4px #000', letterSpacing: '0px'
                        }}>
                            {liveTimeString}
                        </div>
                    </div>
                    )}
                    {days.map(day => {
                const slots = timetable.filter(t => t.day === day).sort((a,b) => parseMinutes(a.start) - parseMinutes(b.start));
                const isToday = day === currentDayStr;
                
                if (slots.length === 0) return null;

                return (
                    <div key={day} style={{ display: 'contents' }}>
                        <div className="day-header time-node" data-time={days.indexOf(day) * 24 * 60} style={{
                            color: isToday ? '#fff' : 'var(--primary)', 
                            fontSize: 'clamp(0.65rem, 1.5vh, 0.8rem)', 
                            fontWeight: 'bold',
                            borderBottom: '1px solid rgba(0, 243, 255, 0.1)',
                            paddingBottom: '2px',
                            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                            flexShrink: 0
                        }}>
                            <span>{day}</span>
                            {isToday && <span style={{color: 'var(--accent)', fontSize: '0.6rem', letterSpacing: '1px'}}>TODAY</span>}
                        </div>
                        {slots.map((t, i) => {
                            const c = getCourse(t.gid);
                            const stat = getStats(c?.sessions);
                            const slotId = t.id || `${t.gid}_${day}_${t.start}`;
                            
                            let isOngoing = false, isUpcoming = false;
                            const sMin = parseMinutes(t.start);
                            const eMin = parseMinutes(t.end);

                            if (isToday) {
                                if (nowMinutes >= sMin && nowMinutes <= eMin) isOngoing = true;
                                else if (nowMinutes < sMin && !foundUpcoming) { isUpcoming = true; foundUpcoming = true; }
                            }
                            
                            const nodeTime = days.indexOf(day) * 24 * 60 + sMin;
                            let statContent = stat.text;
                            if (statContent && statContent.includes('%')) statContent = <><AnimatedPercent value={stat.percent} /></>;

                            const renderTime = (timeStr) => {
                                const short = timeStr.replace(/ (AM|PM)/, '');
                                const ampm = timeStr.includes('AM') ? 'AM' : 'PM';
                                return <>{short}<span style={{ fontSize: '0.65em', opacity: 0.7, marginLeft: '2px' }}>{ampm}</span></>;
                            };

                            return (
                                <React.Fragment key={i}>
                                    <div className="time-slot time-node" data-time={nodeTime} style={{ 
                                        cursor: 'pointer', border: '1px solid var(--grid-line)', overflow: 'hidden', position: 'relative',
                                        background: isOngoing ? 'rgba(0, 243, 255, 0.08)' : isUpcoming ? 'rgba(68, 170, 255, 0.05)' : 'rgba(255, 255, 255, 0.02)',
                                        borderLeft: isOngoing ? '3px solid var(--primary)' : isUpcoming ? '3px solid #44aaff' : '2px solid var(--grid-line)',
                                        padding: '0', borderRadius: '4px',
                                        display: 'flex', flexDirection: 'column', flex: '1 1 auto', justifyContent: 'center'
                                    }}>
                                        {/* Physical Anchor mapped to bottom of relative slot container */}
                                        <div className="time-node" data-time={days.indexOf(day) * 24 * 60 + eMin} style={{ position: 'absolute', bottom: 0, opacity: 0, pointerEvents: 'none' }} />

                                        {isOngoing && (
                                            <div style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, background: 'rgba(0, 243, 255, 0.05)', pointerEvents: 'none' }} />
                                        )}
                                        {isUpcoming && (
                                            <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '100%', background: 'linear-gradient(180deg, rgba(68, 170, 255, 0.1) 0%, transparent 100%)', zIndex: 0 }} />
                                        )}
                                        <div 
                                            style={{ padding: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexShrink: 0, position: 'relative', zIndex: 1 }}
                                            onClick={() => onExpand(t.gid)}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 0 }}>
                                                <div style={{ fontSize: '0.62rem', fontWeight: 'bold', color: 'var(--accent)', flexShrink: 0, whiteSpace: 'nowrap', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                                    <div>
                                                        <span style={{ opacity: 0.8 }}>{renderTime(t.start)}</span>
                                                        <span className="desktop-meta" style={{ margin: '0 4px', color: 'rgba(255,255,255,0.3)' }}>-</span>
                                                        <span className="desktop-meta" style={{ opacity: 0.8 }}>{renderTime(t.end)}</span>
                                                    </div>
                                                </div>
                                                <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                        <span style={{ fontSize: 'clamp(0.7rem, 1.5vh, 0.8rem)', fontWeight: 'bold', color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.code}</span>
                                                        {isOngoing && (() => {
                                                            const live = liveClassStats?.[String(t.gid)];
                                                            if (!live) {
                                                                return (
                                                                    <span style={{ fontSize: '0.58rem', color: 'var(--primary)', opacity: 0.75, letterSpacing: '0.5px' }}>
                                                                        ● LIVE...
                                                                    </span>
                                                                );
                                                            }
                                                            return (
                                                                <span style={{
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '5px',
                                                                    fontSize: '0.62rem',
                                                                    fontWeight: 'bold',
                                                                    padding: '1px 7px',
                                                                    borderRadius: '10px',
                                                                    background: live.qr_active ? 'rgba(0, 255, 0, 0.12)' : 'rgba(0, 243, 255, 0.1)',
                                                                    border: `1px solid ${live.qr_active ? 'rgba(0, 255, 0, 0.45)' : 'rgba(0, 243, 255, 0.35)'}`,
                                                                    color: live.qr_active ? '#0f0' : 'var(--primary)',
                                                                    whiteSpace: 'nowrap'
                                                                }}>
                                                                    <span>● {live.present}/{live.total}</span>
                                                                    {live.qr_active ? (
                                                                        <span style={{ color: '#0f0', fontSize: '0.54rem' }}>QR LIVE</span>
                                                                    ) : !live.has_session ? (
                                                                        <span style={{ color: '#888', fontSize: '0.54rem' }}>NO QR</span>
                                                                    ) : null}
                                                                </span>
                                                            );
                                                        })()}
                                                        <span className="desktop-meta" style={{ fontSize: '0.65rem', color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c?.name}</span>
                                                    </div>
                                                    <div style={{ fontSize: '0.58rem', color: '#888', marginTop: '2px', display: 'flex', flexWrap: 'wrap', gap: '5px', alignItems: 'center' }}>
                                                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
                                                            {t.group}{t.loc ? ` • ${t.loc}` : ''}
                                                        </span>
                                                        {(t.lecturers || c?.lecturers || []).slice(0, 2).map(l => (
                                                            <span
                                                                key={l.staff_no || l.name}
                                                                className="desktop-meta"
                                                                onClick={(e) => {
                                                                    if (onOpenStaff && l.staff_no) {
                                                                        e.stopPropagation();
                                                                        onOpenStaff(l.staff_no, l.name);
                                                                    }
                                                                }}
                                                                style={{
                                                                    color: 'var(--primary)',
                                                                    cursor: l.staff_no ? 'pointer' : 'default',
                                                                    textTransform: 'none',
                                                                    opacity: 0.85,
                                                                    textDecoration: l.staff_no ? 'underline' : 'none'
                                                                }}
                                                            >
                                                                {l.name}
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>
                                            </div>
                                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                                <div className={`stat-badge ${stat.class}`} style={{ margin: 0, fontSize: '0.75rem', fontWeight: 'bold', padding: '2px 6px' }}>
                                                    {statContent}
                                                </div>
                                                {stat.marginLabel && (
                                                    <div style={{ fontSize: '0.52rem', color: stat.percent >= 80 ? '#0f0' : 'var(--accent)', marginTop: '2px', opacity: 0.85 }}>
                                                        {stat.marginLabel}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </React.Fragment>
                            );
                        })}
                    </div>
                );
            })}
                </div>
            </div>
            )}
        </div>
    );
});

export const ActivityList = memo(function ActivityList({ following, organizerDetails, onSelect }) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px' }}>
            <div style={{
                fontSize: '0.72rem',
                fontWeight: 'bold',
                letterSpacing: '1.5px',
                color: '#888',
                paddingBottom: '4px',
                borderBottom: '1px solid var(--grid-line)'
            }}>
                FOLLOWING SOURCES
            </div>
            {following?.length === 0 && <div style={{textAlign:'center', color:'#555', padding:'20px'}}>NO ACTIVITIES FOLLOWED</div>}

            {following?.map(oid => {
                const details = organizerDetails?.[oid];
                let meta = "LOADING...", badge = null;
                
                // Activity Logic
                if (details) {
                    if (details.activities && details.activities.length > 0) {
                        const latest = details.activities[0];
                        meta = latest.name;
                        
                        if (latest.status) {
                            let color = '#f00'; 
                            if (latest.status.includes('Present') || latest.status.includes('Completed')) color = '#0f0'; 
                            else if (latest.status.includes('Checked')) color = 'var(--accent)';
                            
                            badge = (
                                <div className="stat-badge" style={{
                                    margin: 0,
                                    fontSize:'0.7rem', 
                                    color: color, 
                                    borderColor: color, 
                                    border:'1px solid', 
                                    padding:'2px 4px', 
                                    borderRadius:'3px'
                                }}>
                                    {latest.status}
                                </div>
                            );
                        }
                    } else { meta = "NO RECENT EVENTS"; }
                } else {
                    // Mini Skeleton for Activity Card Text
                    meta = (
                        <div className="sk-line" style={{width:'80px', height:'10px', background:'rgba(255,255,255,0.1)', marginTop:'5px'}}>
                            <div className="sk-shimmer"></div>
                        </div>
                    );
                }

                return (
                    <div key={oid} style={{ 
                        display: 'flex', 
                        justifyContent: 'space-between', 
                        alignItems: 'center', 
                        padding: '12px 15px', 
                        border: '1px solid var(--grid-line)', 
                        borderRadius: '4px', 
                        background: 'rgba(255, 255, 255, 0.02)', 
                        borderLeft: '3px solid var(--accent)',
                        cursor: 'pointer' 
                    }} onClick={() => { if(details) onSelect(details); }}>
                        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, paddingRight: '10px' }}>
                            <div style={{ color: '#fff', fontSize: '0.9rem', fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {details?.name || `Source ${oid}`}
                            </div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: '4px' }}>
                                {meta}
                            </div>
                        </div>
                        {badge && (
                            <div style={{ flexShrink: 0 }}>
                                {badge}
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
});